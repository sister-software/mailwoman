// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Encodes zero-ODbL candidate strings through `span-embed.mwn1` via `neural-infer`.
 *
 * Builds version-bound `RBQ1` indexes with dense `0..N-1` ordinals paired with verified `RBM1`
 * metadata sidecars, and compares `fp32`, `int8`, and packed `RBQ1` quantization recall.
 */

import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { readMWN1 } from "@mailwoman/neural/mwn1/corruption"
import { buildRaBitQIndex, openRaBitQIndex } from "@mailwoman/neural/rabitq/codec"
import { compareRaBitQQuantization, type RaBitQComparisonReport } from "@mailwoman/neural/rabitq/compare"
import type { RaBitQBitDepth, RaBitQExpectedBinding, RaBitQHeader } from "@mailwoman/neural/rabitq/format"
import { createRaBitQRotation, type RaBitQRotation } from "@mailwoman/neural/rabitq/rotation"
import {
	encodeRaBitQMetadataSidecar,
	openRaBitQMetadataSidecar,
	type RaBitQMetadataSidecar,
} from "@mailwoman/neural/rabitq/sidecar"
import { WebNeuralWASMRunner, type WebNeuralWASMInstance } from "@mailwoman/neural/web/wasm-runner"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { isoSecondsUTC } from "@mailwoman/sdk/values/time"

import type {
	ByCountryQuantizationEntry,
	ByCountryQuantizationSummary,
	CountryRBQ1DirectoryManifest,
	CountryRBQ1DirectoryProvenance,
	CountryRBQ1IndexEntry,
} from "#geocode/correction/learned-routing/scoped-index"
import {
	buildMetadataRecordsAndVerifyProvenance,
	DEFAULT_MAX_RECORDS_PER_COUNTRY_INDEX,
	EXCLUDED_ODBL_GAZETTEER_SOURCES,
	type LoadedCandidateDBStats,
} from "#tools/training/span-embed/rabitq-index/provenance"

/**
 * Normalizer version stamped into `RBQ1` headers for `segmentByteUnits`.
 */
export const SPAN_EMBED_NORMALIZER_VERSION = "byte-units-v1"

/**
 * Default quantization bit depth for `RBQ1` indexes (`8` = symmetric `int8` retaining `>= 99%` top-1).
 */
export const DEFAULT_SPAN_INDEX_BIT_DEPTH: RaBitQBitDepth = 8

const DEFAULT_BY_COUNTRY_QUANTIZATION_SAMPLE_COUNTRIES = 5
const DEFAULT_BY_COUNTRY_QUANTIZATION_QUERIES = 32
const DEFAULT_BY_COUNTRY_QUANTIZATION_K = 10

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
 * One candidate place record indexed in an `RBQ1` blob and its paired `RBM1` sidecar.
 */
export interface SpanIndexCandidate {
	readonly recordID: number
	readonly fullID?: string
	readonly text: string
	readonly country?: string | null
	readonly parentID?: string | null
	readonly placetype?: string | null
	readonly lat?: number | null
	readonly lon?: number | null
	readonly population?: number | null
	readonly sourceLineage?: string | null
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
	readonly sidecarFile?: string | null
	readonly allowNonZeroODbL?: boolean
	readonly wasmInstance?: WebNeuralWASMInstance
	readonly wasmBytes?: Uint8Array
}

/**
 * Built version-bound dense-ordinal `RBQ1` index, verified `RBM1` sidecar, and quantization report.
 */
export interface BuiltSpanEmbedRaBitQIndex {
	readonly blob: Uint8Array<ArrayBuffer>
	readonly sidecarBytes: Uint8Array<ArrayBuffer>
	readonly sidecar: RaBitQMetadataSidecar
	readonly sidecarSHA256: string
	readonly header: RaBitQHeader
	readonly expectedBinding: RaBitQExpectedBinding
	readonly rotation: RaBitQRotation
	readonly vectors: readonly Float32Array[]
	readonly comparison: RaBitQComparisonReport
	readonly manifest: {
		readonly schemaVersion: 2
		readonly identityMode: "dense-ordinal-v1"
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
		readonly sidecarFile: string | null
		readonly sidecarByteLength: number
		readonly sidecarSHA256: string
		readonly zeroODbLVerified: boolean
		readonly provenance: {
			readonly zeroODbLVerified: boolean
			readonly includedSourceLineages: readonly string[]
			readonly excludedSources: readonly string[]
			readonly nonZeroODbLSourceLineages: readonly string[]
		}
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
 * Encodes `candidates` through `span-embed.mwn1` and packs a dense-ordinal `RBQ1`
 * index paired with a verified `RBM1` metadata sidecar.
 *
 * Stores dense `0..N-1` ordinals in the 32-bit `RBQ1` slot so wide 64-bit place IDs never collide.
 */
export async function buildSpanEmbedRaBitQIndex(opts: BuildSpanIndexOptions): Promise<BuiltSpanEmbedRaBitQIndex> {
	if (!opts.candidates.length) {
		throw new Error("cannot build RBQ1 index from zero candidates")
	}

	const { records, zeroODbLVerified, includedSourceLineages, nonZeroODbLSourceLineages } =
		buildMetadataRecordsAndVerifyProvenance(opts.candidates, opts.allowNonZeroODbL === true)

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
		stringifyJSON(
			records.map((r) => ({
				ordinal: r.ordinal,
				fullID: r.fullID,
				name: r.name,
				country: r.country,
				sourceLineage: r.sourceLineage,
			}))
		)
	)

	const sidecarBytes = encodeRaBitQMetadataSidecar({ records, sourceSnapshotHash })
	const sidecarSHA256 = sha256Hex(sidecarBytes)

	const sidecar = await openRaBitQMetadataSidecar(sidecarBytes, {
		recordCount: records.length,
		sourceSnapshotHash,
		expectedSHA256: sidecarSHA256,
	})

	const runner = await WebNeuralWASMRunner.fromBytes(opts.mwn1Bytes, {
		...(opts.wasmInstance ? { wasmInstance: opts.wasmInstance } : {}),
		...(opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : {}),
	})

	// Store dense 0..N-1 ordinals in the 32-bit RBQ1 recordIDs slot.
	// Full 64-bit identifiers live in the paired RBM1 sidecar.
	const recordIDs = new Uint32Array(records.length)
	const vectors: Float32Array[] = []
	const queryVectors: Float32Array[] = []

	try {
		for (let i = 0; i < records.length; i++) {
			recordIDs[i] = i
			const units = segmentByteUnits(records[i]!.name)
			const vec = await runner.embedByteStem(units, byteWindow)

			vectors.push(vec)
		}

		const queryTexts = opts.queries?.length
			? opts.queries
			: records.slice(0, Math.min(32, records.length)).map((r) => r.name)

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

	// Self-verify header binding and container framing immediately after packing.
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
		sidecarBytes,
		sidecar,
		sidecarSHA256,
		header: opened.header,
		expectedBinding,
		rotation,
		vectors,
		comparison,
		manifest: {
			schemaVersion: 2,
			identityMode: "dense-ordinal-v1",
			createdAt: isoSecondsUTC(),
			scope: opts.scope ?? null,
			encoderVersion,
			encoderSHA256,
			normalizerVersion,
			rotationSeedHash: rotation.seedHash,
			bitDepth,
			dim,
			recordCount: records.length,
			sourceSnapshotHash,
			blobByteLength: blob.byteLength,
			blobSHA256: sha256Hex(blob),
			sidecarFile: opts.sidecarFile ?? null,
			sidecarByteLength: sidecarBytes.byteLength,
			sidecarSHA256,
			zeroODbLVerified,
			provenance: {
				zeroODbLVerified,
				includedSourceLineages,
				excludedSources: EXCLUDED_ODBL_GAZETTEER_SOURCES,
				nonZeroODbLSourceLineages,
			},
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
	readonly allowNonZeroODbL?: boolean
	readonly candidateDBStats?: LoadedCandidateDBStats | null
	readonly quantizationSampleCountries?: readonly string[]
	readonly quantizationMaxCountries?: number
	readonly quantizationQueriesPerCountry?: number
	readonly quantizationK?: number
	readonly wasmInstance?: WebNeuralWASMInstance
	readonly wasmBytes?: Uint8Array
}

/**
 * Built per-country `RBQ1` blob, `RBM1` sidecar, and manifest entry for one country.
 */
export interface BuiltCountryRBQ1Entry {
	readonly entry: CountryRBQ1IndexEntry
	readonly blob: Uint8Array<ArrayBuffer>
	readonly sidecarBytes: Uint8Array<ArrayBuffer>
	readonly sidecar: RaBitQMetadataSidecar
}

/**
 * Built directory manifest and per-country `RBQ1` + `RBM1` entries from {@link buildByCountryRaBitQIndexes}.
 */
export interface BuiltByCountryRaBitQIndexes {
	readonly manifest: CountryRBQ1DirectoryManifest
	readonly entries: ReadonlyMap<string, BuiltCountryRBQ1Entry>
}

function selectQuantizationSampleCountries(
	builtCountries: readonly { readonly country: string; readonly recordCount: number }[],
	explicitCountries: readonly string[] | undefined,
	maxCountries: number
): string[] {
	if (!builtCountries.length) return []

	const available = new Set(builtCountries.map((c) => c.country))

	if (explicitCountries?.length) {
		return explicitCountries
			.map((cc) => cc.trim().toUpperCase())
			.filter((cc, idx, arr) => available.has(cc) && arr.indexOf(cc) === idx)
	}

	const sortedBySize = [...builtCountries].toSorted(
		(left, right) => right.recordCount - left.recordCount || left.country.localeCompare(right.country)
	)

	const picked: string[] = []

	if (available.has("US")) {
		picked.push("US")
	}

	for (const item of sortedBySize) {
		if (picked.length >= maxCountries) break

		if (!picked.includes(item.country)) {
			picked.push(item.country)
		}
	}

	return picked
}

function sampleEvenlySpacedVectors(vectors: readonly Float32Array[], maxQueries: number): Float32Array[] {
	if (vectors.length <= maxQueries) return [...vectors]

	const out: Float32Array[] = []
	const step = vectors.length / maxQueries

	for (let i = 0; i < maxQueries; i++) {
		out.push(vectors[Math.floor(i * step)]!)
	}

	return out
}

/**
 * Encodes per-country candidate sets through one warm `span-embed.mwn1` WASM runner.
 *
 * Packs compact per-country dense-ordinal `RBQ1` blobs paired with `RBM1` metadata sidecars,
 * verifies zero-ODbL provenance per record, and computes quantization recall vs. `float32`.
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
	const allowNonZeroODbL = opts.allowNonZeroODbL === true

	const quantizationMaxCountries = Math.max(
		1,
		opts.quantizationMaxCountries ?? DEFAULT_BY_COUNTRY_QUANTIZATION_SAMPLE_COUNTRIES
	)

	const quantizationQueriesPerCountry = Math.max(
		1,
		opts.quantizationQueriesPerCountry ?? DEFAULT_BY_COUNTRY_QUANTIZATION_QUERIES
	)

	const quantizationK = Math.max(1, opts.quantizationK ?? DEFAULT_BY_COUNTRY_QUANTIZATION_K)

	const runner = await WebNeuralWASMRunner.fromBytes(opts.mwn1Bytes, {
		...(opts.wasmInstance ? { wasmInstance: opts.wasmInstance } : {}),
		...(opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : {}),
	})

	const entries = new Map<string, BuiltCountryRBQ1Entry>()
	const manifestEntries: Record<string, CountryRBQ1IndexEntry> = {}
	const includedLineages = new Set<string>()
	const nonZeroLineages = new Set<string>()

	const builtVectorsByCountry = new Map<
		string,
		{
			readonly recordIDs: Uint32Array
			readonly vectors: readonly Float32Array[]
			readonly rotation: RaBitQRotation
			readonly sourceSnapshotHash: string
		}
	>()

	let totalRecords = 0
	let maxBlobBytes = 0
	let totalBlobBytes = 0
	let maxSidecarBytes = 0
	let totalSidecarBytes = 0

	try {
		const sortedCountries = [...opts.candidatesByCountry.keys()].map((cc) => cc.trim().toUpperCase()).toSorted()

		for (const country of sortedCountries) {
			const rawList = opts.candidatesByCountry.get(country) ?? opts.candidatesByCountry.get(country.toLowerCase()) ?? []
			const capped = rawList.slice(0, maxRecordsPerCountry)

			if (!capped.length) continue

			const {
				records,
				zeroODbLVerified: countryZeroODbL,
				includedSourceLineages: countryLineages,
				nonZeroODbLSourceLineages: countryNonZero,
			} = buildMetadataRecordsAndVerifyProvenance(
				capped.map((cand) => ({ ...cand, country: cand.country ?? country })),
				allowNonZeroODbL
			)

			for (const lineage of countryLineages) {
				includedLineages.add(lineage)
			}

			for (const lineage of countryNonZero) {
				nonZeroLineages.add(lineage)
			}

			// Store dense 0..N-1 ordinals in the 32-bit RBQ1 recordIDs slot.
			const recordIDs = new Uint32Array(records.length)
			const vectors: Float32Array[] = []

			for (let i = 0; i < records.length; i++) {
				recordIDs[i] = i
				const units = segmentByteUnits(records[i]!.name)

				vectors.push(await runner.embedByteStem(units, byteWindow))
			}

			const rotationSeed = `${rotationSeedPrefix}:${country}`
			const rotation = await createRaBitQRotation(dim, rotationSeed)

			const sourceSnapshotHash = sha256Hex(
				stringifyJSON(
					records.map((r) => ({
						ordinal: r.ordinal,
						fullID: r.fullID,
						name: r.name,
						country: r.country,
						sourceLineage: r.sourceLineage,
					}))
				)
			)

			const sidecarBytes = encodeRaBitQMetadataSidecar({ records, sourceSnapshotHash })
			const sidecarSHA256 = sha256Hex(sidecarBytes)

			const sidecar = await openRaBitQMetadataSidecar(sidecarBytes, {
				recordCount: records.length,
				sourceSnapshotHash,
				expectedSHA256: sidecarSHA256,
			})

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
				sidecarFile: `${country.toLowerCase()}.meta.rbm1`,
				sidecarByteLength: sidecarBytes.byteLength,
				sidecarSHA256,
				recordCount: records.length,
				blobByteLength: blob.byteLength,
				blobSHA256: sha256Hex(blob),
				bitDepth,
				dim,
				encoderVersion,
				normalizerVersion,
				rotationSeed,
				rotationSeedHash: rotation.seedHash,
				sourceSnapshotHash,
				sourceLineages: countryLineages,
				zeroODbLVerified: countryZeroODbL,
			}

			entries.set(country, { entry, blob, sidecarBytes, sidecar })
			manifestEntries[country] = entry
			builtVectorsByCountry.set(country, { recordIDs, vectors, rotation, sourceSnapshotHash })
			totalRecords += records.length
			totalBlobBytes += blob.byteLength
			totalSidecarBytes += sidecarBytes.byteLength

			if (blob.byteLength > maxBlobBytes) {
				maxBlobBytes = blob.byteLength
			}

			if (sidecarBytes.byteLength > maxSidecarBytes) {
				maxSidecarBytes = sidecarBytes.byteLength
			}
		}
	} finally {
		await runner.release()
	}

	const sampleCountries = selectQuantizationSampleCountries(
		[...entries.values()].map(({ entry }) => ({ country: entry.country, recordCount: entry.recordCount })),
		opts.quantizationSampleCountries,
		quantizationMaxCountries
	)

	let quantization: ByCountryQuantizationSummary | null = null

	if (sampleCountries.length) {
		const perCountry: ByCountryQuantizationEntry[] = []
		let totalQueries = 0
		let totalRecordsEvaluated = 0
		let weightedTop1Hits = 0
		let weightedRecalled = 0
		let weightedExpected = 0
		let totalTop1Flips = 0
		let totalLostCandidates = 0

		for (const country of sampleCountries) {
			const data = builtVectorsByCountry.get(country)!
			const queries = sampleEvenlySpacedVectors(data.vectors, quantizationQueriesPerCountry)
			const effectiveK = Math.min(quantizationK, data.recordIDs.length)

			const report = compareRaBitQQuantization({
				recordIDs: data.recordIDs,
				vectors: data.vectors,
				queries,
				k: effectiveK,
				bitDepths: [bitDepth],
				rotation: data.rotation,
				encoderVersion,
				normalizerVersion,
				sourceSnapshotHash: data.sourceSnapshotHash,
			})

			const metrics = report.rabitq.find((m) => m.bitDepth === bitDepth) ?? report.int8

			perCountry.push({
				country,
				recordCount: report.recordCount,
				queryCount: report.queryCount,
				k: report.k,
				recallAt1: metrics.recallAt1,
				recallAtK: metrics.recallAtK,
				top1FlipCount: metrics.top1FlipCount,
				lostCandidateCount: metrics.lostCandidateCount,
				float32TotalBytes: report.float32TotalBytes,
				indexTotalBytes: metrics.totalIndexBytes,
				compressionRatioVsFloat32: metrics.compressionRatioVsFloat32,
			})

			totalQueries += report.queryCount
			totalRecordsEvaluated += report.recordCount
			weightedTop1Hits += metrics.recallAt1 * report.queryCount
			const expectedCount = report.queryCount * report.k

			weightedRecalled += expectedCount - metrics.lostCandidateCount
			weightedExpected += expectedCount
			totalTop1Flips += metrics.top1FlipCount
			totalLostCandidates += metrics.lostCandidateCount
		}

		quantization = {
			bitDepth,
			k: quantizationK,
			countriesSampled: sampleCountries,
			totalRecordsEvaluated,
			totalQueries,
			recallAt1: totalQueries > 0 ? weightedTop1Hits / totalQueries : 1,
			recallAtK: weightedExpected > 0 ? weightedRecalled / weightedExpected : 1,
			top1FlipCount: totalTop1Flips,
			lostCandidateCount: totalLostCandidates,
			perCountry,
		}
	}

	const zeroODbLVerified = nonZeroLineages.size === 0 && totalRecords > 0

	const provenance: CountryRBQ1DirectoryProvenance = {
		zeroODbLVerified,
		includedSourceLineages: [...includedLineages].toSorted(),
		excludedSources: EXCLUDED_ODBL_GAZETTEER_SOURCES,
		nonZeroODbLSourceLineages: [...nonZeroLineages].toSorted(),
		rejectedODbLRowCount: opts.candidateDBStats?.rejectedODbLRowCount ?? 0,
		candidateDBManifestSource: opts.candidateDBStats?.candidateDBManifestSource ?? null,
		candidateDBManifestLicense: opts.candidateDBStats?.candidateDBManifestLicense ?? null,
	}

	const manifest: CountryRBQ1DirectoryManifest = {
		schemaVersion: 2,
		identityMode: "dense-ordinal-v1",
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
		totalBlobBytes,
		maxSidecarBytes,
		totalSidecarBytes,
		zeroODbLVerified,
		provenance,
		quantization,
		entries: manifestEntries,
	}

	return { manifest, entries }
}
