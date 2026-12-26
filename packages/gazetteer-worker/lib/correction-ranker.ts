// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * R2 reader for published `correction-ranker.json` artifacts in `PUBLIC_BUCKET`.
 *
 * Reads `mailwoman/<locale>/<version>/correction-ranker.json`, inflates gzip payloads
 * transparently, verifies optional SHA-256 integrity, and validates the GBDT artifact schema.
 */

import type { R2Bucket } from "@cloudflare/workers-types"
import { hexOf, sha256Bytes } from "@mailwoman/core/crypto/digest"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import {
	validateLearnedRankerArtifact,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"

import { readMaybeGzipR2Bytes } from "#span-index"

const CORRECTION_RANKER_FILENAME = "correction-ranker.json"
const CORRECTION_RANKER_PREFIX = "mailwoman"
const CORRECTION_RANKER_DEFAULT_LOCALE = "en-us"
const CORRECTION_RANKER_MAX_BYTES = 2 * 1024 * 1024

const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/u
const SHA256_HEX_RE = /^[0-9a-f]{64}$/u

/**
 * RPC query accepted by `GazetteerWorker.readCorrectionRanker`.
 */
export interface CorrectionRankerQuery {
	/**
	 * Primary release locale directory segment (for example `"global"` or `"en-us"`).
	 */
	readonly locale?: string
	/**
	 * Primary release version directory segment (for example `"v13.1.0"`).
	 */
	readonly version?: string
	/**
	 * Secondary locale segment probed if the primary key is absent (defaults to `"en-us"`).
	 */
	readonly fallbackLocale?: string
	/**
	 * Secondary release version segment probed if the primary version key is absent.
	 */
	readonly fallbackVersion?: string
	/**
	 * Optional lowercase 64-hex SHA-256 digest required for the primary key.
	 */
	readonly expectedSHA256?: string
}

/**
 * Validated correction ranker payload returned by `GazetteerWorker.readCorrectionRanker`.
 */
export interface CorrectionRankerResponse {
	readonly artifact: LearnedCandidateRankerArtifact
	readonly sha256: string
	readonly byteLength: number
	readonly key: string
}

function sanitizeSegment(raw: string | undefined): string | null {
	if (!raw) return null

	const trimmed = raw.trim()

	if (!trimmed || trimmed === "." || trimmed === ".." || !SAFE_SEGMENT_RE.test(trimmed)) {
		return null
	}

	return trimmed
}

function normalizeVersionSegment(raw: string | undefined): string | null {
	const segment = sanitizeSegment(raw)

	if (!segment) return null

	return segment.startsWith("v") ? segment : `v${segment}`
}

function buildCandidateRankerKeys(query: CorrectionRankerQuery): string[] {
	const primaryLocale = sanitizeSegment(query.locale)?.toLowerCase() ?? CORRECTION_RANKER_DEFAULT_LOCALE
	const primaryVersion = normalizeVersionSegment(query.version)
	const fallbackLocale = sanitizeSegment(query.fallbackLocale)?.toLowerCase() ?? CORRECTION_RANKER_DEFAULT_LOCALE
	const fallbackVersion = normalizeVersionSegment(query.fallbackVersion)

	const keys: string[] = []

	const push = (locale: string, version: string | null) => {
		if (!version) return

		const key = `${CORRECTION_RANKER_PREFIX}/${locale}/${version}/${CORRECTION_RANKER_FILENAME}`

		if (!keys.includes(key)) {
			keys.push(key)
		}
	}

	push(primaryLocale, primaryVersion)
	push(fallbackLocale, primaryVersion)
	push(primaryLocale, fallbackVersion)
	push(fallbackLocale, fallbackVersion)

	return keys
}

/**
 * Reads and validates a published `correction-ranker.json` object from `PUBLIC_BUCKET`.
 *
 * Returns `null` when none of the candidate keys exist in R2.
 * Throws on integrity mismatch, oversized payloads, malformed JSON, or invalid schema.
 */
export async function readCorrectionRankerFromR2(
	bucket: R2Bucket,
	query: CorrectionRankerQuery = {}
): Promise<CorrectionRankerResponse | null> {
	const keys = buildCandidateRankerKeys(query)

	if (!keys.length) return null

	let expectedSHA256: string | null = null

	if (query.expectedSHA256 != null) {
		const normalized = query.expectedSHA256.trim().toLowerCase()

		if (!SHA256_HEX_RE.test(normalized)) {
			throw new Error(`Invalid expectedSHA256 for correction ranker: ${query.expectedSHA256}`)
		}

		expectedSHA256 = normalized
	}

	let matchedKey: string | null = null
	let matchedObject: Awaited<ReturnType<R2Bucket["get"]>> = null

	for (const key of keys) {
		const object = await bucket.get(key)

		if (object) {
			matchedKey = key
			matchedObject = object

			break
		}
	}

	if (!matchedObject || !matchedKey) {
		return null
	}

	const { decoded } = await readMaybeGzipR2Bytes(matchedObject)

	if (decoded.byteLength > CORRECTION_RANKER_MAX_BYTES) {
		throw new Error(
			`Correction ranker at ${matchedKey} exceeds size limit (${decoded.byteLength} > ${CORRECTION_RANKER_MAX_BYTES})`
		)
	}

	const sha256 = hexOf(await sha256Bytes(decoded))

	if (expectedSHA256 != null && matchedKey === keys[0] && sha256 !== expectedSHA256) {
		throw new Error(`Correction ranker SHA-256 mismatch at ${matchedKey}: expected ${expectedSHA256}, got ${sha256}`)
	}

	const rawText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(decoded)
	const parsed = parseJSONStrict<unknown>(rawText)
	const artifact = validateLearnedRankerArtifact(parsed)

	return {
		artifact,
		sha256,
		byteLength: decoded.byteLength,
		key: matchedKey,
	}
}
