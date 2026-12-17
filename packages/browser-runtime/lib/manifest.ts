// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The per-locale releases manifest stores the version pointer beside versioned asset directories.
 *
 *   It is the one place its wire keys are read.
 *   Every spelling a published manifest has used stays readable here, because a wire key is a
 *   string interface and a reader that drops one turns a release's gazetteer off with no error.
 */

import { assertOSMPlanetDate } from "@mailwoman/core/layers/planet-release"
import { ConsoleLogger } from "@mailwoman/logger"
import type { FamilyEncoder } from "@mailwoman/neural/weights/families"
import {
	type AddressLayerManifestLike,
	parseAddressLayerManifest,
} from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import { type CountryLayerIndex, parseCountryLayerIndex } from "@mailwoman/resolver-wof-sqlite/country-index"
import {
	type InterpolationLayerManifest,
	parseInterpolationIndex,
	parseInterpolationLayerManifest,
} from "@mailwoman/resolver-wof-sqlite/labels/street/interpolation/manifest"

import { DEFAULT_LOCALE, GLOBAL_RELEASE_LOCALE } from "#classify"
import { fetchWithRetry } from "#fetch"
import { type ArtifactIntegrityTable, readArtifactIntegrityTable } from "#integrity"
import {
	addressLayerFileURL,
	addressLayerIndexURL,
	addressLayerManifestURL,
	interpolationFileURL,
	interpolationIndexURL,
	pairIndexBaseURL,
	pairIndexManifestURL,
	releasesManifestURL,
} from "#resources"

/**
 * How a published release's graph encodes its input text.
 *
 * `sentencepiece` reads subword ids from `tokenizer.model`.
 * `char` reads code points indexed by `char-vocab.json`.
 *
 * `byte-stem` reads UTF-8 byte windows directly with no vocabulary file.
 */
export type ReleaseEncoder = FamilyEncoder | "byte-stem"

export interface ReleaseInfo {
	version: string
	label: string
	description: string
	modelSize: string
	tokenizerVocab: number
	steps: number
	hasFST: boolean
	/**
	 * Filename of the full decoder FST binary inside the release directory.
	 */
	fstFile?: string
	/**
	 * Filename of the slim decoder FST binary inside the release directory.
	 */
	fstSlimFile?: string
	hasWOFDB: boolean
	hasAnchor?: boolean
	/**
	 * The postcode-anchor binaries in the release directory.
	 */
	postcodeAnchors?: string[]
	/**
	 * Map from full unit-grade postcode anchor filenames to compact sibling filenames
	 * stored in the same release directory.
	 */
	postcodeAnchorsCompact?: Record<string, string>
	/**
	 * The PFX1 postcode-prefix indexes in the release directory, such as `postcode-prefix-us.bin`.
	 *
	 * The anchor-region prior reads them.
	 * A release published before the field holds none.
	 */
	postcodePrefixes?: string[]
	/**
	 * PCB1 postcode binaries in the release directory that only the postcode-only fallback reads.
	 *
	 * An example is `postcode-jp.bin`.
	 * The classifier's anchor channel reads `postcodeAnchors` and never these.
	 *
	 * A country listed here gains a centroid for a bare postcode while the model's inputs stay as trained.
	 */
	postcodeCentroids?: string[]
	hasPolygons?: boolean
	/**
	 * Whether the release directory also holds the split model.
	 *
	 * `encoder.onnx` reads `inputs_embeds`.
	 * `embeddings-hot.bin` and `embeddings.rows` hold the embedding rows.
	 *
	 * The directory keeps `model.onnx`, so a runtime that predates the split still loads it.
	 */
	splitEmbeddings?: boolean
	/**
	 * How the release's graph reads its input.
	 *
	 * `sentencepiece` reads subword ids from `tokenizer.model`.
	 * `char` reads code points indexed by `char-vocab.json`.
	 *
	 * `byte-stem` reads UTF-8 byte windows directly.
	 * An entry published before the field is a SentencePiece release.
	 */
	encoder?: ReleaseEncoder
	/**
	 * Whether the release directory holds `calibration.json`, the model's held-out reliability table.
	 *
	 * An entry published before the field is read as holding one, because every such release shipped a table.
	 */
	hasCalibration?: boolean
	/**
	 * Runtime capabilities the release's model needs, such as `locale_hint` for a graph with that input.
	 * A runtime lacking one cannot load the release.
	 */
	requiresRuntime?: string[]
	/**
	 * The byte length and SHA-256 digest of each file the release directory holds, keyed by file name.
	 *
	 * The loader checks each download it makes from the release directory against its record.
	 * An entry published before the field has none, and its downloads are not checked.
	 */
	artifacts?: ArtifactIntegrityTable
}

/**
 * The capabilities this browser runtime provides.
 *
 * A release whose `requiresRuntime` lists one missing from this list is passed over
 * when the manifest picks the default release.
 *
 * `char_encoder` is the character-encoder load path, required by a character family's release.
 * `byte_stem` is the unified byte-stem encoder load path, required by a byte-stem release.
 */
export const BROWSER_RUNTIME_CAPABILITIES: readonly string[] = ["locale_hint", "char_encoder", "byte_stem"]

/**
 * Reports whether this runtime provides every capability a release requires.
 */
export function runtimeSupports(release: Pick<ReleaseInfo, "requiresRuntime">): boolean {
	return (release.requiresRuntime ?? []).every((capability) => BROWSER_RUNTIME_CAPABILITIES.includes(capability))
}

const POSTCODE_ANCHOR_FILENAME = /^postcode-[a-z]{2}\.bin$/u
const COMPACT_POSTCODE_FILENAME = /^(postcode-[a-z]{2})-(?:sectors|compact)\.bin$/u
const SLIM_FST_FILENAME = /^fst-(?!street-morphology).*-slim\.bin$/u
const FULL_FST_FILENAME = /^fst-(?!street-morphology)(?!.*-slim).*\.bin$/u

/**
 * The postcode-anchor binaries a release's classifier load fetches, as file names in its directory.
 *
 * Returns `release.postcodeAnchors` when declared, else discovers `postcode-<cc>.bin`
 * entries from `release.artifacts`, else an empty list.
 */
export function postcodeAnchorFilesOf(
	release: Pick<ReleaseInfo, "hasAnchor" | "postcodeAnchors" | "artifacts"> | null
): readonly string[] {
	if (release?.postcodeAnchors) return release.postcodeAnchors

	if (release?.hasAnchor === true && release.artifacts) {
		return Object.keys(release.artifacts)
			.filter((name) => POSTCODE_ANCHOR_FILENAME.test(name))
			.toSorted()
	}

	return []
}

/**
 * Map from full postcode anchor filenames to compact sibling filenames for a release.
 *
 * Returns `release.postcodeAnchorsCompact` when declared, else discovers `postcode-<cc>-sectors.bin`
 * or `postcode-<cc>-compact.bin` siblings present in `release.artifacts`.
 */
export function postcodeCompactAnchorsOf(
	release: Pick<ReleaseInfo, "postcodeAnchorsCompact" | "artifacts"> | null
): Readonly<Record<string, string>> {
	if (release?.postcodeAnchorsCompact) return release.postcodeAnchorsCompact

	if (!release?.artifacts) return {}

	const compact: Record<string, string> = {}

	for (const filename of Object.keys(release.artifacts)) {
		const match = COMPACT_POSTCODE_FILENAME.exec(filename)

		if (match?.[1]) {
			compact[`${match[1]}.bin`] = filename
		}
	}

	return compact
}

/**
 * Returns the slim and full decoder FST filenames declared or recorded in `release`.
 *
 * Reads explicit `fstSlimFile` / `fstFile` first, then inspects `release.artifacts`.
 */
export function fstFilesOf(release: Pick<ReleaseInfo, "fstFile" | "fstSlimFile" | "artifacts"> | null): {
	slim: string | null
	full: string | null
} {
	const artifactNames = release?.artifacts ? Object.keys(release.artifacts).toSorted() : []
	const slim = release?.fstSlimFile ?? artifactNames.find((name) => SLIM_FST_FILENAME.test(name)) ?? null
	const full = release?.fstFile ?? artifactNames.find((name) => FULL_FST_FILENAME.test(name)) ?? null

	return { slim, full }
}

/**
 * The postcode-prefix indexes a release's classifier load fetches, as file names in its directory.
 *
 * A release published before the manifest listed them fetches none,
 * and the anchor-region prior stays off for it.
 */
export function postcodePrefixFilesOf(release: Pick<ReleaseInfo, "postcodePrefixes"> | null): readonly string[] {
	return release?.postcodePrefixes ?? []
}

/**
 * The PCB1 binaries a release's postcode-only fallback reads beside the classifier's
 * anchors, as file names in its directory.
 */
export function postcodeCentroidFilesOf(release: Pick<ReleaseInfo, "postcodeCentroids"> | null): readonly string[] {
	return release?.postcodeCentroids ?? []
}

export interface ReleasesManifest {
	locale: string
	defaultVersion: string
	/**
	 * Active OpenStreetMap planet date (`YYYY-MM-DD`) when published in `releases.json`.
	 *
	 * Absent on manifests published before planet-date coordination.
	 */
	osmRelease?: string
	releases: ReleaseInfo[]
}

/**
 * The raw wire shape of one releases.json entry — either key generation may appear.
 */
export interface WireReleaseEntry extends Omit<ReleaseInfo, "hasFST" | "hasWOFDB" | "artifacts"> {
	/**
	 * The integrity records as published, validated by {@linkcode readArtifactIntegrityTable}.
	 */
	artifacts?: unknown
	hasFST?: boolean
	hasWOFDB?: boolean
	/**
	 * Pre-2026-07-04 manifests published lowercase-acronym keys.
	 *
	 * @deprecated use `hasFST` instead
	 */
	// oxlint-disable-next-line sister-software/no-title-case-acronym -- legacy wire key published before whole-acronym casing
	hasFst?: boolean
	/**
	 * Pre-2026-07-04 manifests published lowercase-acronym keys.
	 *
	 * @deprecated use `hasWOFDB` instead
	 */
	// oxlint-disable-next-line sister-software/no-title-case-acronym -- legacy wire key published before whole-acronym casing
	hasWofDb?: boolean
	/**
	 * The spelling the live 2026-08-11 manifest uses (WOF caps, lowercase b).
	 *
	 * A wire key is a string interface.
	 * Every spelling ever published must stay readable here.
	 */
	hasWOFDb?: boolean
}

/**
 * The raw wire shape of a fetched releases.json.
 */
export interface WireReleasesManifest {
	locale: string
	defaultVersion: string
	osmRelease?: unknown
	releases: WireReleaseEntry[]
}

/**
 * Normalize a fetched releases.json into house-cased {@link ReleasesManifest} fields.
 *
 * All manifest consumption goes through here.
 * The wire tolerance lives in exactly one place.
 *
 * Everything past this boundary uses the acronym convention (`hasFST` / `hasWOFDB`).
 *
 * Why the tolerance: the 2026-07-01 acronym sweep renamed the reads while the
 * published R2 manifest kept the old keys.
 * Every release read `undefined`, silently disabling the demo's WOF cascade and the FST
 * for three days (zero console errors; "no WOF hits" was the only symptom).
 *
 * The fix isn't to freeze the wire keys but to migrate them deliberately: the publisher now writes
 * house-cased keys, this normalizer accepts both generations (old HF mirrors still use the legacy keys).
 * The interface test pins all three parties.
 */
export function normalizeReleasesManifest(raw: WireReleasesManifest): ReleasesManifest {
	const pointed = raw.releases.find((release) => release.version === raw.defaultVersion)

	// A page running older code than the release needs falls back to the newest release it can load.
	// The manifest lists releases newest first.
	const defaultVersion =
		!pointed || runtimeSupports(pointed)
			? raw.defaultVersion
			: (raw.releases.find((release) => runtimeSupports(release))?.version ?? raw.defaultVersion)

	let osmRelease: string | undefined

	if (raw.osmRelease !== undefined) {
		assertOSMPlanetDate(raw.osmRelease, "releases.json osmRelease")
		osmRelease = raw.osmRelease
	}

	return {
		locale: raw.locale,
		defaultVersion,
		...(osmRelease ? { osmRelease } : {}),
		releases: raw.releases.map(({ artifacts, ...r }) => ({
			...r,
			artifacts: readArtifactIntegrityTable(artifacts, r.version),
			hasFST: r.hasFST ?? r.hasFst ?? false,
			// The 2026-08-11 v9.1.0 manifest (live until the next model release) writes
			// `hasWOFDb` — WOF caps, lowercase b.
			// The 08-14 casing sweep renamed reader and writer to `hasWOFDB` but missed this third live spelling.
			// The demo's whole WOF cascade then stayed off silently for four days.
			hasWOFDB: r.hasWOFDB ?? r.hasWOFDb ?? r.hasWofDb ?? false,
		})),
	}
}

/**
 * HTTP status code indicating that the requested release manifest path doesn't exist on the host.
 */
const HTTP_NOT_FOUND = 404

/**
 * Fetch + normalize a locale's releases manifest, the base locale's by default.
 *
 * When `locale` is `"global"` and `global/releases.json` isn't yet published (404),
 * falls back to the compatibility `en-us/releases.json` alias so callers can adopt
 * the neutral `"global"` path ahead of bucket rollout.
 *
 * `cache: "no-store"` bypasses the (immutable-Cache-Control) http cache for the version
 * pointer so a returning visitor sees a `defaultVersion` bump.
 * Cloudflare's workerd accepts `no-store` and refuses `reload`, so a Worker can call this too.
 *
 * A locale the bucket publishes no manifest for answers null.
 */
export async function fetchReleasesManifest(
	locale: string = DEFAULT_LOCALE,
	fetchImpl: typeof fetch = fetchWithRetry
): Promise<ReleasesManifest | null> {
	const res = await fetchImpl(releasesManifestURL(locale), { cache: "no-store" })

	if (res.ok) {
		return normalizeReleasesManifest((await res.json()) as WireReleasesManifest)
	}

	if (locale === GLOBAL_RELEASE_LOCALE && res.status === HTTP_NOT_FOUND) {
		const compat = await fetchImpl(releasesManifestURL(DEFAULT_LOCALE), { cache: "no-store" })

		return compat.ok ? normalizeReleasesManifest((await compat.json()) as WireReleasesManifest) : null
	}

	return null
}

/**
 * The manifest the publisher writes beside one pair-index generation.
 *
 * It lists the countries whose binaries the generation holds, so the runtime
 * requests those files and no others.
 */
export interface PairIndexManifest {
	/**
	 * The generation, the dated directory segment the binaries live under.
	 */
	version: string
	/**
	 * Lowercase alpha-2 codes, one per `pair-index-<cc>.bin` in the generation.
	 */
	countries: string[]
}

function isPairIndexManifest(raw: unknown): raw is PairIndexManifest {
	if (typeof raw !== "object" || raw === null) return false

	const candidate = raw as Partial<PairIndexManifest>

	return (
		typeof candidate.version === "string" &&
		Array.isArray(candidate.countries) &&
		candidate.countries.every((cc) => typeof cc === "string")
	)
}

/**
 * Fetch the manifest of one pair-index generation.
 *
 * Answers `null`, with a console warning that gives the URL, when the bucket answers
 * an error status or a body that's not a manifest.
 * A generation without a readable manifest then loads no pair index, and the pair
 * prior is a soft decode channel, so the classifier still loads.
 */
export async function fetchPairIndexManifest(
	version: string,
	fetchImpl: typeof fetch = fetchWithRetry
): Promise<PairIndexManifest | null> {
	const url = pairIndexManifestURL(pairIndexBaseURL(version))
	const res = await fetchImpl(url)

	if (!res.ok) {
		ConsoleLogger.prefix("browser-runtime").warn(
			`pair-index manifest ${url} answered ${res.status} — no placetype-pair index loads for generation ${version}`
		)

		return null
	}

	const raw: unknown = await res.json()

	if (!isPairIndexManifest(raw)) {
		ConsoleLogger.prefix("browser-runtime").warn(
			`pair-index manifest ${url} is not a {version, countries} document — ignored`
		)

		return null
	}

	return { version: raw.version, countries: [...raw.countries] }
}

/**
 * Fetches and validates the top-level permissive address-layer catalog (`addresses/index.json`).
 *
 * Returns `null` when absent or malformed so callers fall back without probing fixed countries.
 */
export async function fetchAddressLayerIndex(
	fetchImpl: typeof fetch = fetchWithRetry
): Promise<CountryLayerIndex | null> {
	const url = addressLayerIndexURL()
	const res = await fetchImpl(url)

	if (!res.ok) {
		ConsoleLogger.prefix("browser-runtime").warn(`address-layer index ${url} answered ${res.status}`)

		return null
	}

	const parsed = parseCountryLayerIndex(await res.json())

	if (!parsed) {
		ConsoleLogger.prefix("browser-runtime").warn(`address-layer index ${url} has an invalid shape — ignored`)

		return null
	}

	return parsed
}

/**
 * Fetches and validates an address-layer manifest at a catalog-listed relative
 * path (such as `addresses/us/2026-12-03/manifest.json`).
 */
export async function fetchAddressLayerManifestByPath(
	relativePath: string,
	fetchImpl: typeof fetch = fetchWithRetry
): Promise<AddressLayerManifestLike | null> {
	const url = addressLayerFileURL(relativePath)
	const res = await fetchImpl(url)

	if (!res.ok) {
		ConsoleLogger.prefix("browser-runtime").warn(`address-layer manifest ${url} answered ${res.status}`)

		return null
	}

	const parsed = parseAddressLayerManifest(await res.json())

	if (!parsed) {
		ConsoleLogger.prefix("browser-runtime").warn(`address-layer manifest ${url} has an invalid shape — ignored`)

		return null
	}

	return parsed
}

/**
 * Fetches and validates one country's address-layer manifest (`addresses/<cc>/<version>/manifest.json`).
 *
 * Returns `null`, with a warning naming the URL, when the manifest is absent or malformed
 * so the browser falls back to the street table or admin cascade without throwing.
 */
export async function fetchAddressLayerManifest(
	country: string,
	version: string,
	fetchImpl: typeof fetch = fetchWithRetry
): Promise<AddressLayerManifestLike | null> {
	const url = addressLayerManifestURL(country, version)
	const res = await fetchImpl(url)

	if (!res.ok) {
		ConsoleLogger.prefix("browser-runtime").warn(`address-layer manifest ${url} answered ${res.status}`)

		return null
	}

	const parsed = parseAddressLayerManifest(await res.json())

	if (!parsed) {
		ConsoleLogger.prefix("browser-runtime").warn(`address-layer manifest ${url} has an invalid shape — ignored`)

		return null
	}

	return parsed
}

/**
 * Fetches and validates the top-level range-interpolation catalog (`interpolation/index.json`).
 *
 * Returns `null` when absent or malformed so callers fall back without probing fixed countries.
 */
export async function fetchInterpolationIndex(
	fetchImpl: typeof fetch = fetchWithRetry
): Promise<CountryLayerIndex | null> {
	const url = interpolationIndexURL()
	const res = await fetchImpl(url)

	if (!res.ok) {
		return null
	}

	const parsed = parseInterpolationIndex(await res.json())

	if (!parsed) {
		ConsoleLogger.prefix("browser-runtime").warn(`interpolation index ${url} has an invalid shape — ignored`)

		return null
	}

	return parsed
}

/**
 * Fetches and validates a country's range-interpolation manifest at a catalog-listed relative path.
 */
export async function fetchInterpolationManifestByPath(
	relativePath: string,
	fetchImpl: typeof fetch = fetchWithRetry
): Promise<InterpolationLayerManifest | null> {
	const url = interpolationFileURL(relativePath)
	const res = await fetchImpl(url)

	if (!res.ok) {
		ConsoleLogger.prefix("browser-runtime").warn(`interpolation manifest ${url} answered ${res.status}`)

		return null
	}

	const parsed = parseInterpolationLayerManifest(await res.json())

	if (!parsed) {
		ConsoleLogger.prefix("browser-runtime").warn(`interpolation manifest ${url} has an invalid shape — ignored`)

		return null
	}

	return parsed
}
