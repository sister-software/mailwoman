// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Single-country offline WASM bundle manifest builder and Cache API precacher.
 *
 * Builds a deterministic manifest for one ISO 3166-1 alpha-2 country containing the neural
 * model, WASM inference kernel, slim decoder FST, country postcode and pair-index binaries,
 * and optional country street or address SQLite databases.
 * Precaches and SHA-256 verifies every asset into a Cache API store so parsing
 * and standalone DIGIPIN and Plus Code decoding run with zero network connectivity.
 */

import { DEFAULT_LOCALE } from "#classify"
import { ArtifactIntegrityError } from "#integrity"
import {
	fstFilesOf,
	postcodeAnchorFilesOf,
	postcodeCentroidFilesOf,
	postcodeCompactAnchorsOf,
	postcodePrefixFilesOf,
	type ReleaseInfo,
} from "#manifest"
import { assetURL, PAIR_INDEX_VERSION, pairIndexBaseURL, pairIndexURLs } from "#resources"

/**
 * Asset role inside a single-country offline WASM bundle manifest.
 *
 * @public
 */
export const OfflinePackAssetRole = {
	Model: "model",
	ModelCard: "model_card",
	WASMKernel: "wasm_kernel",
	CharVocab: "char_vocab",
	EmbeddingsHot: "embeddings_hot",
	EmbeddingsRows: "embeddings_rows",
	GazetteerLexicon: "gazetteer_lexicon",
	CountryLexicon: "country_lexicon",
	StreetTypeLexicon: "street_type_lexicon",
	LocalitySurfaceLexicon: "locality_surface_lexicon",
	CRFTransitions: "crf_transitions",
	SemiCRFTransitions: "semi_crf_transitions",
	FST: "fst",
	StreetMorphologyFST: "street_morphology_fst",
	PostcodeAnchor: "postcode_anchor",
	PostcodePrefix: "postcode_prefix",
	PostcodeCentroid: "postcode_centroid",
	PairIndex: "pair_index",
	StreetIndex: "street_index",
	AddressIndex: "address_index",
	AdminGazetteer: "admin_gazetteer",
} as const

/**
 * One of the {@link OfflinePackAssetRole} values.
 *
 * @public
 */
export type OfflinePackAssetRole = (typeof OfflinePackAssetRole)[keyof typeof OfflinePackAssetRole]

/**
 * Capabilities guaranteed once an {@link OfflineCountryPackManifest} is precached.
 *
 * @public
 */
export const OfflinePackCapability = {
	Parse: "parse",
	DIGIPIN: "digipin",
	PlusCode: "plus-code",
	PostcodeAnchor: "postcode-anchor",
	PairIndex: "pair-index",
	StreetIndex: "street-index",
	AddressIndex: "address-index",
	AdminGazetteer: "admin-gazetteer",
} as const

/**
 * One of the {@link OfflinePackCapability} values.
 *
 * @public
 */
export type OfflinePackCapability = (typeof OfflinePackCapability)[keyof typeof OfflinePackCapability]

/**
 * One downloadable asset inside an {@link OfflineCountryPackManifest}.
 *
 * @public
 */
export interface OfflinePackAsset {
	role: OfflinePackAssetRole
	filename: string
	url: string
	/**
	 * Expected byte length, or `null` when the release manifest or caller recorded none.
	 */
	bytes: number | null
	/**
	 * Expected lowercase hex SHA-256 digest, or `null` when unrecorded.
	 */
	sha256: string | null
}

/**
 * Caller-supplied external asset descriptor for optional country SQLite indexes or custom WASM URLs.
 *
 * @public
 */
export interface OfflinePackExtraAsset {
	url: string
	filename?: string
	bytes?: number | null
	sha256?: string | null
}

/**
 * Subset of `model-card.json` fields consulted by {@link buildOfflineCountryPackManifest}
 * to include every required lexicon and transition table in the offline pack.
 *
 * @public
 */
export interface OfflinePackModelCard {
	requires?: {
		gazetteer?: { required?: boolean; lexicon?: string }
		country?: { required?: boolean; lexicon?: string }
		street_type?: { required?: boolean; lexicon?: string }
		locality_surface?: { required?: boolean; lexicon?: string }
	}
	files?: {
		crf_transitions?: string
		semi_crf_transitions?: string
		gazetteer_lexicon?: string
		country_lexicon?: string
		street_type_lexicon?: string
		locality_surface_lexicon?: string
	}
	decoder?: {
		mode?: string
	}
	architecture?: {
		crf_at_inference?: boolean
	}
}

/**
 * Options for {@link buildOfflineCountryPackManifest}.
 *
 * @public
 */
export interface BuildOfflineCountryPackOptions {
	/**
	 * Release metadata from `releases.json`.
	 */
	release: ReleaseInfo
	/**
	 * Target ISO 3166-1 alpha-2 country code (for example `"IN"`, `"GB"`, `"UY"`, or `"NO"`).
	 */
	country: string
	/**
	 * Release locale directory segment (defaults to `"en-us"`).
	 */
	locale?: string
	/**
	 * Parsed `model-card.json` for this release.
	 *
	 * When provided, required lexicons (`gazetteer`, `country`, `street_type`, `locality_surface`)
	 * and CRF transition tables are derived directly from `requires`, `files`, and `decoder`.
	 */
	modelCard?: OfflinePackModelCard
	/**
	 * Prefer binary `GLX1` `.bin` lexicon siblings over `.json` when listed in `release.artifacts`.
	 *
	 * @defaultValue `true`
	 */
	preferBinaryLexicons?: boolean
	/**
	 * Override URL or integrity metadata for `neural-infer-simd.wasm`.
	 */
	wasmKernel?: OfflinePackExtraAsset | string
	/**
	 * Pair-index generation directory version (defaults to {@link PAIR_INDEX_VERSION}).
	 */
	pairIndexVersion?: string
	/**
	 * Lowercase or uppercase alpha-2 countries present in the pair-index generation.
	 *
	 * When provided, `pair-index-<cc>.bin` is included only if `country` appears in this list.
	 */
	pairIndexCountries?: readonly string[]
	/**
	 * Optional integrity metadata for the target country's `pair-index-<cc>.bin`.
	 */
	pairIndexIntegrity?: { bytes?: number | null; sha256?: string | null }
	/**
	 * Prefer the slim FST (`fst-*-slim.bin`) over the full FST when both exist.
	 *
	 * @defaultValue `true`
	 */
	preferSlimFST?: boolean
	/**
	 * Prefer compact postcode siblings declared in `release.postcodeAnchorsCompact`.
	 *
	 * @defaultValue `true`
	 */
	preferCompactPostcodes?: boolean
	/**
	 * Prefer the packed `model.mwn1` binary and `neural-infer-simd.wasm` over `model.onnx`.
	 *
	 * @defaultValue `true`
	 */
	preferPackedModel?: boolean
	/**
	 * Include `fst-street-morphology.bin` even when absent from `release.artifacts`.
	 */
	includeStreetMorphologyFST?: boolean
	/**
	 * Optional country street SQLite databases to precache for offline street lookup.
	 */
	streetIndex?: readonly OfflinePackExtraAsset[]
	/**
	 * Optional country address-point SQLite databases to precache for offline rooftop lookup.
	 */
	addressIndex?: readonly OfflinePackExtraAsset[]
	/**
	 * Optional slim admin gazetteer SQLite database to precache.
	 */
	adminGazetteer?: OfflinePackExtraAsset
	/**
	 * Override the Cache API bucket name (defaults to `mailwoman-offline-pack-<cc>-<version>`).
	 */
	cacheName?: string
}

/**
 * Deterministic manifest describing every asset required for offline single-country WASM execution.
 *
 * @public
 */
export interface OfflineCountryPackManifest {
	schemaVersion: 1
	country: string
	locale: string
	releaseVersion: string
	cacheName: string
	assets: readonly OfflinePackAsset[]
	/**
	 * Exact total bytes across all assets, or `null` when one or more assets have unknown byte length.
	 */
	totalBytes: number | null
	/**
	 * Sum of byte lengths across assets whose `bytes` value is recorded.
	 */
	knownBytes: number
	capabilities: readonly OfflinePackCapability[]
	precacheURLs: readonly string[]
}

/**
 * Input accepted by `fetch` and browser Cache API methods without requiring DOM lib globals.
 *
 * @public
 */
export type OfflineFetchInput = Parameters<typeof fetch>[0]

/**
 * Minimal Cache API store interface accepted by {@link precacheOfflineCountryPack}.
 *
 * Compatible with the browser `Cache` interface and lightweight in-memory test doubles.
 *
 * @public
 */
export interface OfflineCacheLike {
	match(request: OfflineFetchInput): Promise<Response | undefined>
	put(request: OfflineFetchInput, response: Response): Promise<void>
}

/**
 * Minimal CacheStorage interface accepted by {@link precacheOfflineCountryPack}.
 *
 * Compatible with browser `globalThis.caches` and in-memory test doubles.
 *
 * @public
 */
export interface OfflineCacheStorageLike {
	open(cacheName: string): Promise<OfflineCacheLike>
}

/**
 * Verification receipt for one precached asset.
 *
 * @public
 */
export interface PrecacheAssetReceipt {
	role: OfflinePackAssetRole
	filename: string
	url: string
	bytes: number
	sha256: string | null
	verified: boolean
	status: "fetched" | "cached"
}

/**
 * Aggregate receipt returned by {@link precacheOfflineCountryPack}.
 *
 * @public
 */
export interface PrecacheReceipt {
	schemaVersion: 1
	country: string
	releaseVersion: string
	cacheName: string
	assetCount: number
	totalBytes: number
	verifiedCount: number
	assets: readonly PrecacheAssetReceipt[]
}

/**
 * Options for {@link precacheOfflineCountryPack}.
 *
 * @public
 */
export interface PrecacheOfflineCountryPackOptions {
	/**
	 * Reuse an existing cache entry when present instead of refetching it.
	 *
	 * Cached entries are verified against expected byte length and SHA-256 digest.
	 *
	 * @defaultValue `false`
	 */
	skipCached?: boolean
}

/**
 * Thrown when an offline fetch wrapper encounters a cache miss while network access is disabled.
 *
 * @public
 */
export class NetworkOfflineError extends Error {
	readonly url: string

	constructor(url: string) {
		super(`Offline cache miss with network access disabled: ${url}`)
		this.name = "NetworkOfflineError"
		this.url = url
	}
}

const ISO2_COUNTRY_RE = /^[A-Za-z]{2}$/u
const DEFAULT_WASM_KERNEL_URL = "/assets/neural-infer-simd.wasm"

function filenameFromURL(url: string): string {
	const withoutQuery = url.split(/[?#]/u)[0] ?? url
	const lastSlash = withoutQuery.lastIndexOf("/")
	const segment = lastSlash !== -1 ? withoutQuery.slice(lastSlash + 1) : withoutQuery

	return segment || url
}

function defaultFSTFilenameTag(locale: string): string {
	const parts = locale.trim().split("-")

	if (parts.length === 2 && parts[0] && parts[1] && parts[1].length === 2) {
		return `${parts[0].toLowerCase()}-${parts[1].toUpperCase()}`
	}

	return locale.trim().toLowerCase()
}

function toHex(digest: ArrayBuffer): string {
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

async function computeSHA256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
	const subtle = globalThis.crypto?.subtle

	if (!subtle) return null

	return toHex(await subtle.digest("SHA-256", bytes))
}

function requestURLOf(input: OfflineFetchInput): string {
	return typeof input === "string" ? input : input instanceof URL ? input.href : input.url
}

function resolveOfflineLexiconFilename(
	jsonOrBinFilename: string,
	artifacts: ReleaseInfo["artifacts"],
	preferBinaryLexicons: boolean
): string {
	if (preferBinaryLexicons && jsonOrBinFilename.endsWith(".json")) {
		const binaryCandidate = `${jsonOrBinFilename.slice(0, -".json".length)}.bin`

		if (artifacts?.[binaryCandidate] != null) {
			return binaryCandidate
		}
	}

	return jsonOrBinFilename
}

function findArtifactByPrefix(
	artifacts: ReleaseInfo["artifacts"],
	prefix: string,
	preferBinaryLexicons: boolean
): string | null {
	if (!artifacts) return null

	const matching = Object.keys(artifacts)
		.filter((name) => name.startsWith(prefix) && (name.endsWith(".bin") || name.endsWith(".json")))
		.toSorted()

	if (!matching.length) return null

	if (preferBinaryLexicons) {
		const bin = matching.find((name) => name.endsWith(".bin"))

		if (bin) return bin
	}

	return matching.find((name) => name.endsWith(".json")) ?? matching[0] ?? null
}

function pushOfflineLexiconsAndTransitions(
	card: OfflinePackModelCard | undefined,
	artifacts: ReleaseInfo["artifacts"],
	preferBinaryLexicons: boolean,
	pushReleaseFile: (role: OfflinePackAssetRole, filename: string) => void
): void {
	if (card) {
		const req = card.requires
		const files = card.files

		if (req?.gazetteer?.required !== false) {
			const gazFile = req?.gazetteer?.lexicon ?? files?.gazetteer_lexicon ?? "anchor-lexicon-v1.json"

			pushReleaseFile(
				OfflinePackAssetRole.GazetteerLexicon,
				resolveOfflineLexiconFilename(gazFile, artifacts, preferBinaryLexicons)
			)
		}

		if (req?.country?.required === true || req?.country?.lexicon != null || files?.country_lexicon != null) {
			const countryFile = req?.country?.lexicon ?? files?.country_lexicon ?? "country-surface-lexicon-v1.json"

			pushReleaseFile(
				OfflinePackAssetRole.CountryLexicon,
				resolveOfflineLexiconFilename(countryFile, artifacts, preferBinaryLexicons)
			)
		}

		if (
			req?.street_type?.required === true ||
			req?.street_type?.lexicon != null ||
			files?.street_type_lexicon != null
		) {
			const streetFile = req?.street_type?.lexicon ?? files?.street_type_lexicon ?? "street-type-lexicon-v4.json"

			pushReleaseFile(
				OfflinePackAssetRole.StreetTypeLexicon,
				resolveOfflineLexiconFilename(streetFile, artifacts, preferBinaryLexicons)
			)
		}

		if (
			req?.locality_surface?.required === true ||
			req?.locality_surface?.lexicon != null ||
			files?.locality_surface_lexicon != null
		) {
			const localityFile =
				req?.locality_surface?.lexicon ?? files?.locality_surface_lexicon ?? "locality-surface-lexicon-v7.json"

			pushReleaseFile(
				OfflinePackAssetRole.LocalitySurfaceLexicon,
				resolveOfflineLexiconFilename(localityFile, artifacts, preferBinaryLexicons)
			)
		}

		if (
			files?.crf_transitions != null ||
			card.architecture?.crf_at_inference === true ||
			card.decoder?.mode === "viterbi" ||
			artifacts?.["crf-transitions.json"] != null
		) {
			pushReleaseFile(OfflinePackAssetRole.CRFTransitions, files?.crf_transitions ?? "crf-transitions.json")
		}

		if (
			files?.semi_crf_transitions != null ||
			card.decoder?.mode === "semi-crf" ||
			artifacts?.["semi-crf-transitions.json"] != null
		) {
			pushReleaseFile(
				OfflinePackAssetRole.SemiCRFTransitions,
				files?.semi_crf_transitions ?? "semi-crf-transitions.json"
			)
		}

		return
	}

	pushReleaseFile(
		OfflinePackAssetRole.GazetteerLexicon,
		resolveOfflineLexiconFilename("anchor-lexicon-v1.json", artifacts, preferBinaryLexicons)
	)

	const countryArtifact = findArtifactByPrefix(artifacts, "country-surface-lexicon-", preferBinaryLexicons)

	if (countryArtifact) {
		pushReleaseFile(OfflinePackAssetRole.CountryLexicon, countryArtifact)
	}

	const streetArtifact = findArtifactByPrefix(artifacts, "street-type-lexicon-", preferBinaryLexicons)

	if (streetArtifact) {
		pushReleaseFile(OfflinePackAssetRole.StreetTypeLexicon, streetArtifact)
	}

	const localityArtifact = findArtifactByPrefix(artifacts, "locality-surface-lexicon-", preferBinaryLexicons)

	if (localityArtifact) {
		pushReleaseFile(OfflinePackAssetRole.LocalitySurfaceLexicon, localityArtifact)
	}

	if (artifacts?.["crf-transitions.json"] != null) {
		pushReleaseFile(OfflinePackAssetRole.CRFTransitions, "crf-transitions.json")
	}

	if (artifacts?.["semi-crf-transitions.json"] != null) {
		pushReleaseFile(OfflinePackAssetRole.SemiCRFTransitions, "semi-crf-transitions.json")
	}
}

/**
 * Builds a deterministic single-country offline WASM bundle manifest from a release entry.
 *
 * Selects only the target country's postcode anchors, prefixes, centroids, and pair index alongside
 * the shared model, WASM inference kernel, slim FST, and optional country SQLite databases.
 *
 * @throws {RangeError} When `options.country` isn't a two-letter ISO 3166-1 alpha-2 code.
 * @public
 */
export function buildOfflineCountryPackManifest(options: BuildOfflineCountryPackOptions): OfflineCountryPackManifest {
	const rawCountry = options.country.trim()

	if (!ISO2_COUNTRY_RE.test(rawCountry)) {
		throw new RangeError(`Expected a two-letter ISO 3166-1 alpha-2 country code, received "${options.country}"`)
	}

	const country = rawCountry.toUpperCase()
	const cc = rawCountry.toLowerCase()
	const locale = options.locale?.trim() || DEFAULT_LOCALE
	const { release } = options
	const version = release.version
	const artifacts = release.artifacts
	const preferSlimFST = options.preferSlimFST ?? true
	const preferCompactPostcodes = options.preferCompactPostcodes ?? true
	const preferPackedModel = options.preferPackedModel ?? true
	const preferBinaryLexicons = options.preferBinaryLexicons ?? true

	const assets: OfflinePackAsset[] = []
	const seenURLs = new Set<string>()

	const pushAsset = (asset: OfflinePackAsset): void => {
		if (seenURLs.has(asset.url)) return

		seenURLs.add(asset.url)
		assets.push(asset)
	}

	const pushReleaseFile = (role: OfflinePackAssetRole, filename: string): void => {
		const record = artifacts?.[filename]

		pushAsset({
			role,
			filename,
			url: assetURL(locale, version, filename),
			bytes: record?.bytes ?? null,
			sha256: record?.sha256 ?? null,
		})
	}

	const pushExtraAsset = (role: OfflinePackAssetRole, entry: OfflinePackExtraAsset): void => {
		pushAsset({
			role,
			filename: entry.filename ?? filenameFromURL(entry.url),
			url: entry.url,
			bytes: entry.bytes ?? null,
			sha256: entry.sha256 ?? null,
		})
	}

	// 1. Neural model, encoder artifacts, and WASM SIMD kernel.
	if (release.encoder === "char") {
		pushReleaseFile(OfflinePackAssetRole.Model, "model.onnx")
		pushReleaseFile(OfflinePackAssetRole.CharVocab, "char-vocab.json")
	} else if (release.splitEmbeddings) {
		pushReleaseFile(OfflinePackAssetRole.Model, "encoder.onnx")
		pushReleaseFile(OfflinePackAssetRole.EmbeddingsHot, "embeddings-hot.bin")
		pushReleaseFile(OfflinePackAssetRole.EmbeddingsRows, "embeddings.rows")
	} else if (preferPackedModel) {
		pushReleaseFile(OfflinePackAssetRole.Model, "model.mwn1")

		const wasmSpec =
			typeof options.wasmKernel === "string"
				? { url: options.wasmKernel }
				: (options.wasmKernel ?? { url: DEFAULT_WASM_KERNEL_URL })

		pushExtraAsset(OfflinePackAssetRole.WASMKernel, {
			...wasmSpec,
			filename: wasmSpec.filename ?? "neural-infer-simd.wasm",
		})
	} else {
		pushReleaseFile(OfflinePackAssetRole.Model, "model.onnx")
	}

	pushReleaseFile(OfflinePackAssetRole.ModelCard, "model-card.json")

	if (release.encoder !== "char") {
		pushOfflineLexiconsAndTransitions(options.modelCard, artifacts, preferBinaryLexicons, pushReleaseFile)
	}

	// 2. Decoder FST (slim preferred) and optional street-morphology FST.
	if (release.hasFST) {
		const fstFiles = fstFilesOf(release)
		const fallbackTag = defaultFSTFilenameTag(locale)

		const chosenFST = preferSlimFST
			? (fstFiles.slim ?? fstFiles.full ?? `fst-${fallbackTag}-slim.bin`)
			: (fstFiles.full ?? fstFiles.slim ?? `fst-${fallbackTag}.bin`)

		pushReleaseFile(OfflinePackAssetRole.FST, chosenFST)
	}

	if (options.includeStreetMorphologyFST || artifacts?.["fst-street-morphology.bin"]) {
		pushReleaseFile(OfflinePackAssetRole.StreetMorphologyFST, "fst-street-morphology.bin")
	}

	// 3. Country-scoped postcode anchor, prefix, and centroid binaries.
	const anchorFilename = `postcode-${cc}.bin`
	const anchorFiles = postcodeAnchorFilesOf(release)
	const compactMap = postcodeCompactAnchorsOf(release)

	if (anchorFiles.includes(anchorFilename)) {
		const selectedAnchor = preferCompactPostcodes ? (compactMap[anchorFilename] ?? anchorFilename) : anchorFilename

		pushReleaseFile(OfflinePackAssetRole.PostcodeAnchor, selectedAnchor)
	}

	const prefixFilename = `postcode-prefix-${cc}.bin`

	if (postcodePrefixFilesOf(release).includes(prefixFilename)) {
		pushReleaseFile(OfflinePackAssetRole.PostcodePrefix, prefixFilename)
	}

	if (postcodeCentroidFilesOf(release).includes(anchorFilename)) {
		pushReleaseFile(OfflinePackAssetRole.PostcodeCentroid, anchorFilename)
	}

	// 4. Country-scoped pair index.
	const pairIndexCountries = (options.pairIndexCountries ?? []).map((code) => code.trim().toLowerCase())

	if (pairIndexCountries.includes(cc)) {
		const [pairURL] = pairIndexURLs(pairIndexBaseURL(options.pairIndexVersion ?? PAIR_INDEX_VERSION), [cc])

		if (pairURL) {
			pushAsset({
				role: OfflinePackAssetRole.PairIndex,
				filename: `pair-index-${cc}.bin`,
				url: pairURL,
				bytes: options.pairIndexIntegrity?.bytes ?? null,
				sha256: options.pairIndexIntegrity?.sha256 ?? null,
			})
		}
	}

	// 5. Optional country SQLite layers (streets, address points, slim admin gazetteer).
	for (const entry of options.streetIndex ?? []) {
		pushExtraAsset(OfflinePackAssetRole.StreetIndex, entry)
	}

	for (const entry of options.addressIndex ?? []) {
		pushExtraAsset(OfflinePackAssetRole.AddressIndex, entry)
	}

	if (options.adminGazetteer) {
		pushExtraAsset(OfflinePackAssetRole.AdminGazetteer, options.adminGazetteer)
	}

	let knownBytes = 0
	let allBytesKnown = true

	for (const asset of assets) {
		if (typeof asset.bytes === "number") {
			knownBytes += asset.bytes
		} else {
			allBytesKnown = false
		}
	}

	const roles = new Set(assets.map((asset) => asset.role))

	const capabilities: OfflinePackCapability[] = [
		OfflinePackCapability.Parse,
		OfflinePackCapability.DIGIPIN,
		OfflinePackCapability.PlusCode,
	]

	if (roles.has(OfflinePackAssetRole.PostcodeAnchor) || roles.has(OfflinePackAssetRole.PostcodeCentroid)) {
		capabilities.push(OfflinePackCapability.PostcodeAnchor)
	}

	if (roles.has(OfflinePackAssetRole.PairIndex)) {
		capabilities.push(OfflinePackCapability.PairIndex)
	}

	if (roles.has(OfflinePackAssetRole.StreetIndex)) {
		capabilities.push(OfflinePackCapability.StreetIndex)
	}

	if (roles.has(OfflinePackAssetRole.AddressIndex)) {
		capabilities.push(OfflinePackCapability.AddressIndex)
	}

	if (roles.has(OfflinePackAssetRole.AdminGazetteer)) {
		capabilities.push(OfflinePackCapability.AdminGazetteer)
	}

	return {
		schemaVersion: 1,
		country,
		locale,
		releaseVersion: version,
		cacheName: options.cacheName ?? `mailwoman-offline-pack-${cc}-${version}`,
		assets,
		totalBytes: allBytesKnown ? knownBytes : null,
		knownBytes,
		capabilities,
		precacheURLs: assets.map((asset) => asset.url),
	}
}

async function verifyAssetBytes(
	asset: OfflinePackAsset,
	bytes: Uint8Array<ArrayBuffer>
): Promise<{ sha256: string | null; verified: boolean }> {
	if (asset.bytes != null && bytes.byteLength !== asset.bytes) {
		throw new ArtifactIntegrityError(
			asset.filename,
			asset.url,
			`received ${bytes.byteLength} bytes, expected ${asset.bytes}`
		)
	}

	const digest = await computeSHA256Hex(bytes)

	if (asset.sha256 != null) {
		if (digest == null) {
			throw new ArtifactIntegrityError(
				asset.filename,
				asset.url,
				"WebCrypto subtle.digest is unavailable to verify expected SHA-256"
			)
		}

		if (digest !== asset.sha256.toLowerCase()) {
			throw new ArtifactIntegrityError(asset.filename, asset.url, `sha256 ${digest}, expected ${asset.sha256}`)
		}
	}

	return {
		sha256: digest,
		verified: asset.sha256 != null || asset.bytes != null,
	}
}

/**
 * Fetches, verifies, and stores every asset of an {@link OfflineCountryPackManifest} into a Cache API store.
 *
 * Checks byte length and SHA-256 digest before writing each response to the cache.
 * A corrupted or truncated download never reaches offline storage.
 *
 * @throws {ArtifactIntegrityError} When a downloaded asset fails byte-length or SHA-256 verification.
 * @throws {Error} When any asset returns a non-OK HTTP response status.
 * @public
 */
export async function precacheOfflineCountryPack(
	manifest: OfflineCountryPackManifest,
	cacheStorage: OfflineCacheStorageLike,
	fetcher: typeof fetch,
	options: PrecacheOfflineCountryPackOptions = {}
): Promise<PrecacheReceipt> {
	const cache = await cacheStorage.open(manifest.cacheName)
	const receipts: PrecacheAssetReceipt[] = []
	let totalBytes = 0
	let verifiedCount = 0

	for (const asset of manifest.assets) {
		let bytes: Uint8Array<ArrayBuffer>
		let status: "fetched" | "cached" = "fetched"
		let contentType = "application/octet-stream"

		const existing = options.skipCached ? await cache.match(asset.url) : undefined

		if (existing) {
			bytes = new Uint8Array(await existing.arrayBuffer())
			status = "cached"
		} else {
			const response = await fetcher(asset.url)

			if (!response.ok) {
				throw new Error(`Offline pack fetch failed for ${asset.role} (${response.status}): ${asset.url}`)
			}

			contentType = response.headers.get("content-type") ?? contentType
			bytes = new Uint8Array(await response.arrayBuffer())
		}

		const { sha256, verified } = await verifyAssetBytes(asset, bytes)

		if (status === "fetched") {
			await cache.put(
				asset.url,
				new Response(bytes, {
					status: 200,
					headers: {
						"Content-Type": contentType,
						"Content-Length": String(bytes.byteLength),
					},
				})
			)
		}

		totalBytes += bytes.byteLength

		if (verified) {
			verifiedCount += 1
		}

		receipts.push({
			role: asset.role,
			filename: asset.filename,
			url: asset.url,
			bytes: bytes.byteLength,
			sha256,
			verified,
			status,
		})
	}

	return {
		schemaVersion: 1,
		country: manifest.country,
		releaseVersion: manifest.releaseVersion,
		cacheName: manifest.cacheName,
		assetCount: receipts.length,
		totalBytes,
		verifiedCount,
		assets: receipts,
	}
}

/**
 * Wraps a precached {@link OfflineCacheLike} store as a `fetch` function.
 *
 * Every precached asset answers from cache with zero network requests,
 * and a cache miss throws {@link NetworkOfflineError}.
 *
 * @public
 */
export function createOfflineCacheFetch(
	cacheStorage: OfflineCacheStorageLike,
	cacheName: string,
	onNetworkMiss?: (url: string) => never
): typeof fetch {
	return async (input) => {
		const url = requestURLOf(input)
		const cache = await cacheStorage.open(cacheName)
		const hit = await cache.match(url)

		if (hit) return hit.clone()

		if (onNetworkMiss) {
			return onNetworkMiss(url)
		}

		throw new NetworkOfflineError(url)
	}
}
