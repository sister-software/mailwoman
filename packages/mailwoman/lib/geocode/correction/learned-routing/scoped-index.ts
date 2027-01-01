// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Country-scoped `RBQ1` + `RBM1` index map with bounded LRU caching and sidecar verification.
 */

import { hexOf, sha256Bytes } from "@mailwoman/license/crypto/digest"
import {
	createRaBitQRotation,
	openRaBitQMetadataSidecar,
	RaBitQSidecarError,
	type RaBitQBitDepth,
	type RaBitQExpectedBinding,
	type RaBitQMetadataRecord,
	type RaBitQRotation,
	type RaBitQSearchHit,
} from "@mailwoman/neural/rabitq"

import type { LearnedSpanRetrievalCandidate, LearnedSpanRetriever } from "#geocode/correction/learned-routing"
import { extractCountryFromScopeKey } from "#geocode/correction/learned-routing/helpers"

/**
 * Default maximum per-country `RBQ1` file size (`2 MiB`) enforced by {@link ScopedRBQ1IndexMap}.
 *
 * Keeps country-scoped retrieval compact on Workers and browsers instead of scanning a 27 MB global blob.
 *
 * @public
 */
export const DEFAULT_MAX_COUNTRY_RBQ1_BYTES = 2 * 1024 * 1024

/**
 * Default maximum per-country `RBM1` metadata sidecar size (`2 MiB`) enforced by {@link ScopedRBQ1IndexMap}.
 *
 * @public
 */
export const DEFAULT_MAX_COUNTRY_SIDECAR_BYTES = 2 * 1024 * 1024

/**
 * Default LRU bound on loaded country `RBQ1` + `RBM1` entries in {@link ScopedRBQ1IndexMap}.
 *
 * @public
 */
export const DEFAULT_MAX_LOADED_COUNTRIES = 16

/**
 * Manifest metadata for one per-country `int8` `RBQ1` file and its paired dense-ordinal sidecar.
 *
 * @public
 */
export interface CountryRBQ1IndexEntry {
	readonly country: string
	readonly file: string
	readonly sidecarFile?: string
	readonly sidecarByteLength?: number
	readonly sidecarSHA256?: string
	readonly recordCount: number
	readonly blobByteLength: number
	readonly blobSHA256: string
	readonly bitDepth: RaBitQBitDepth
	readonly dim: number
	readonly encoderVersion: string
	readonly normalizerVersion: string
	readonly rotationSeed: string
	readonly rotationSeedHash: string
	readonly sourceSnapshotHash: string
	readonly sourceLineages?: readonly string[]
	readonly zeroODbLVerified?: boolean
}

/**
 * Per-country quantization recall metrics measured against exact `float32` on sampled countries.
 *
 * @public
 */
export interface ByCountryQuantizationEntry {
	readonly country: string
	readonly recordCount: number
	readonly queryCount: number
	readonly k: number
	readonly recallAt1: number
	readonly recallAtK: number
	readonly top1FlipCount: number
	readonly lostCandidateCount: number
	readonly float32TotalBytes: number
	readonly indexTotalBytes: number
	readonly compressionRatioVsFloat32: number
}

/**
 * Aggregate quantization recall summary recorded in a per-country `RBQ1` directory manifest.
 *
 * @public
 */
export interface ByCountryQuantizationSummary {
	readonly bitDepth: RaBitQBitDepth
	readonly k: number
	readonly countriesSampled: readonly string[]
	readonly totalRecordsEvaluated: number
	readonly totalQueries: number
	readonly recallAt1: number
	readonly recallAtK: number
	readonly top1FlipCount: number
	readonly lostCandidateCount: number
	readonly perCountry: readonly ByCountryQuantizationEntry[]
}

/**
 * Source-lineage and zero-ODbL verification metadata recorded on a per-country `RBQ1` manifest.
 *
 * @public
 */
export interface CountryRBQ1DirectoryProvenance {
	readonly zeroODbLVerified: boolean
	readonly includedSourceLineages: readonly string[]
	readonly excludedSources: readonly string[]
	readonly nonZeroODbLSourceLineages: readonly string[]
	readonly rejectedODbLRowCount: number
	readonly candidateDBManifestSource?: string | null
	readonly candidateDBManifestLicense?: string | null
}

/**
 * Directory manifest describing per-country `RBQ1` files and dense-ordinal `RBM1` sidecars.
 *
 * @public
 */
export interface CountryRBQ1DirectoryManifest {
	readonly schemaVersion: 1 | 2
	readonly identityMode?: "legacy-uint32" | "dense-ordinal-v1"
	readonly createdAt: string
	readonly encoderVersion: string
	readonly encoderSHA256: string
	readonly normalizerVersion: string
	readonly bitDepth: RaBitQBitDepth
	readonly dim: number
	readonly maxRecordsPerCountry: number
	readonly totalCountries: number
	readonly totalRecords: number
	readonly maxBlobBytes: number
	readonly totalBlobBytes?: number
	readonly maxSidecarBytes?: number
	readonly totalSidecarBytes?: number
	readonly zeroODbLVerified?: boolean
	readonly provenance?: CountryRBQ1DirectoryProvenance
	readonly quantization?: ByCountryQuantizationSummary | null
	readonly entries: Readonly<Record<string, CountryRBQ1IndexEntry>>
}

/**
 * Resident cache and sidecar-byte diagnostics reported by {@link ScopedRBQ1IndexMap.diagnostics}.
 *
 * @public
 */
export interface ScopedRBQ1CacheDiagnostics {
	readonly loadedCountryCount: number
	readonly maxLoadedCountries: number
	readonly loadedCountries: readonly string[]
	readonly loadedBlobBytes: number
	readonly loadedSidecarBytes: number
	readonly totalLoadedBytes: number
	readonly evictionCount: number
	readonly cacheHits: number
	readonly cacheMisses: number
	readonly manifestTotalCountries: number
	readonly manifestTotalRecords: number
	readonly manifestTotalBlobBytes: number
	readonly manifestTotalSidecarBytes: number
}

/**
 * Loader options for {@link ScopedRBQ1IndexMap}.
 *
 * Node callers pass local file readers.
 * Workers and browsers fetch `<cc>.rbq1` and `<cc>.meta.rbm1` files from R2 or Cache.
 *
 * @public
 */
export interface ScopedRBQ1IndexMapOptions {
	readonly manifest: CountryRBQ1DirectoryManifest
	readonly embedSpan: (text: string) => Promise<Float32Array>
	readonly loadCountryBlob: (country: string, entry: CountryRBQ1IndexEntry) => Promise<Uint8Array | null>
	readonly loadCountrySidecar?: (country: string, entry: CountryRBQ1IndexEntry) => Promise<Uint8Array | null>
	readonly resolveHit?: (
		country: string,
		hit: RaBitQSearchHit,
		metadata?: RaBitQMetadataRecord | null
	) => LearnedSpanRetrievalCandidate | null
	readonly maxBlobBytes?: number
	readonly maxSidecarBytes?: number
	readonly maxLoadedCountries?: number
}

interface LoadedCountryIndex {
	readonly bytes: Uint8Array
	readonly sidecarByteLength: number
	readonly expectedBinding: RaBitQExpectedBinding
	readonly rotation: RaBitQRotation
	readonly resolveHit: (hit: RaBitQSearchHit) => LearnedSpanRetrievalCandidate | null
	readonly fromCache?: boolean
}

function metadataRecordToRetrievalCandidate(
	country: string,
	hit: RaBitQSearchHit,
	record: RaBitQMetadataRecord
): LearnedSpanRetrievalCandidate {
	return {
		recordID: hit.recordID,
		id: record.fullID,
		name: record.name,
		countryCode: record.country ?? country,
		parentID: record.parentID,
		placetype: record.placetype,
		lat: record.lat,
		lon: record.lon,
		population: record.population,
		source: record.sourceLineage,
		embedCosine: hit.score,
	}
}

/**
 * Country-scoped `RBQ1` index map implementing {@link LearnedSpanRetriever}.
 *
 * Resolves a query scoped to country `CC` against that country's `< 2 MiB` `RBQ1` file
 * and versioned dense-ordinal `RBM1` metadata sidecar, bounding resident entries via LRU eviction.
 * Returns `null` when no file covers the country so routing stays deterministic.
 *
 * @public
 */
export class ScopedRBQ1IndexMap implements LearnedSpanRetriever {
	readonly #manifest: CountryRBQ1DirectoryManifest
	readonly #embedSpan: (text: string) => Promise<Float32Array>
	readonly #loadCountryBlob: (country: string, entry: CountryRBQ1IndexEntry) => Promise<Uint8Array | null>
	readonly #loadCountrySidecar: ((country: string, entry: CountryRBQ1IndexEntry) => Promise<Uint8Array | null>) | null
	readonly #resolveHit:
		| ((
				country: string,
				hit: RaBitQSearchHit,
				metadata?: RaBitQMetadataRecord | null
		  ) => LearnedSpanRetrievalCandidate | null)
		| null
	readonly #maxBlobBytes: number
	readonly #maxSidecarBytes: number
	readonly #maxLoadedCountries: number
	readonly #loaded = new Map<string, LoadedCountryIndex>()
	readonly #absent = new Set<string>()
	#evictionCount = 0
	#cacheHits = 0
	#cacheMisses = 0

	constructor(options: ScopedRBQ1IndexMapOptions) {
		this.#manifest = options.manifest
		this.#embedSpan = options.embedSpan
		this.#loadCountryBlob = options.loadCountryBlob
		this.#loadCountrySidecar = options.loadCountrySidecar ?? null
		this.#resolveHit = options.resolveHit ?? null
		this.#maxBlobBytes = options.maxBlobBytes ?? DEFAULT_MAX_COUNTRY_RBQ1_BYTES
		this.#maxSidecarBytes = options.maxSidecarBytes ?? DEFAULT_MAX_COUNTRY_SIDECAR_BYTES
		this.#maxLoadedCountries = Math.max(1, Math.trunc(options.maxLoadedCountries ?? DEFAULT_MAX_LOADED_COUNTRIES))

		if (this.#manifest.schemaVersion < 2 && this.#resolveHit == null && this.#loadCountrySidecar == null) {
			throw new Error("ScopedRBQ1IndexMap requires resolveHit or loadCountrySidecar")
		}
	}

	/**
	 * Lists the ISO 3166-1 alpha-2 country codes present in this per-country manifest.
	 */
	countries(): string[] {
		return Object.keys(this.#manifest.entries).toSorted()
	}

	/**
	 * Returns the manifest entry for `country`, or `null` when absent.
	 */
	countryEntry(country: string): CountryRBQ1IndexEntry | null {
		const cc = country.trim().toUpperCase()

		return this.#manifest.entries[cc] ?? null
	}

	/**
	 * Returns a stable cache-version key bound to the manifest, blob hash, and sidecar hash.
	 */
	scopeIndexVersion(scopeKey: string): string {
		const country = extractCountryFromScopeKey(scopeKey)

		if (!country) return "unscoped"

		const entry = this.#manifest.entries[country]

		if (!entry) return `absent:${country}`

		return `${this.#manifest.schemaVersion}:${entry.encoderVersion}:${entry.bitDepth}:${entry.blobSHA256}:${entry.sidecarSHA256 ?? ""}:${entry.sourceSnapshotHash}`
	}

	/**
	 * Returns current LRU cache residency, eviction counts, and blob/sidecar byte diagnostics.
	 */
	diagnostics(): ScopedRBQ1CacheDiagnostics {
		let loadedBlobBytes = 0
		let loadedSidecarBytes = 0

		for (const item of this.#loaded.values()) {
			loadedBlobBytes += item.bytes.byteLength
			loadedSidecarBytes += item.sidecarByteLength
		}

		let manifestTotalBlobBytes = 0
		let manifestTotalSidecarBytes = 0

		for (const entry of Object.values(this.#manifest.entries)) {
			manifestTotalBlobBytes += entry.blobByteLength
			manifestTotalSidecarBytes += entry.sidecarByteLength ?? 0
		}

		return {
			loadedCountryCount: this.#loaded.size,
			maxLoadedCountries: this.#maxLoadedCountries,
			loadedCountries: [...this.#loaded.keys()],
			loadedBlobBytes,
			loadedSidecarBytes,
			totalLoadedBytes: loadedBlobBytes + loadedSidecarBytes,
			evictionCount: this.#evictionCount,
			cacheHits: this.#cacheHits,
			cacheMisses: this.#cacheMisses,
			manifestTotalCountries: this.#manifest.totalCountries,
			manifestTotalRecords: this.#manifest.totalRecords,
			manifestTotalBlobBytes,
			manifestTotalSidecarBytes,
		}
	}

	/**
	 * Encodes `text` with the backing `span-embed.mwn1` handle.
	 */
	embedSpan(text: string): Promise<Float32Array> {
		return this.#embedSpan(text)
	}

	/**
	 * Loads the per-country `RBQ1` file and paired `RBM1` sidecar matching `scopeKey`.
	 *
	 * Returns `null` when no file covers the country.
	 */
	async loadScopeBlob(scopeKey: string): Promise<LoadedCountryIndex | null> {
		const country = extractCountryFromScopeKey(scopeKey)

		if (!country) return null

		const cached = this.#loaded.get(country)

		if (cached != null) {
			// Refresh LRU position on cache hit.
			this.#loaded.delete(country)
			this.#loaded.set(country, cached)
			this.#cacheHits += 1

			return { ...cached, fromCache: true }
		}

		if (this.#absent.has(country)) {
			return null
		}

		const entry = this.#manifest.entries[country]

		if (!entry || entry.blobByteLength > this.#maxBlobBytes) {
			this.#absent.add(country)

			return null
		}

		const bytes = await this.#loadCountryBlob(country, entry)

		if (!bytes || bytes.byteLength > this.#maxBlobBytes) {
			this.#absent.add(country)

			return null
		}

		if (this.#manifest.schemaVersion >= 2) {
			if (bytes.byteLength !== entry.blobByteLength) {
				throw new RaBitQSidecarError(
					`RBQ1 blob byte length mismatch for ${country}: expected ${entry.blobByteLength}, got ${bytes.byteLength}`
				)
			}

			const blobBuf: Uint8Array<ArrayBuffer> =
				bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
					? (bytes as Uint8Array<ArrayBuffer>)
					: new Uint8Array(bytes)

			const actualBlobSHA = hexOf(await sha256Bytes(blobBuf))

			if (actualBlobSHA !== entry.blobSHA256) {
				throw new RaBitQSidecarError(
					`RBQ1 blob SHA-256 mismatch for ${country}: expected ${entry.blobSHA256}, got ${actualBlobSHA}`
				)
			}
		}

		let sidecarByteLength = 0
		let resolveHitFn: (hit: RaBitQSearchHit) => LearnedSpanRetrievalCandidate | null
		const requiresSidecar = this.#manifest.schemaVersion >= 2 || entry.sidecarFile != null

		if (requiresSidecar) {
			if (!entry.sidecarFile || !entry.sidecarSHA256 || entry.sidecarByteLength == null) {
				throw new RaBitQSidecarError(
					`Manifest entry for ${country} is missing required sidecarFile, sidecarSHA256, or sidecarByteLength`
				)
			}

			if (entry.sidecarByteLength > this.#maxSidecarBytes) {
				throw new RaBitQSidecarError(
					`Sidecar for ${country} (${entry.sidecarByteLength} bytes) exceeds limit ${this.#maxSidecarBytes}`
				)
			}

			if (!this.#loadCountrySidecar) {
				throw new RaBitQSidecarError(`No sidecar loader configured for ${country} (${entry.sidecarFile})`)
			}

			const sidecarBytes = await this.#loadCountrySidecar(country, entry)

			if (!sidecarBytes) {
				throw new RaBitQSidecarError(`Missing metadata sidecar "${entry.sidecarFile}" for country ${country}`)
			}

			if (sidecarBytes.byteLength !== entry.sidecarByteLength) {
				throw new RaBitQSidecarError(
					`Metadata sidecar byte length mismatch for ${country}: expected ${entry.sidecarByteLength}, got ${sidecarBytes.byteLength}`
				)
			}

			const sidecar = await openRaBitQMetadataSidecar(sidecarBytes, {
				recordCount: entry.recordCount,
				sourceSnapshotHash: entry.sourceSnapshotHash,
				expectedSHA256: entry.sidecarSHA256,
			})

			sidecarByteLength = sidecarBytes.byteLength

			resolveHitFn = (hit) => {
				const record = sidecar.getByOrdinal(hit.recordID)

				if (this.#resolveHit != null) {
					return this.#resolveHit(country, hit, record)
				}

				if (!record) return null

				return metadataRecordToRetrievalCandidate(country, hit, record)
			}
		} else {
			const customResolve = this.#resolveHit!

			resolveHitFn = (hit) => customResolve(country, hit, null)
		}

		const rotation = await createRaBitQRotation(entry.dim, entry.rotationSeed)

		const expectedBinding: RaBitQExpectedBinding = {
			encoderVersion: entry.encoderVersion,
			normalizerVersion: entry.normalizerVersion,
			rotationSeedHash: entry.rotationSeedHash,
			bitDepth: entry.bitDepth,
			sourceSnapshotHash: entry.sourceSnapshotHash,
			dim: entry.dim,
		}

		const loaded: LoadedCountryIndex = {
			bytes,
			sidecarByteLength,
			expectedBinding,
			rotation,
			resolveHit: resolveHitFn,
		}

		if (this.#loaded.size >= this.#maxLoadedCountries) {
			const oldestKey = this.#loaded.keys().next().value

			if (oldestKey != null) {
				this.#loaded.delete(oldestKey)
				this.#evictionCount += 1
			}
		}

		this.#loaded.set(country, loaded)
		this.#cacheMisses += 1

		return { ...loaded, fromCache: false }
	}
}
