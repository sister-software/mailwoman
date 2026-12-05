// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reader, writer, data-root containment check, and public-host cooldown guard
 * for recorded gauntlet external snapshots.
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON, tryParsingJSON } from "@mailwoman/core/values/json"
import { isAbsolute, type PathBuilder, type PathBuilderLike, relative, resolvePath, resolvePathBuilder } from "path-ts"
import { TextSpliterator } from "spliterator"
import { Globerator } from "spliterator/node/fs"

import type { ExternalAnswer, ExternalEngine } from "#tools/eval-harness/gauntlet/snapshot/protocol"
import {
	type GauntletSnapshot,
	type GauntletSnapshotAnswer,
	GauntletSnapshotAnswerSchema,
	type GauntletSnapshotManifest,
	GauntletSnapshotManifestSchema,
	SNAPSHOT_ANSWERS_FILE,
	SNAPSHOT_MANIFEST_FILE,
	SnapshotAnswerStatus,
	type SnapshotCounts,
} from "#tools/eval-harness/gauntlet/snapshot/schema"

const MS_PER_DAY = 86_400_000

/**
 * Computes summary counts from an ordered list of snapshot answers.
 */
export function summarizeSnapshotCounts(answers: readonly GauntletSnapshotAnswer[]): SnapshotCounts {
	let answered = 0
	let empty = 0
	let failed = 0

	for (const row of answers) {
		if (row.status === SnapshotAnswerStatus.Answered) {
			answered++
		} else if (row.status === SnapshotAnswerStatus.Empty) {
			empty++
		} else {
			failed++
		}
	}

	return { total: answers.length, answered, empty, failed }
}

function assertCountsMatch(expected: SnapshotCounts, actual: SnapshotCounts, dir: string): void {
	if (
		expected.total !== actual.total ||
		expected.answered !== actual.answered ||
		expected.empty !== actual.empty ||
		expected.failed !== actual.failed
	) {
		throw new Error(
			`Snapshot at ${dir} disagrees with its manifest counts: manifest declares total=${expected.total} ` +
				`(answered=${expected.answered}, empty=${expected.empty}, failed=${expected.failed}), ` +
				`while ${SNAPSHOT_ANSWERS_FILE} holds total=${actual.total} ` +
				`(answered=${actual.answered}, empty=${actual.empty}, failed=${actual.failed}).`
		)
	}
}

/**
 * Writes a validated gauntlet snapshot directory (`answers.jsonl` and `manifest.json`).
 *
 * @throws When the manifest or any answer row fails schema validation, when duplicate
 * case IDs appear, or when `manifest.counts` disagrees with the answers list.
 */
export async function writeGauntletSnapshot(
	dir: PathBuilderLike,
	manifest: GauntletSnapshotManifest,
	answers: readonly GauntletSnapshotAnswer[]
): Promise<void> {
	const dirBuilder = resolvePathBuilder(dir)
	const dirString = dirBuilder.toString()
	const parsedManifest = GauntletSnapshotManifestSchema.parse(manifest)
	const seenIDs = new Set<string>()
	const lines: string[] = []

	for (const [index, row] of answers.entries()) {
		const parsedRow = GauntletSnapshotAnswerSchema.parse(row)

		if (seenIDs.has(parsedRow.id)) {
			throw new Error(
				`Snapshot at ${dirString} contains duplicate case id ${stringifyJSON(parsedRow.id)} at row ${index + 1}.`
			)
		}

		seenIDs.add(parsedRow.id)
		lines.push(stringifyJSON(parsedRow))
	}

	assertCountsMatch(parsedManifest.counts, summarizeSnapshotCounts(answers), dirString)

	await makeDirectories(dirBuilder)
	await writeLocalTextFile(lines.length ? `${lines.join("\n")}\n` : "", dirBuilder(SNAPSHOT_ANSWERS_FILE))
	await writeLocalJSONFile(parsedManifest, dirBuilder(SNAPSHOT_MANIFEST_FILE))
}

/**
 * Reads and validates a recorded gauntlet snapshot directory.
 *
 * Refuses missing files, malformed JSON, schema violations, duplicate case IDs,
 * and any disagreement between `manifest.json` counts and `answers.jsonl`.
 */
export async function readGauntletSnapshot(dir: PathBuilderLike): Promise<GauntletSnapshot> {
	const dirBuilder = resolvePathBuilder(dir)
	const dirString = dirBuilder.toString()
	const manifestPath = dirBuilder(SNAPSHOT_MANIFEST_FILE)
	const answersPath = dirBuilder(SNAPSHOT_ANSWERS_FILE)

	if (!(await pathExists(manifestPath))) {
		throw new Error(`Snapshot at ${dirString} is missing ${SNAPSHOT_MANIFEST_FILE}.`)
	}

	if (!(await pathExists(answersPath))) {
		throw new Error(`Snapshot at ${dirString} is missing ${SNAPSHOT_ANSWERS_FILE}.`)
	}

	const rawManifest = tryParsingJSON<unknown>(await readLocalTextFile(manifestPath))

	if (rawManifest === null) {
		throw new Error(`Snapshot manifest ${manifestPath.toString()} is not valid JSON.`)
	}

	const manifestResult = GauntletSnapshotManifestSchema.safeParse(rawManifest)

	if (!manifestResult.success) {
		const detail = manifestResult.error.issues
			.map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
			.join("; ")

		throw new Error(`Snapshot manifest ${manifestPath.toString()} failed validation: ${detail}`)
	}

	const answers: GauntletSnapshotAnswer[] = []
	const seenIDs = new Set<string>()
	let lineNumber = 0

	for await (const text of TextSpliterator.fromAsync(answersPath.toString(), { skipEmpty: false })) {
		lineNumber++

		if (!text.trim()) continue

		const parsed = tryParsingJSON<unknown>(text)

		if (parsed === null) {
			throw new Error(`Snapshot answers ${answersPath.toString()}:${lineNumber} is not valid JSON.`)
		}

		const rowResult = GauntletSnapshotAnswerSchema.safeParse(parsed)

		if (!rowResult.success) {
			const detail = rowResult.error.issues
				.map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
				.join("; ")

			throw new Error(`Snapshot answers ${answersPath.toString()}:${lineNumber} failed validation: ${detail}`)
		}

		if (seenIDs.has(rowResult.data.id)) {
			throw new Error(
				`Snapshot answers ${answersPath.toString()}:${lineNumber} repeats case id ${stringifyJSON(rowResult.data.id)}.`
			)
		}

		seenIDs.add(rowResult.data.id)
		answers.push(rowResult.data)
	}

	assertCountsMatch(manifestResult.data.counts, summarizeSnapshotCounts(answers), dirString)

	return {
		dir: dirString,
		manifest: manifestResult.data,
		answers,
	}
}

/**
 * Projects one recorded snapshot row into the {@linkcode ExternalAnswer} shape used by `mwdev_compare`.
 *
 * A failed request stays marked with its failure status and message in `noResultReason`
 * so downstream callers can distinguish request failures from empty geocoder answers.
 */
export function snapshotAnswerToExternalAnswer(row: GauntletSnapshotAnswer): ExternalAnswer {
	if (row.status === SnapshotAnswerStatus.Failed) {
		const statusNote = row.http_status != null ? `HTTP ${row.http_status}` : "request error"
		const detail = row.error ?? row.noResultReason ?? "unknown failure"

		return {
			lat: null,
			lon: null,
			label: row.label,
			resultType: row.resultType,
			noResultReason: `recorded snapshot request failed (${statusNote}): ${detail}`,
		}
	}

	return {
		lat: row.lat,
		lon: row.lon,
		label: row.label,
		resultType: row.resultType,
		noResultReason: row.noResultReason ?? (row.lat === null ? "recorded snapshot returned no coordinate" : null),
	}
}

/**
 * Verifies that `target` resolves inside `dataRoot` (defaulting to `$MAILWOMAN_DATA_ROOT`).
 *
 * @throws When the resolved path escapes the data root.
 */
export function assertSnapshotPathInsideDataRoot(
	target: PathBuilderLike,
	dataRoot: PathBuilderLike = dataRootPath()
): PathBuilder {
	const root = resolvePath(dataRoot)
	const resolved = resolvePath(target)
	const rel = String(relative(root, resolved))

	if (!rel || rel === "." || rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || isAbsolute(rel)) {
		throw new Error(
			`Snapshot path ${stringifyJSON(resolved)} is outside the data root ${stringifyJSON(root)}. ` +
				`Recorded snapshots contain OpenStreetMap-derived responses and must live under $MAILWOMAN_DATA_ROOT.`
		)
	}

	return resolvePathBuilder(resolved)
}

/**
 * Refuses to record a new snapshot for `engine` when an existing snapshot directory
 * under `snapshotsDir` for the same engine is younger than `minAgeDays`.
 */
export async function assertSnapshotCooldownElapsed(
	snapshotsDir: PathBuilderLike,
	engine: ExternalEngine,
	minAgeDays: number,
	now: Date = new Date()
): Promise<void> {
	if (!(await pathExists(snapshotsDir)) || minAgeDays <= 0) return

	const entries = await Globerator.from("*", { cwd: snapshotsDir, withFileTypes: true, onlyFiles: false }).toArray()
	const rootBuilder = resolvePathBuilder(snapshotsDir)

	for (const entry of entries) {
		if (!entry.isDirectory()) continue

		const manifestPath = rootBuilder(entry.name, SNAPSHOT_MANIFEST_FILE)

		if (!(await pathExists(manifestPath))) continue

		const raw = tryParsingJSON<unknown>(await readLocalTextFile(manifestPath))
		const parsed = GauntletSnapshotManifestSchema.safeParse(raw)

		if (!parsed.success || parsed.data.identity.engine !== engine) continue

		const recordedMs = Date.parse(parsed.data.recorded_at)

		if (Number.isNaN(recordedMs)) continue

		const ageDays = (now.getTime() - recordedMs) / MS_PER_DAY

		if (ageDays >= 0 && ageDays < minAgeDays) {
			throw new Error(
				`Refusing to record a new ${engine} snapshot: ${rootBuilder(entry.name).toString()} was recorded ` +
					`${ageDays.toFixed(1)} days ago (${parsed.data.recorded_at}), which is younger than the ` +
					`${minAgeDays}-day minimum age.`
			)
		}
	}
}
