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

import { fetchWithRetry } from "#browser-runtime/fetch"
import type { ReleaseEncoder } from "#browser-runtime/manifest"
import type { FSTMatcherLike } from "#browser-runtime/types"

/**
 * Public asset origin.
 * It supports byte-range reads of the databases.
 */
const ASSET_BASE_URL = "https://public.mailwoman.post/mailwoman/"

/**
 * Returns the URL of one file in a locale's release.
 */
export function assetURL(locale: string, version: string, filename: string): string {
	return `${ASSET_BASE_URL}${locale}/${version}/${filename}`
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
	return `${ASSET_BASE_URL}${locale}/releases.json`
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
 * Non-OSM permissive layers (`ADMIN_GAZETTEER_VERSION`, `WOF_POLYGONS_VERSION`, `POI_LAYER_VERSION`,
 * `US_INTERPOLATION_EXTRACT_VERSION`, `US_SITUS_EXTRACT_VERSION`, and `ADDRESS_LAYER_VERSIONS`)
 * keep their own source versions.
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
	return `${ASSET_BASE_URL}${osmPlanetReleaseManifestKey(planetDate)}`
}

/**
 * Version prefix of the published US state situs extracts, or `null` while the bucket
 * serves the legacy undated `street/us/<slug>/situs.db` layout.
 *
 * Set this to a `YYYY-MM-DD` version after uploading dated US situs extracts under
 * `street/us/<version>/<slug>/situs.db` so browser range reads and `data pull` switch together.
 */
export const US_SITUS_EXTRACT_VERSION: string | null = null

/**
 * Bucket-relative path of one US state's situs extract.
 *
 * When `version` is set, returns `street/us/<version>/<slug>/situs.db`
 * so browser range caches never read torn pages across rebuilds.
 * When `version` is `null`, returns the legacy undated `street/us/<slug>/situs.db` path.
 */
export function usSitusRemotePath(slug: string, version: string | null = US_SITUS_EXTRACT_VERSION): string {
	if (version !== null) {
		if (!version.length || version.includes("/") || version.includes("\\") || version === "..") {
			throw new Error(`usSitusRemotePath: invalid version segment "${version}"`)
		}

		return `street/us/${version}/${slug}/situs.db`
	}

	return `street/us/${slug}/situs.db`
}

/**
 * Returns a street-extract URL for US interpolation or legacy US situs extracts.
 */
export function streetExtractURL(
	slug: string,
	kind: "situs" | "interp",
	options?: { usSitusVersion?: string | null }
): string {
	if (kind === "interp") {
		return `${ASSET_BASE_URL}street/us/${slug}/${US_INTERPOLATION_EXTRACT_VERSION}/interp.db`
	}

	return `${ASSET_BASE_URL}${usSitusRemotePath(slug, options?.usSitusVersion)}`
}

/**
 * Version of the published US state interpolation extracts.
 *
 * The browser caches range chunks by URL and offset, so a rebuilt extract is published
 * under a new version and never over an existing URL.
 * Update it after uploading rebuilt extracts.
 */
export const US_INTERPOLATION_EXTRACT_VERSION = "2026-10-02"

/**
 * Published address-layer manifest versions by ISO 3166-1 alpha-2 country code,
 * matching `release.config.json`'s `addressLayers`.
 *
 * Each country's `manifest.json` lists its own region files (`lookup.db` and `detail.db`),
 * so neither the browser nor the Worker keeps a list of states or subdivisions in code.
 */
export const ADDRESS_LAYER_VERSIONS: Readonly<Record<string, string>> = {
	US: "2026-12-03",
}

/**
 * Returns the pinned address-layer version for `country` (ISO 3166-1 alpha-2), or `null`
 * when no address-layer manifest is published for that country.
 */
export function addressLayerVersionForCountry(country: string | null | undefined): string | null {
	if (!country) return null

	return ADDRESS_LAYER_VERSIONS[country.trim().toUpperCase()] ?? null
}

/**
 * Returns the URL of a country's address-layer manifest (`addresses/<cc>/<version>/manifest.json`).
 */
export function addressLayerManifestURL(country: string, version: string): string {
	return `${ASSET_BASE_URL}addresses/${country.trim().toLowerCase()}/${version}/manifest.json`
}

/**
 * Returns the full public asset URL for a manifest-listed address-layer file path
 * (such as `addresses/us-wi/2026-12-03/lookup.db`).
 */
export function addressLayerFileURL(relativePath: string): string {
	return `${ASSET_BASE_URL}${relativePath.replace(/^\/+/u, "")}`
}

/**
 * Version of the admin gazetteer.
 *
 * Every model release shares it.
 * Update it after uploading a rebuilt gazetteer.
 */
export const ADMIN_GAZETTEER_VERSION = "2026-12-01d"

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
	return `${ASSET_BASE_URL}polygons/${WOF_POLYGONS_VERSION}/wof-polygons.db`
}

/**
 * Returns the URL of the global candidate gazetteer.
 * The runtime reads it with byte ranges.
 */
export function adminGazetteerURL(): string {
	return `${ASSET_BASE_URL}gazetteer/${ADMIN_GAZETTEER_VERSION}/candidate.db`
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
	return `${ASSET_BASE_URL}poi/${POI_LAYER_VERSION}/poi.db`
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
	return `${ASSET_BASE_URL}autocomplete/${AUTOCOMPLETE_INDEX_VERSION}/${partition}${AUTOCOMPLETE_INDEX_EXTENSION}`
}

/**
 * Returns the URL of the autocomplete index manifest.
 * The manifest lists the partitions the generation holds.
 */
export function autocompleteIndexManifestURL(): string {
	return `${ASSET_BASE_URL}autocomplete/${AUTOCOMPLETE_INDEX_VERSION}/index.json`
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
		 * When true (the default), swaps the full 20 MiB `postcode-gb.bin` unit table for
		 * the ~126 KiB sector-aggregated `postcode-gb-sectors.bin` sibling.
		 *
		 * @defaultValue `true`
		 */
		preferGBSectorPostcodes?: boolean
	}
): NeuralClassifierLoadURLs {
	const preferGBSectorPostcodes = opts.preferGBSectorPostcodes ?? true

	const postcodeAnchors = preferGBSectorPostcodes
		? opts.postcodeAnchors.map((file) => (file === "postcode-gb.bin" ? "postcode-gb-sectors.bin" : file))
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
	return `${ASSET_BASE_URL}pair-index/${version}`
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

/**
 * Loads the release's FST gazetteer and, when the binary includes it, its provenance.
 *
 * `fetchImpl` lets the release loader check the binary against the manifest's integrity record.
 * By default (`options.slim !== false`), tries `fst-en-US-slim.bin` first
 * and falls back to `fst-en-US.bin`.
 */
export async function loadFSTGazetteer(
	locale: string,
	version: string,
	fetchImpl: typeof fetch = fetchWithRetry,
	options?: { slim?: boolean }
): Promise<{ matcher: FSTMatcherLike; provenance: FSTProvenance | null }> {
	const slim = options?.slim ?? true

	const fetchFSTBytes = async (): Promise<ArrayBuffer> => {
		if (slim) {
			const slimRes = await fetchImpl(assetURL(locale, version, "fst-en-US-slim.bin"))

			if (slimRes.ok) return slimRes.arrayBuffer()
		}

		const res = await fetchImpl(assetURL(locale, version, "fst-en-US.bin"))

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
