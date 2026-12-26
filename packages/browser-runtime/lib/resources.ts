// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Defines browser asset URLs, version pins, data credits and FST loaders.
 *
 *   The CDN caches assets as immutable, so every rebuild publishes to a new dated path.
 *   The version constants in this module select which path the runtime loads.
 */

import {
	osmPlanetArtifactKey,
	OSMPlanetArtifactKind,
	osmPlanetReleaseManifestKey,
} from "@mailwoman/core/layers/planet-release"
import type { FSTProvenance } from "@mailwoman/core/pipeline/client-result"

import { fetchWithRetry } from "#fetch"
import type { ReleaseEncoder } from "#manifest"
import type { FSTMatcherLike } from "#types"

/**
 * Default public asset origin supporting byte-range reads of the databases.
 */
const DEFAULT_activeAssetBaseURL = "https://public.mailwoman.post/mailwoman/"

let activeAssetBaseURL = DEFAULT_activeAssetBaseURL

/**
 * Returns the active public asset base URL (always ending with `/`).
 *
 * @public
 */
export function assetBaseURL(): string {
	return activeAssetBaseURL
}

/**
 * Overrides the public asset base URL for self-hosted Cloudflare replicas and custom mirrors.
 *
 * A `null` or empty value restores the default public asset origin.
 *
 * @public
 */
export function setAssetBaseURL(baseURL?: string | null): void {
	const trimmed = baseURL?.trim()

	if (!trimmed) {
		activeAssetBaseURL = DEFAULT_activeAssetBaseURL

		return
	}

	activeAssetBaseURL = trimmed.endsWith("/") ? trimmed : `${trimmed}/`
}

/**
 * Returns the URL of one file in a locale's release.
 */
export function assetURL(locale: string, version: string, filename: string): string {
	return `${activeAssetBaseURL}${locale}/${version}/${filename}`
}

/**
 * The publisher credit and license URL for a fetched dataset.
 */
export interface DataCredit {
	publisher: string
	/**
	 * URL of the license or attribution terms.
	 */
	termsURL: string
	/**
	 * A description of the artifacts that the credit covers.
	 */
	artifacts: string
}

/**
 * Publisher credits for the runtime's fetched data.
 * Basemap attribution is handled elsewhere.
 */
export const DATA_CREDITS: readonly DataCredit[] = [
	{
		publisher: "Who's On First",
		termsURL: "https://whosonfirst.org/docs/licenses/",
		artifacts: "the admin gazetteer",
	},
	{
		publisher: "GeoNames",
		termsURL: "https://creativecommons.org/licenses/by/4.0/",
		artifacts: "the admin gazetteer",
	},
	{
		publisher: "Overture Maps Foundation",
		termsURL: "https://docs.overturemaps.org/attribution/",
		artifacts: "the POI layer",
	},
	{
		publisher: "Wikidata",
		termsURL: "https://www.wikidata.org/wiki/Wikidata:Licensing",
		artifacts: "the landmark layer",
	},
	{
		publisher: "Contains OS data © Crown copyright and database right 2026",
		termsURL: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
		artifacts: "the street table",
	},
	{
		publisher: "OpenStreetMap contributors",
		termsURL: "https://www.openstreetmap.org/copyright",
		artifacts: "the place names the gazetteer Worker answers",
	},
	{
		publisher: "United States Department of Transportation",
		termsURL: "https://www.transportation.gov/gis/national-address-database/national-address-database-nad-disclaimer",
		artifacts: "the US address-point extracts, whose National Address Database rows are 68.2% of them",
	},
	{
		publisher: "United States Census Bureau",
		termsURL: "https://www.census.gov/programs-surveys/geography/about/terms-of-use.html",
		artifacts: "the US interpolation extracts",
	},
	{
		publisher: "OpenAddresses",
		termsURL: "https://openaddresses.io/",
		artifacts: "the US address-point extracts, 31.5% of them from 119 county and state bodies",
	},
	{
		publisher: "DINUM and IGN, for Base Adresse Nationale",
		termsURL: "https://www.etalab.gouv.fr/licence-ouverte-open-licence/",
		artifacts: "the French address-point extract",
	},
]

/**
 * Returns the URL of a locale's releases manifest.
 */
export function releasesManifestURL(locale: string): string {
	return `${activeAssetBaseURL}${locale}/releases.json`
}

/**
 * Returns the same-origin path of the staged range worker and sqlite-wasm runtime.
 */
export function sqliteRuntimeBaseURL(siteBaseURL: string): string {
	return `${siteBaseURL}mailwoman/sqlite`
}

/**
 * Single OpenStreetMap planet date (`YYYY-MM-DD`) that versions every OpenStreetMap-derived artifact.
 *
 * Flip this constant after `mailwoman release verify <date>` passes so every Worker
 * and browser consumer swaps to the new planet release together.
 *
 * Non-OSM permissive layers (`ADMIN_GAZETTEER_VERSION`, `WOF_POLYGONS_VERSION`, `POI_LAYER_VERSION`)
 * keep their own source versions, while per-country address, street, and interpolation
 * layers are discovered from their top-level `index.json` catalogs.
 */
export const OSM_RELEASE = "2026-10-26"

/**
 * Bucket-relative key of the OpenStreetMap places database for `planetDate`.
 */
export function osmPlacesDatabaseKey(planetDate: string = OSM_RELEASE): string {
	return osmPlanetArtifactKey(planetDate, OSMPlanetArtifactKind.Places)
}

/**
 * Bucket-relative key of an OpenStreetMap street table for `planetDate`.
 *
 * @public
 */
export function osmStreetTableKey(planetDate: string = OSM_RELEASE, country?: string): string {
	return osmPlanetArtifactKey(planetDate, OSMPlanetArtifactKind.Street, country ? { country } : undefined)
}

/**
 * Bucket-relative key of the OpenStreetMap POI database for `planetDate`.
 *
 * @public
 */
export function osmPOIDatabaseKey(planetDate: string = OSM_RELEASE): string {
	return osmPlanetArtifactKey(planetDate, OSMPlanetArtifactKind.POI)
}

/**
 * Bucket-relative key of a country's OpenStreetMap address-layer manifest in `OSM_PLACES_BUCKET`.
 *
 * @public
 */
export function osmAddressLayerManifestKey(country: string, planetDate: string = OSM_RELEASE): string {
	const cc = country.trim().toLowerCase()

	return osmPlanetArtifactKey(planetDate, OSMPlanetArtifactKind.Address, {
		country: cc,
		name: `${cc}/manifest.json`,
	})
}

/**
 * Bucket-relative key of a manifest-listed OpenStreetMap address-layer database in `OSM_PLACES_BUCKET`.
 *
 * @public
 */
export function osmAddressLayerObjectKey(relativePath: string, planetDate: string = OSM_RELEASE): string {
	const normalized = relativePath.replace(/^\/+/u, "")
	const country = normalized.split("/")[0] ?? ""

	return osmPlanetArtifactKey(planetDate, OSMPlanetArtifactKind.Address, {
		country,
		name: normalized,
	})
}

/**
 * URL of the planet-date `release.json` manifest for `planetDate`.
 *
 * @public
 */
export function osmReleaseManifestURL(planetDate: string = OSM_RELEASE): string {
	return `${activeAssetBaseURL}${osmPlanetReleaseManifestKey(planetDate)}`
}

/**
 * Returns the URL of the top-level permissive address-layer catalog (`addresses/index.json`).
 */
export function addressLayerIndexURL(): string {
	return `${activeAssetBaseURL}addresses/index.json`
}

/**
 * Returns the URL of a country's address-layer manifest (`addresses/<cc>/<version>/manifest.json`).
 */
export function addressLayerManifestURL(country: string, version: string): string {
	return `${activeAssetBaseURL}addresses/${country.trim().toLowerCase()}/${version}/manifest.json`
}

/**
 * Returns the full public asset URL for a manifest-listed address-layer file path
 * (such as `addresses/us-wi/2026-12-03/lookup.db`).
 */
export function addressLayerFileURL(relativePath: string): string {
	return `${activeAssetBaseURL}${relativePath.replace(/^\/+/u, "")}`
}

/**
 * Returns the URL of the top-level range-interpolation catalog (`interpolation/index.json`).
 */
export function interpolationIndexURL(): string {
	return `${activeAssetBaseURL}interpolation/index.json`
}

/**
 * Returns the full public asset URL for a manifest-listed interpolation file path.
 */
export function interpolationFileURL(relativePath: string): string {
	return `${activeAssetBaseURL}${relativePath.replace(/^\/+/u, "")}`
}

/**
 * Version of the admin gazetteer.
 *
 * Every model release shares it.
 * Update it after uploading a rebuilt gazetteer.
 */
export const ADMIN_GAZETTEER_VERSION = "2026-12-11a"

/**
 * Version of the Who's On First boundary file, built by `mailwoman gazetteer build polygons`.
 *
 * Every model release shares it.
 * The browser caches range chunks by URL and offset, so a rebuilt file is published under a new version.
 */
export const WOF_POLYGONS_VERSION = "2026-11-25a"

/**
 * Returns the URL of the boundary file.
 * The runtime reads it with byte ranges.
 */
export function wofPolygonsURL(): string {
	return `${activeAssetBaseURL}polygons/${WOF_POLYGONS_VERSION}/wof-polygons.db`
}

/**
 * Returns the URL of the global candidate gazetteer.
 * The runtime reads it with byte ranges.
 */
export function adminGazetteerURL(): string {
	return `${activeAssetBaseURL}gazetteer/${ADMIN_GAZETTEER_VERSION}/candidate.db`
}

/**
 * Version of the POI layer.
 *
 * Every model release shares it.
 * Update it after uploading a rebuilt layer.
 */
export const POI_LAYER_VERSION = "2026-07-20a"

/**
 * Returns the URL of the POI layer database.
 */
export function poiLayerURL(): string {
	return `${activeAssetBaseURL}poi/${POI_LAYER_VERSION}/poi.db`
}

/**
 * Version of the place autocomplete index, one sealed ancestrie per leading character of the folded name.
 *
 * Update it after publishing a generation built by `autocomplete-index.run.ts`.
 */
export const AUTOCOMPLETE_INDEX_VERSION = "2026-10-24c"

/**
 * The file extension of one autocomplete index file, a sealed ancestrie.
 */
export const AUTOCOMPLETE_INDEX_EXTENSION = ".anct"

/**
 * Returns the URL of the autocomplete index file for one leading-character partition.
 */
export function autocompleteIndexURL(partition: string): string {
	return `${activeAssetBaseURL}autocomplete/${AUTOCOMPLETE_INDEX_VERSION}/${partition}${AUTOCOMPLETE_INDEX_EXTENSION}`
}

/**
 * Returns the URL of the autocomplete index manifest.
 * The manifest lists the partitions the generation holds.
 */
export function autocompleteIndexManifestURL(): string {
	return `${activeAssetBaseURL}autocomplete/${AUTOCOMPLETE_INDEX_VERSION}/index.json`
}

/**
 * Returns the loader URL configuration shared by the primary and comparison classifiers.
 *
 * Both load every pair index the generation's manifest lists.
 * The loader keeps each live and `selectPairIndexForText` picks per parse.
 *
 * A missing binary is skipped, so it means no prior, never a failed load.
 */
export function neuralClassifierLoadURLs(
	locale: string,
	version: string,
	opts: {
		postcodeAnchors: readonly string[]
		/**
		 * The countries the pair-index generation's manifest lists, as lowercase alpha-2 codes.
		 */
		pairIndexCountries: readonly string[]
		postcodePrefixes?: readonly string[]
		splitEmbeddings?: boolean
		encoder?: ReleaseEncoder
		/**
		 * When true (the default), points `modelURL` and `packedModelURL` at `model.mwn1`
		 * so the loader instantiates `WebNeuralWASMRunner` (`neural-infer-simd.wasm`).
		 *
		 * @defaultValue `true`
		 */
		preferPackedModel?: boolean
		/**
		 * Map from full postcode anchor filenames to compact sibling filenames declared
		 * in `releases.json` (`postcodeAnchorsCompact`).
		 */
		postcodeAnchorsCompact?: Readonly<Record<string, string>>
		/**
		 * When true (the default), substitutes any compact postcode sibling declared in
		 * `postcodeAnchorsCompact` for its full unit-grade anchor table.
		 *
		 * @defaultValue `true`
		 */
		preferCompactPostcodes?: boolean
	}
): NeuralClassifierLoadURLs {
	const preferCompactPostcodes = opts.preferCompactPostcodes ?? true
	const compactMap = opts.postcodeAnchorsCompact

	const postcodeAnchors =
		preferCompactPostcodes && compactMap
			? opts.postcodeAnchors.map((file) => compactMap[file] ?? file)
			: opts.postcodeAnchors

	const usePackedModel = opts.preferPackedModel !== false && !opts.splitEmbeddings && opts.encoder !== "sentencepiece"

	return {
		// A split release loads the encoder and reads the embedding rows separately.
		// Its directory still holds `model.onnx` for runtimes that predate the split.
		...(opts.splitEmbeddings
			? {
					modelURL: assetURL(locale, version, "encoder.onnx"),
					embeddings: {
						hotURL: assetURL(locale, version, "embeddings-hot.bin"),
						rowsURL: assetURL(locale, version, "embeddings.rows"),
					},
				}
			: usePackedModel
				? {
						modelURL: assetURL(locale, version, "model.mwn1"),
						packedModelURL: assetURL(locale, version, "model.mwn1"),
					}
				: {
						modelURL: assetURL(locale, version, "model.onnx"),
					}),
		// A byte-stem graph encodes UTF-8 byte windows directly and needs no SentencePiece model.
		...(opts.encoder === "sentencepiece" ? { tokenizerURL: assetURL(locale, version, "tokenizer.model") } : {}),
		modelCardURL: assetURL(locale, version, "model-card.json"),
		// Gazetteer-trained bundles require the lexicon.
		// Older releases may not include it.
		gazetteerLexicon: { url: assetURL(locale, version, "anchor-lexicon-v1.json") },
		postcodeBinaryURLs: postcodeAnchors.map((file) => assetURL(locale, version, file)),
		// The postcode-prefix indexes sit in the release directory beside the postcode binaries.
		postcodePrefixURLs: (opts.postcodePrefixes ?? []).map((file) => assetURL(locale, version, file)),
		// The pair indexes live on the public bucket beside every other model asset,
		// under a dated generation: the objects ship an immutable Cache-Control,
		// so a rebuilt index is readable only from a fresh path.
		pairIndexURLs: pairIndexURLs(pairIndexBaseURL(PAIR_INDEX_VERSION), opts.pairIndexCountries),
	}
}

/**
 * The loader URL configuration of a SentencePiece or byte-stem release,
 * as {@link neuralClassifierLoadURLs} returns it.
 *
 * A split release sets `embeddings`, and its `modelURL` is `encoder.onnx`.
 * A byte-stem release omits `tokenizerURL`.
 */
export interface NeuralClassifierLoadURLs {
	modelURL: string
	packedModelURL?: string
	embeddings?: { hotURL: string; rowsURL: string }
	tokenizerURL?: string
	modelCardURL: string
	gazetteerLexicon: { url: string }
	postcodeBinaryURLs: string[]
	postcodePrefixURLs: string[]
	pairIndexURLs: string[]
}

/**
 * The loader URL configuration of a character-encoder release.
 *
 * The graph reads code points indexed by `char-vocab.json` beside `model.onnx`, so there's no tokenizer.
 * The character family ships no postcode binaries, prefix indexes or pair indexes,
 * so each of those lists is empty.
 */
export interface CharClassifierLoadURLs {
	modelURL: string
	charVocabURL: string
	modelCardURL: string
	postcodeBinaryURLs: readonly string[]
	postcodePrefixURLs: readonly string[]
	pairIndexURLs: readonly string[]
}

/**
 * Returns the loader URL configuration of a character-encoder release.
 */
export function charClassifierLoadURLs(locale: string, version: string): CharClassifierLoadURLs {
	return {
		modelURL: assetURL(locale, version, "model.onnx"),
		charVocabURL: assetURL(locale, version, "char-vocab.json"),
		modelCardURL: assetURL(locale, version, "model-card.json"),
		postcodeBinaryURLs: [],
		postcodePrefixURLs: [],
		pairIndexURLs: [],
	}
}

/**
 * Reports whether a loader URL configuration is a character-encoder release's.
 */
export function isCharClassifierLoadURLs(
	urls: NeuralClassifierLoadURLs | CharClassifierLoadURLs
): urls is CharClassifierLoadURLs {
	return "charVocabURL" in urls
}

/**
 * Version of the pair-index binaries.
 * Update it with each rebuild.
 *
 * The site pins this version because its bundled reader accepts only one schema version.
 * The `2026-10-17` generation holds the Great Britain index built without HM Land Registry Price Paid Data.
 */
export const PAIR_INDEX_VERSION = "2026-10-17"

/**
 * Returns the base URL of one pair-index version.
 */
export function pairIndexBaseURL(version: string): string {
	return `${activeAssetBaseURL}pair-index/${version}`
}

/**
 * Returns the URL of the manifest beside one pair-index generation's binaries.
 *
 * The publisher writes `index.json` from the binaries it stages, so the runtime asks the bucket
 * which countries a generation holds rather than listing them in code.
 */
export function pairIndexManifestURL(baseURL: string): string {
	return `${baseURL.replace(/\/$/, "")}/index.json`
}

/**
 * Returns the per-country binary URLs under a pair-index base URL.
 *
 * @param baseURL Base URL of the binaries, with or without a trailing slash.
 * @param countries The lowercase alpha-2 codes the generation's manifest lists.
 */
export function pairIndexURLs(baseURL: string, countries: readonly string[]): string[] {
	const base = baseURL.replace(/\/$/, "")

	return countries.map((cc) => `${base}/pair-index-${cc}.bin`)
}

function defaultFSTFilenameTag(locale: string): string {
	const parts = locale.trim().split("-")

	if (parts.length === 2 && parts[0] && parts[1] && parts[1].length === 2) {
		return `${parts[0].toLowerCase()}-${parts[1].toUpperCase()}`
	}

	return locale.trim().toLowerCase()
}

/**
 * Loads the release's FST gazetteer and, when the binary includes it, its provenance.
 *
 * `fetchImpl` lets the release loader check the binary against the manifest's integrity record.
 * Reads explicit `fstSlimFile` / `fstFile` filenames from `ReleaseInfo` when supplied,
 * and derives locale-tagged filenames only when a caller omits them.
 */
export async function loadFSTGazetteer(
	locale: string,
	version: string,
	fetchImpl: typeof fetch = fetchWithRetry,
	options?: { slim?: boolean; fstFile?: string | null; fstSlimFile?: string | null }
): Promise<{ matcher: FSTMatcherLike; provenance: FSTProvenance | null }> {
	const slim = options?.slim ?? true
	const fallbackTag = defaultFSTFilenameTag(locale)
	const slimFile = options?.fstSlimFile ?? `fst-${fallbackTag}-slim.bin`
	const fullFile = options?.fstFile ?? `fst-${fallbackTag}.bin`

	const fetchFSTBytes = async (): Promise<ArrayBuffer> => {
		if (slim && slimFile) {
			const slimRes = await fetchImpl(assetURL(locale, version, slimFile))

			if (slimRes.ok) return slimRes.arrayBuffer()
		}

		const res = await fetchImpl(assetURL(locale, version, fullFile))

		if (!res.ok) throw new Error(`FST fetch failed (${res.status})`)

		return res.arrayBuffer()
	}

	const [fstModule, fstBinary] = await Promise.all([
		import("@mailwoman/resolver-wof-sqlite/fst/deserialize-web"),
		fetchFSTBytes(),
	])

	const matcher = fstModule.deserializeFSTWeb(fstBinary) as FSTMatcherLike
	let provenance: FSTProvenance | null = null

	try {
		provenance = (fstModule.readFSTProvenanceWeb(fstBinary) as FSTProvenance | undefined) ?? null
	} catch {
		// Version 2 binaries have no provenance section.
	}

	return { matcher, provenance }
}

/**
 * Loads the release's street-morphology FST.
 *
 * The function returns `null` when the file is unavailable and throws when the binary is corrupt.
 * `fetchImpl` lets the release loader check the binary against the manifest's integrity record.
 */
export async function loadStreetMorphologyFST(
	locale: string,
	version: string,
	fetchImpl: typeof fetch = fetchWithRetry
): Promise<FSTMatcherLike | null> {
	const res = await fetchImpl(assetURL(locale, version, "fst-street-morphology.bin"))

	if (!res.ok) return null
	const fstModule = await import("@mailwoman/resolver-wof-sqlite/fst/deserialize-web")

	return fstModule.deserializeFSTWeb(await res.arrayBuffer()) as FSTMatcherLike
}
