// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Encodes zero-ODbL candidate strings through `span-embed.mwn1` via `neural-infer`.
 *
 * Builds a version-bound `RBQ1` RaBitQ index and compares `fp32`, `int8`, and `RBQ1` search.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { isoSecondsUTC } from "@mailwoman/core/utils"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { readMWN1 } from "@mailwoman/neural/mwn1/corruption"
import { buildRaBitQIndex, openRaBitQIndex, type RaBitQSearchHit } from "@mailwoman/neural/rabitq/codec"
import { compareRaBitQQuantization, type RaBitQComparisonReport } from "@mailwoman/neural/rabitq/compare"
import {
	readRaBitQHeader,
	type RaBitQBitDepth,
	type RaBitQExpectedBinding,
	type RaBitQHeader,
} from "@mailwoman/neural/rabitq/format"
import { createRaBitQRotation, type RaBitQRotation } from "@mailwoman/neural/rabitq/rotation"
import { WebNeuralWASMRunner, type WebNeuralWASMInstance } from "@mailwoman/neural/web/wasm-runner"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import {
	DEFAULT_MAX_COUNTRY_RBQ1_BYTES,
	ScopedRBQ1IndexMap,
	type CountryRBQ1DirectoryManifest,
	type CountryRBQ1IndexEntry,
	type LearnedSpanRetrievalCandidate,
	type LearnedSpanRetriever,
} from "#geocode/correction/learned-routing"
import type { CandidateDBSchema } from "#tools/training/span-embed/pairs/extract"

/**
 * Normalizer version stamped into `RBQ1` headers for `segmentByteUnits`.
 */
export const SPAN_EMBED_NORMALIZER_VERSION = "byte-units-v1"

/**
 * Default quantization bit depth for `RBQ1` indexes (`8` = symmetric `int8` retaining `>= 99%` top-1).
 */
export const DEFAULT_SPAN_INDEX_BIT_DEPTH: RaBitQBitDepth = 8

/**
 * Default maximum number of prominent WOF places indexed when building a scoped index.
 */
export const DEFAULT_SPAN_INDEX_MAX_WOF = 200_000

/**
 * Default maximum WOF places per country `RBQ1` file so each `int8` blob stays `< 2 MiB`.
 */
export const DEFAULT_MAX_RECORDS_PER_COUNTRY_INDEX = 12_000

const PROMINENT_WOF_PLACETYPES = new Set([
	"locality",
	"region",
	"country",
	"county",
	"neighbourhood",
	"borough",
	"macrocounty",
	"macroregion",
])

/**
 * Parsed scope selector for building scoped `RBQ1` indexes.
 */
export type SpanIndexScope =
	| { readonly kind: "global-places"; readonly label: "global-places" }
	| { readonly kind: "country"; readonly country: string; readonly label: string }
	| { readonly kind: "by-country"; readonly label: "by-country" }

/**
 * Parses a CLI `--scope` selector (`global-places`, `country:<ISO2>`, or `by-country`).
 */
export function parseSpanIndexScope(raw: string): SpanIndexScope {
	const trimmed = raw.trim()

	if (trimmed === "global-places") {
		return { kind: "global-places", label: "global-places" }
	}

	if (trimmed === "by-country") {
		return { kind: "by-country", label: "by-country" }
	}

	const countryMatch = /^country:([A-Za-z]{2})$/u.exec(trimmed)

	if (countryMatch) {
		const country = countryMatch[1]!.toUpperCase()

		return { kind: "country", country, label: `country:${country}` }
	}

	throw new Error(
		`unsupported --scope "${raw}"; expected "global-places", "country:<ISO2>" (for example country:US), or "by-country"`
	)
}

/**
 * One zero-ODbL candidate string indexed in an `RBQ1` blob.
 */
export interface SpanIndexCandidate {
	readonly recordID: number
	readonly text: string
	readonly country?: string | null
	readonly placetype?: string | null
	readonly population?: number | null
}

/**
 * Filters a candidate list by an optional {@link SpanIndexScope} and maximum record cap.
 */
export function filterSpanIndexCandidates(
	candidates: readonly SpanIndexCandidate[],
	options: { readonly scope?: SpanIndexScope | null; readonly maxCandidates?: number | null } = {}
): SpanIndexCandidate[] {
	const scope = options.scope ?? null
	const maxCandidates = options.maxCandidates ?? null
	const out: SpanIndexCandidate[] = []

	for (const candidate of candidates) {
		if (scope?.kind === "country") {
			const cc = candidate.country?.trim().toUpperCase() ?? null

			if (cc !== scope.country) continue
		}

		out.push(candidate)

		if (maxCandidates != null && out.length >= maxCandidates) {
			break
		}
	}

	return out
}

/**
 * Loads prominent zero-ODbL WOF places from `candidate.db` ordered by population for scoped `RBQ1` indexing.
 */
export async function loadScopedWOFCandidates(opts: {
	readonly candidateDBPath: PathBuilderLike
	readonly scope: SpanIndexScope
	readonly maxWOF?: number
}): Promise<SpanIndexCandidate[]> {
	const maxWOF = opts.maxWOF ?? DEFAULT_SPAN_INDEX_MAX_WOF

	if (maxWOF <= 0) return []

	using db = await openBuiltClient<CandidateDBSchema>(opts.candidateDBPath)

	const [countries, placetypes] = await Promise.all([
		db.selectFrom("country_codes").select(["id", "code"]).execute(),
		db.selectFrom("placetype_codes").select(["id", "placetype"]).execute(),
	])

	const countryByID = new Map(countries.map((c) => [c.id, c.code.toUpperCase()]))
	const placetypeByID = new Map(placetypes.map((p) => [p.id, p.placetype]))

	const targetPlacetypeIDs = [...placetypeByID.entries()]
		.filter(([, pt]) => PROMINENT_WOF_PLACETYPES.has(pt))
		.map(([id]) => id)

	if (!targetPlacetypeIDs.length) return []

	let targetCountryID: number | null = null

	if (opts.scope.kind === "country") {
		const targetCountry = opts.scope.country
		const match = countries.find((c) => c.code.toUpperCase() === targetCountry)

		if (!match) return []

		targetCountryID = match.id
	}

	let query = db
		.selectFrom("candidate")
		.select(["spr_id", "name", "country_id", "placetype_id", "is_primary", "population"])
		.where("placetype_id", "in", targetPlacetypeIDs)
		.where("is_primary", "=", 1)
		.where("name", "is not", null)

	if (targetCountryID != null) {
		query = query.where("country_id", "=", targetCountryID)
	}

	const rows = await query
		.orderBy("population", "desc")
		.limit(Math.ceil(maxWOF * 1.25))
		.execute()

	const seen = new Set<number>()
	const out: SpanIndexCandidate[] = []

	for (const row of rows) {
		if (out.length >= maxWOF) break

		const text = row.name?.trim()

		if (!text || seen.has(row.spr_id)) continue

		seen.add(row.spr_id)

		out.push({
			recordID: row.spr_id >>> 0,
			text,
			country: countryByID.get(row.country_id) ?? null,
			placetype: placetypeByID.get(row.placetype_id) ?? null,
			population: row.population ?? null,
		})
	}

	return out
}

/**
 * Options for {@linkcode buildSpanEmbedRaBitQIndex}.
 */
export interface BuildSpanIndexOptions {
	readonly mwn1Bytes: Uint8Array
	readonly candidates: readonly SpanIndexCandidate[]
	readonly queries?: readonly string[]
	readonly bitDepth?: RaBitQBitDepth
	readonly compareBitDepths?: readonly RaBitQBitDepth[]
	readonly rotationSeed?: string | number
	readonly k?: number
	readonly scope?: string | null
	readonly encoderVersion?: string
	readonly normalizerVersion?: string
	readonly wasmInstance?: WebNeuralWASMInstance
	readonly wasmBytes?: Uint8Array
}

/**
 * Built version-bound `RBQ1` binary index, rotation metadata, and `fp32` vs `int8` vs `RBQ1` report.
 */
export interface BuiltSpanEmbedRaBitQIndex {
	readonly blob: Uint8Array<ArrayBuffer>
	readonly header: RaBitQHeader
	readonly expectedBinding: RaBitQExpectedBinding
	readonly rotation: RaBitQRotation
	readonly vectors: readonly Float32Array[]
	readonly comparison: RaBitQComparisonReport
	readonly manifest: {
		readonly createdAt: string
		readonly scope: string | null
		readonly encoderVersion: string
		readonly encoderSHA256: string
		readonly normalizerVersion: string
		readonly rotationSeedHash: string
		readonly bitDepth: RaBitQBitDepth
		readonly dim: number
		readonly recordCount: number
		readonly sourceSnapshotHash: string
		readonly blobByteLength: number
		readonly blobSHA256: string
		readonly comparison: {
			readonly k: number
			readonly queryCount: number
			readonly float32TotalBytes: number
			readonly int8: RaBitQComparisonReport["int8"]
			readonly rabitq: RaBitQComparisonReport["rabitq"]
		}
	}
}

/**
 * Encodes `candidates` through `span-embed.mwn1` and packs a version-bound `RBQ1` index.
 *
 * Verifies header binding and compares `fp32`, `int8`, and packed `RBQ1` on identical record IDs.
 */
export async function buildSpanEmbedRaBitQIndex(opts: BuildSpanIndexOptions): Promise<BuiltSpanEmbedRaBitQIndex> {
	if (!opts.candidates.length) {
		throw new Error("cannot build RBQ1 index from zero candidates")
	}

	const parsed = readMWN1(opts.mwn1Bytes)
	const byteWindow = parsed.config.byteWindow
	const dim = parsed.config.embeddingDim || parsed.config.hiddenSize
	const encoderSHA256 = sha256Hex(opts.mwn1Bytes)
	const encoderVersion = opts.encoderVersion ?? `span-embed:${encoderSHA256.slice(0, 16)}`
	const normalizerVersion = opts.normalizerVersion ?? SPAN_EMBED_NORMALIZER_VERSION
	const bitDepth: RaBitQBitDepth = opts.bitDepth ?? DEFAULT_SPAN_INDEX_BIT_DEPTH
	const compareBitDepths: readonly RaBitQBitDepth[] = opts.compareBitDepths ?? [1, 2, 4, 8]
	const rotationSeed = opts.rotationSeed ?? `mailwoman-rabitq-${encoderVersion}`
	const k = Math.min(opts.k ?? 10, opts.candidates.length)

	const sourceSnapshotHash = sha256Hex(
		stringifyJSON(opts.candidates.map((c) => ({ recordID: c.recordID, text: c.text })))
	)

	const runner = await WebNeuralWASMRunner.fromBytes(opts.mwn1Bytes, {
		...(opts.wasmInstance ? { wasmInstance: opts.wasmInstance } : {}),
		...(opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : {}),
	})

	const recordIDs = new Uint32Array(opts.candidates.length)
	const vectors: Float32Array[] = []
	const queryVectors: Float32Array[] = []

	try {
		for (let i = 0; i < opts.candidates.length; i++) {
			const candidate = opts.candidates[i]!

			recordIDs[i] = candidate.recordID >>> 0
			const units = segmentByteUnits(candidate.text)
			const vec = await runner.embedByteStem(units, byteWindow)

			vectors.push(vec)
		}

		const queryTexts = opts.queries?.length
			? opts.queries
			: opts.candidates.slice(0, Math.min(32, opts.candidates.length)).map((c) => c.text)

		for (const query of queryTexts) {
			const units = segmentByteUnits(query)

			queryVectors.push(await runner.embedByteStem(units, byteWindow))
		}
	} finally {
		await runner.release()
	}

	const rotation = await createRaBitQRotation(dim, rotationSeed)

	const blob = buildRaBitQIndex({
		recordIDs,
		vectors,
		rotation,
		bitDepth,
		encoderVersion,
		normalizerVersion,
		sourceSnapshotHash,
	})

	const expectedBinding: RaBitQExpectedBinding = {
		encoderVersion,
		normalizerVersion,
		rotationSeedHash: rotation.seedHash,
		bitDepth,
		sourceSnapshotHash,
		dim,
	}

	// Self-verify header binding & container framing immediately after packing.
	const opened = openRaBitQIndex(blob, expectedBinding, rotation)

	const comparison = compareRaBitQQuantization({
		recordIDs,
		vectors,
		queries: queryVectors,
		k,
		bitDepths: compareBitDepths,
		rotation,
		encoderVersion,
		normalizerVersion,
		sourceSnapshotHash,
	})

	return {
		blob,
		header: opened.header,
		expectedBinding,
		rotation,
		vectors,
		comparison,
		manifest: {
			createdAt: isoSecondsUTC(),
			scope: opts.scope ?? null,
			encoderVersion,
			encoderSHA256,
			normalizerVersion,
			rotationSeedHash: rotation.seedHash,
			bitDepth,
			dim,
			recordCount: opts.candidates.length,
			sourceSnapshotHash,
			blobByteLength: blob.byteLength,
			blobSHA256: sha256Hex(blob),
			comparison: {
				k: comparison.k,
				queryCount: comparison.queryCount,
				float32TotalBytes: comparison.float32TotalBytes,
				int8: comparison.int8,
				rabitq: comparison.rabitq,
			},
		},
	}
}

/**
 * Loads prominent zero-ODbL WOF places from `candidate.db` grouped by ISO 3166-1 alpha-2 country code.
 */
export async function loadByCountryWOFCandidates(opts: {
	readonly candidateDBPath: PathBuilderLike
	readonly countries?: readonly string[] | null
	readonly maxPerCountry?: number
}): Promise<Map<string, SpanIndexCandidate[]>> {
	const maxPerCountry = opts.maxPerCountry ?? DEFAULT_MAX_RECORDS_PER_COUNTRY_INDEX
	const out = new Map<string, SpanIndexCandidate[]>()

	if (maxPerCountry <= 0) return out

	using db = await openBuiltClient<CandidateDBSchema>(opts.candidateDBPath)

	const [countries, placetypes] = await Promise.all([
		db.selectFrom("country_codes").select(["id", "code"]).execute(),
		db.selectFrom("placetype_codes").select(["id", "placetype"]).execute(),
	])

	const placetypeByID = new Map(placetypes.map((p) => [p.id, p.placetype]))

	const targetPlacetypeIDs = [...placetypeByID.entries()]
		.filter(([, pt]) => PROMINENT_WOF_PLACETYPES.has(pt))
		.map(([id]) => id)

	if (!targetPlacetypeIDs.length) return out

	const filterSet = opts.countries?.length ? new Set(opts.countries.map((cc) => cc.trim().toUpperCase())) : null

	for (const countryRow of countries) {
		const cc = countryRow.code.trim().toUpperCase()

		if (!/^[A-Z]{2}$/u.test(cc) || cc === "ZZ") continue

		if (filterSet && !filterSet.has(cc)) continue

		const rows = await db
			.selectFrom("candidate")
			.select(["spr_id", "name", "country_id", "placetype_id", "is_primary", "population"])
			.where("placetype_id", "in", targetPlacetypeIDs)
			.where("is_primary", "=", 1)
			.where("country_id", "=", countryRow.id)
			.where("name", "is not", null)
			.orderBy("population", "desc")
			.limit(Math.ceil(maxPerCountry * 1.25))
			.execute()

		const seen = new Set<number>()
		const bucket: SpanIndexCandidate[] = []

		for (const row of rows) {
			if (bucket.length >= maxPerCountry) break

			const text = row.name?.trim()

			if (!text || seen.has(row.spr_id)) continue

			seen.add(row.spr_id)

			bucket.push({
				recordID: row.spr_id >>> 0,
				text,
				country: cc,
				placetype: placetypeByID.get(row.placetype_id) ?? null,
				population: row.population ?? null,
			})
		}

		if (bucket.length) {
			out.set(cc, bucket)
		}
	}

	return out
}

/**
 * Options for {@link buildByCountryRaBitQIndexes}.
 */
export interface BuildByCountryIndexOptions {
	readonly mwn1Bytes: Uint8Array
	readonly candidatesByCountry: ReadonlyMap<string, readonly SpanIndexCandidate[]>
	readonly bitDepth?: RaBitQBitDepth
	readonly rotationSeedPrefix?: string
	readonly encoderVersion?: string
	readonly normalizerVersion?: string
	readonly maxRecordsPerCountry?: number
	readonly wasmInstance?: WebNeuralWASMInstance
	readonly wasmBytes?: Uint8Array
}

/**
 * Built directory manifest and per-country `RBQ1` blobs from {@link buildByCountryRaBitQIndexes}.
 */
export interface BuiltByCountryRaBitQIndexes {
	readonly manifest: CountryRBQ1DirectoryManifest
	readonly entries: ReadonlyMap<
		string,
		{ readonly entry: CountryRBQ1IndexEntry; readonly blob: Uint8Array<ArrayBuffer> }
	>
}

/**
 * Encodes per-country candidate sets through one warm `span-embed.mwn1` WASM runner.
 *
 * Packs compact `< 2 MiB` per-country `int8` `RBQ1` blobs with a unified directory manifest.
 */
export async function buildByCountryRaBitQIndexes(
	opts: BuildByCountryIndexOptions
): Promise<BuiltByCountryRaBitQIndexes> {
	const parsed = readMWN1(opts.mwn1Bytes)
	const byteWindow = parsed.config.byteWindow
	const dim = parsed.config.embeddingDim || parsed.config.hiddenSize
	const encoderSHA256 = sha256Hex(opts.mwn1Bytes)
	const encoderVersion = opts.encoderVersion ?? `span-embed:${encoderSHA256.slice(0, 16)}`
	const normalizerVersion = opts.normalizerVersion ?? SPAN_EMBED_NORMALIZER_VERSION
	const bitDepth: RaBitQBitDepth = opts.bitDepth ?? DEFAULT_SPAN_INDEX_BIT_DEPTH
	const maxRecordsPerCountry = opts.maxRecordsPerCountry ?? DEFAULT_MAX_RECORDS_PER_COUNTRY_INDEX
	const rotationSeedPrefix = opts.rotationSeedPrefix ?? `mailwoman-rabitq-${encoderVersion}`

	const runner = await WebNeuralWASMRunner.fromBytes(opts.mwn1Bytes, {
		...(opts.wasmInstance ? { wasmInstance: opts.wasmInstance } : {}),
		...(opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : {}),
	})

	const entries = new Map<string, { readonly entry: CountryRBQ1IndexEntry; readonly blob: Uint8Array<ArrayBuffer> }>()
	const manifestEntries: Record<string, CountryRBQ1IndexEntry> = {}
	let totalRecords = 0
	let maxBlobBytes = 0

	try {
		const sortedCountries = [...opts.candidatesByCountry.keys()].map((cc) => cc.trim().toUpperCase()).toSorted()

		for (const country of sortedCountries) {
			const rawList = opts.candidatesByCountry.get(country) ?? opts.candidatesByCountry.get(country.toLowerCase()) ?? []
			const capped = rawList.slice(0, maxRecordsPerCountry)

			if (!capped.length) continue

			const recordIDs = new Uint32Array(capped.length)
			const vectors: Float32Array[] = []

			for (let i = 0; i < capped.length; i++) {
				const candidate = capped[i]!

				recordIDs[i] = candidate.recordID >>> 0
				const units = segmentByteUnits(candidate.text)

				vectors.push(await runner.embedByteStem(units, byteWindow))
			}

			const rotationSeed = `${rotationSeedPrefix}:${country}`
			const rotation = await createRaBitQRotation(dim, rotationSeed)

			const sourceSnapshotHash = sha256Hex(stringifyJSON(capped.map((c) => ({ recordID: c.recordID, text: c.text }))))

			const blob = buildRaBitQIndex({
				recordIDs,
				vectors,
				rotation,
				bitDepth,
				encoderVersion,
				normalizerVersion,
				sourceSnapshotHash,
			})

			const expectedBinding: RaBitQExpectedBinding = {
				encoderVersion,
				normalizerVersion,
				rotationSeedHash: rotation.seedHash,
				bitDepth,
				sourceSnapshotHash,
				dim,
			}

			// Self-verify header binding immediately after packing.
			openRaBitQIndex(blob, expectedBinding, rotation)

			const entry: CountryRBQ1IndexEntry = {
				country,
				file: `${country.toLowerCase()}.rbq1`,
				recordCount: capped.length,
				blobByteLength: blob.byteLength,
				blobSHA256: sha256Hex(blob),
				bitDepth,
				dim,
				encoderVersion,
				normalizerVersion,
				rotationSeed,
				rotationSeedHash: rotation.seedHash,
				sourceSnapshotHash,
			}

			entries.set(country, { entry, blob })
			manifestEntries[country] = entry
			totalRecords += capped.length

			if (blob.byteLength > maxBlobBytes) {
				maxBlobBytes = blob.byteLength
			}
		}
	} finally {
		await runner.release()
	}

	const manifest: CountryRBQ1DirectoryManifest = {
		schemaVersion: 1,
		createdAt: isoSecondsUTC(),
		encoderVersion,
		encoderSHA256,
		normalizerVersion,
		bitDepth,
		dim,
		maxRecordsPerCountry,
		totalCountries: entries.size,
		totalRecords,
		maxBlobBytes,
		entries: manifestEntries,
	}

	return { manifest, entries }
}

/**
 * Opens a per-country `RBQ1` directory (`manifest.json` + `<cc>.rbq1`) backed by `WebNeuralWASMRunner`.
 */
export async function openCountryRBQ1Directory(opts: {
	readonly dirPath: PathBuilderLike
	readonly mwn1Bytes: Uint8Array
	readonly resolveHit: (country: string, hit: RaBitQSearchHit) => LearnedSpanRetrievalCandidate | null
	readonly maxBlobBytes?: number
	readonly wasmBytes?: Uint8Array
}): Promise<{
	readonly retriever: ScopedRBQ1IndexMap
	readonly manifest: CountryRBQ1DirectoryManifest
	readonly release: () => Promise<void>
}> {
	const dir = PathBuilder.from(opts.dirPath.toString())
	const manifestPath = dir("manifest.json")
	const manifest = await readLocalJSONFile<CountryRBQ1DirectoryManifest>(manifestPath)
	const parsed = readMWN1(opts.mwn1Bytes)
	const byteWindow = parsed.config.byteWindow

	const runner = await WebNeuralWASMRunner.fromBytes(
		opts.mwn1Bytes,
		opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : undefined
	)

	const retriever = new ScopedRBQ1IndexMap({
		manifest,
		embedSpan: (text) => runner.embedByteStem(segmentByteUnits(text), byteWindow),
		loadCountryBlob: async (_country, entry) => {
			const blobPath = dir(entry.file)

			if (!(await pathExists(blobPath))) return null

			return new Uint8Array(await readLocalBuffer(blobPath))
		},
		resolveHit: opts.resolveHit,
		maxBlobBytes: opts.maxBlobBytes ?? DEFAULT_MAX_COUNTRY_RBQ1_BYTES,
	})

	return {
		retriever,
		manifest,
		release: () => runner.release(),
	}
}

/**
 * Opens a single-file `RBQ1` blob backed by `WebNeuralWASMRunner` as a {@link LearnedSpanRetriever}.
 */
export async function openSingleFileRBQ1Index(opts: {
	readonly filePath: PathBuilderLike
	readonly mwn1Bytes: Uint8Array
	readonly resolveHit: (hit: RaBitQSearchHit) => LearnedSpanRetrievalCandidate | null
	readonly rotationSeed?: string | number
	readonly wasmBytes?: Uint8Array
}): Promise<{
	readonly retriever: LearnedSpanRetriever
	readonly header: RaBitQHeader
	readonly release: () => Promise<void>
}> {
	const bytes = new Uint8Array(await readLocalBuffer(PathBuilder.from(opts.filePath.toString())))
	const header = readRaBitQHeader(bytes)
	const parsed = readMWN1(opts.mwn1Bytes)
	const byteWindow = parsed.config.byteWindow
	const rotationSeed = opts.rotationSeed ?? `mailwoman-rabitq-${header.encoderVersion}`
	const rotation = await createRaBitQRotation(header.dim, rotationSeed)

	const expectedBinding: RaBitQExpectedBinding = {
		encoderVersion: header.encoderVersion,
		normalizerVersion: header.normalizerVersion,
		rotationSeedHash: header.rotationSeedHash,
		bitDepth: header.bitDepth,
		sourceSnapshotHash: header.sourceSnapshotHash,
		dim: header.dim,
	}

	// Verify header binding at open time before serving any retrieval queries.
	openRaBitQIndex(bytes, expectedBinding, rotation)

	const runner = await WebNeuralWASMRunner.fromBytes(
		opts.mwn1Bytes,
		opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : undefined
	)

	const scopeBlob = {
		bytes,
		expectedBinding,
		rotation,
		resolveHit: opts.resolveHit,
	}

	const retriever: LearnedSpanRetriever = {
		embedSpan: (text) => runner.embedByteStem(segmentByteUnits(text), byteWindow),
		loadScopeBlob: async () => scopeBlob,
	}

	return {
		retriever,
		header,
		release: () => runner.release(),
	}
}
