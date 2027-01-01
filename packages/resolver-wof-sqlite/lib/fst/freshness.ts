// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Does an `fst-*.bin` still match the gazetteer it was built from?
 */

import { md5File } from "@mailwoman/platform-node/crypto/hash"
import { readFileRange, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists, statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"
import { basename, resolvePath, type PathBuilderLike } from "path-ts"

import { FST_FORMAT_VERSION } from "#fst/format"
import type { FSTProvenance } from "#fst/types"

/**
 * Fixed header size in bytes, mirroring `fst-serialize.ts`'s private `HEADER_SIZE`.
 */
const HEADER_SIZE = 32

/**
 * `"FST\0"` little-endian, the four bytes every artifact opens with.
 */
const MAGIC = 0x00_54_53_46

const PROVENANCE_OFFSET_FIELD = 28

/**
 * First serializer version carrying the trailing provenance block. below it
 * a file has no place to put a stamp.
 */
export const MIN_STAMPED_FORMAT_VERSION = 3

const MD5_HEX_LENGTH = 32

/**
 * What an FST was built from, recorded so a later reader can tell whether that thing still exists.
 */
export interface FSTSourceIdentity {
	md5: string
	bytes: number
}

/**
 * The stamp fields a freshness guard reads off an artifact, plus the format version it was written at.
 */
export interface FSTStampFields {
	formatVersion: number
	provenance: FSTProvenance | null
}

/**
 * What a caller expects the artifact to have been built from.
 */
export interface FSTExpectation {
	source: FSTSourceIdentity
	/**
	 * Serializer version to require, defaulting to {@link FST_FORMAT_VERSION}.
	 */
	formatVersion?: number | null
	exclusionPolicy?: string | null
}

/**
 * Read an artifact's stamp without deserializing it.
 */
export async function peekFSTStampFields(path: PathBuilderLike): Promise<FSTStampFields | null> {
	if (!(await pathExists(path))) return null
	const size = (await statPath(path)).size

	if (size < HEADER_SIZE) return null
	const header = await readFileRange(path, 0, HEADER_SIZE)

	if (header.readUInt32LE(0) !== MAGIC) return null
	const formatVersion = header.readUInt16LE(4)

	if (formatVersion < MIN_STAMPED_FORMAT_VERSION) return { formatVersion, provenance: null }
	const trailerStart = header.readUInt32LE(PROVENANCE_OFFSET_FIELD)

	// 0 means this build wrote no trailer and past-EOF means truncated.
	// Both read as no stamp.
	if (trailerStart === 0 || trailerStart + 4 > size) return { formatVersion, provenance: null }

	const jsonLength = (await readFileRange(path, trailerStart, 4)).readUInt32LE(0)

	if (jsonLength === 0 || trailerStart + 4 + jsonLength > size) return { formatVersion, provenance: null }

	const json = await readFileRange(path, trailerStart + 4, jsonLength)

	return { formatVersion, provenance: tryParsingJSON<FSTProvenance>(json.toString("utf8")) ?? null }
}

/**
 * The source identity an FST build should stamp, or a check should compare against.
 */
export async function readWOFSourceIdentity(
	source: PathBuilderLike,
	{ refreshSidecar = true } = {}
): Promise<FSTSourceIdentity> {
	const path = resolvePath(source)
	const stats = await statPath(path)
	const memoKey = `${path}\0${stats.mtimeMs}\0${stats.size}`
	const hit = sourceIdentityMemo.get(memoKey)

	if (hit) return hit
	const sidecarPath = `${path}.md5`
	let md5: string | null = null

	if (await pathExists(sidecarPath)) {
		const sidecarStats = await statPath(sidecarPath)

		if (sidecarStats.mtimeMs >= stats.mtimeMs) {
			const [hash] = (await readLocalTextFile(sidecarPath)).trim().split(/\s+/)

			if (hash && hash.length === MD5_HEX_LENGTH) {
				md5 = hash
			}
		}
	}

	if (!md5) {
		md5 = await md5File(path)

		if (refreshSidecar) {
			try {
				await writeLocalTextFile(`${md5}  ${basename(path)}\n`, sidecarPath)
			} catch {
				// Read-only data root: the digest is still correct, only the cache write failed.
			}
		}
	}

	const identity: FSTSourceIdentity = { md5, bytes: stats.size }
	sourceIdentityMemo.set(memoKey, identity)

	return identity
}

const sourceIdentityMemo = new Map<string, FSTSourceIdentity>()

/**
 * Why an FST artifact is stale against `expected`, or `null` when it still matches.
 */
export function fstStaleReason(fields: FSTStampFields | null, expected: FSTExpectation): string | null {
	if (!fields) return "unreadable or not an FST artifact"
	const requiredFormat = expected.formatVersion ?? FST_FORMAT_VERSION

	if (fields.formatVersion < requiredFormat) {
		return `format v${fields.formatVersion} → v${requiredFormat}`
	}

	if (fields.formatVersion < MIN_STAMPED_FORMAT_VERSION) {
		return `format v${fields.formatVersion} predates the build stamp (needs v${MIN_STAMPED_FORMAT_VERSION}+)`
	}

	const provenance = fields.provenance

	if (!provenance) return "carries no build stamp"

	if (!provenance.sourceDBMD5) {
		return `built ${provenance.builtAt} with no source checksum — rebuild to stamp one`
	}

	if (provenance.sourceDBMD5 !== expected.source.md5) {
		return `source db ${provenance.sourceDBMD5.slice(0, 8)} → ${expected.source.md5.slice(0, 8)} (built ${provenance.builtAt})`
	}

	if (provenance.sourceDBBytes != null && provenance.sourceDBBytes !== expected.source.bytes) {
		return `source db size ${provenance.sourceDBBytes} → ${expected.source.bytes} at a matching md5 — one of the two is misrecorded`
	}

	if (expected.exclusionPolicy && provenance.exclusionPolicy !== expected.exclusionPolicy) {
		return `exclusion policy ${provenance.exclusionPolicy ?? "(none)"} → ${expected.exclusionPolicy}`
	}

	return null
}

/**
 * The whole check, for a caller with a path and a source DB that wants a warning string or none.
 */
export async function fstFreshnessWarning({
	fstPath,
	sourceDBPath,
	formatVersion,
	exclusionPolicy,
	rebuildCommand,
}: {
	fstPath: PathBuilderLike
	sourceDBPath: PathBuilderLike
	formatVersion?: number | null
	exclusionPolicy?: string | null
	rebuildCommand: string
}): Promise<string | null> {
	if (!(await pathExists(fstPath)) || !(await pathExists(sourceDBPath))) return null

	const reason = fstStaleReason(await peekFSTStampFields(fstPath), {
		source: await readWOFSourceIdentity(sourceDBPath),
		formatVersion: formatVersion ?? null,
		exclusionPolicy: exclusionPolicy ?? null,
	})

	return reason ? formatFSTStaleWarning({ fstPath, reason, rebuildCommand }) : null
}

/**
 * The one warning format, so `grep -r "FST stale"` finds every site that emits one.
 */
export function formatFSTStaleWarning({
	fstPath,
	reason,
	rebuildCommand,
}: {
	fstPath: PathBuilderLike
	reason: string
	rebuildCommand: string
}): string {
	return `WARNING: FST STALE — ${fstPath.toString()}: ${reason}. Rebuild with: ${rebuildCommand}`
}
