// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file One ogr2ogr harness for every streaming extraction.
 */

import { spawnProcess } from "@mailwoman/platform-node/scripting/process"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"
import type { PathBuilderLike } from "path-ts"
import { TextSpliterator } from "spliterator"

const RECORD_SEPARATOR = 0x1e
const STDERR_TAIL_CHARS = 800

export interface OGRProcess {
	stdout: NodeJS.ReadableStream
	/**
	 * Resolves on a clean exit.
	 * Rejects with the exit code and the stderr tail otherwise.
	 *
	 * A truncated stream can look like a shorter, valid feature list.
	 * That partial result must raise an error instead of looking like a smaller extract.
	 * Consume the stream fully, then await this promise.
	 */
	settled: Promise<void>
	/**
	 * Stop the child if it is still running — the `finally` companion for a consumer that throws mid-stream.
	 */
	kill: () => void
}

/**
 * Spawn `ogr2ogr` with stderr accumulated for the failure message.
 *
 * The caller owns the stdout format (GeoJSONSeq, CSV, …) and its parsing;
 * {@link ogr2ogrGeoJSONSeq} is the GeoJSONSeq reading over this.
 */
export function spawnOGR2OGR(args: readonly PathBuilderLike[], context: string): OGRProcess {
	const child = spawnProcess("ogr2ogr", [...args], { stdio: ["ignore", "pipe", "pipe"] })
	let stderr = ""

	child.stderr.setEncoding("utf8")

	child.stderr.on("data", (chunk: string) => {
		stderr += chunk
	})

	const settled = new Promise<void>((resolve, reject) => {
		child.on("error", reject)

		child.on("close", (code) => {
			if (code === 0) {
				resolve()
			} else {
				reject(new Error(`${context}: ogr2ogr exited ${code}: ${stderr.slice(-STDERR_TAIL_CHARS)}`))
			}
		})
	})

	// A failed spawn can reject `settled` before a consumer awaits it.
	// A consumer may still be draining stdout on a later tick or may abandon the stream.
	// Attach a handler at birth to prevent an unhandled-rejection event.
	// Every consumer still awaits the real verdict.
	settled.catch(() => undefined)

	return {
		stdout: child.stdout,
		settled,
		kill: () => {
			if (child.exitCode === null && !child.signalCode) {
				child.kill()
			}
		},
	}
}

/**
 * Stream a GeoJSONSeq extraction as parsed features.
 *
 * Strips the RFC-8142 record separator (U+001E) gdal may prefix records with.
 * `.trim()` leaves U+001E intact.
 *
 * The parser strips it first because `tryParsingJSON` would otherwise skip each RS-prefixed record.
 * If the code skipped every record, an empty extract would look like a real absence.
 *
 * A malformed record is tolerated (skipped) rather than thrown.
 * A non-zero exit throws after the stream drains.
 */
export async function* ogr2ogrGeoJSONSeq<T>(args: readonly PathBuilderLike[], context: string): AsyncGenerator<T> {
	const proc = spawnOGR2OGR(args, context)

	try {
		for await (const raw of TextSpliterator.fromAsync(proc.stdout)) {
			const line = (raw.charCodeAt(0) === RECORD_SEPARATOR ? raw.slice(1) : raw).trim()

			if (!line) continue

			const feature = tryParsingJSON<T>(line)

			if (feature !== null) {
				yield feature
			}
		}
	} finally {
		proc.kill()
	}

	await proc.settled
}
