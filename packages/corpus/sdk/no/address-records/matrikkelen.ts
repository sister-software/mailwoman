// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Projects Kartverket's `Matrikkelen - Adresse` CSV extracts into Mailwoman's keyed address layer.
 *
 * Reads the semicolon-delimited `EPSG:4258` CSV published by Kartverket under `CC-BY-4.0`,
 * emits {@link AddressRecord} items for street addresses (`vegadresse`), and builds sealed
 * `lookup.db`, `detail.db`, `ATTRIBUTION.json`, and `manifest.json` artifacts.
 */

import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { compareByScalarValue } from "@mailwoman/core/strings/compare"
import { LayerTier } from "@mailwoman/license/publication"
import { tryReadLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFileAtomically } from "@mailwoman/platform-node/fs/writers"
import { writeAddressLayerAttribution } from "@mailwoman/resolver-wof-sqlite/address/keys/attribution"
import {
	ADDRESS_LAYER_STACK_LIMIT,
	type AddressLayerBuildSummary,
	type AddressLayerManifest,
	type AddressSourceTerms,
	buildAddressLayer,
} from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import {
	ADDRESS_LAYER_SPLIT_ROWS,
	type AddressLayerCountryManifest,
	addressLayerFiles,
	addressLayerIndexPath,
	describeAddressLayerFile,
	writeAddressLayerManifest,
} from "@mailwoman/resolver-wof-sqlite/address/keys/layout"
import { AddressNameForm, type AddressRecord, collectAddressNames } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	type CountryLayerIndex,
	type CountryLayerIndexEntry,
	parseCountryLayerIndex,
} from "@mailwoman/resolver-wof-sqlite/country-index"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import type { LatLonBounds } from "@mailwoman/spatial/bbox"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePath, type PathBuilderLike } from "path-ts"
import { CSVSpliterator } from "spliterator"

import { rawTextDiscriminator } from "#adapters/record-id"
import { composeHouseNumber } from "#adapters/street/line"
import { countryOfMunicipality, MATRIKKELEN_COUNTRIES } from "#sdk/no/adapters/matrikkelen/adapter"
import {
	MATRIKKELEN_ATTRIBUTION,
	MATRIKKELEN_DELIMITER,
	MATRIKKELEN_LICENSE,
	MATRIKKELEN_METADATA_URL,
	MATRIKKELEN_PROJECTION,
} from "#sdk/no/fetch/matrikkelen"

/**
 * Wire source identifier stamped onto Norway Matrikkelen address-layer rows.
 *
 * @public
 */
export const MATRIKKELEN_ADDRESS_SOURCE = "matrikkelen:no"

/**
 * Attribution notice stamped onto the built Matrikkelen address layer under CC BY 4.0.
 *
 * @public
 */
export const MATRIKKELEN_LAYER_ATTRIBUTION = `© ${MATRIKKELEN_ATTRIBUTION} — Matrikkelen - Adresse (CC BY 4.0).`

const NO_STREET_LOCALE = streetLocaleForCountry("NO")
const NORWAY_POSTCODE_RE = /^\d{4}$/u
const MIN_WGS84_LAT = -90
const MAX_WGS84_LAT = 90
const MIN_WGS84_LON = -180
const MAX_WGS84_LON = 180

/**
 * Columns read from Kartverket's `matrikkelenAdresse.csv` extract.
 */
export interface MatrikkelenCSVRecord {
	kommunenummer?: string
	kommunenavn?: string
	adressetype?: string
	adressenavn?: string
	nummer?: string
	bokstav?: string
	"EPSG-kode"?: string
	Nord?: string
	Øst?: string
	postnummer?: string
	poststed?: string
	tettstednavn?: string
	// oxlint-disable-next-line sister-software/no-title-case-acronym -- Kartverket Matrikkelen CSV header spelling
	adresseId?: string
	uuidAdresse?: string
}

/**
 * Options for streaming Matrikkelen CSV files through {@link readMatrikkelenAddressRecords}.
 *
 * @public
 */
export interface ReadMatrikkelenAddressOptions {
	/**
	 * Optional ISO 3166-1 alpha-2 country filter (`"NO"` or `"SJ"`).
	 *
	 * Yields rows for every jurisdiction in the file when omitted.
	 */
	country?: string
	/**
	 * Maximum number of valid {@link AddressRecord} items to yield.
	 */
	limit?: number
	/**
	 * Abort signal to stop streaming early.
	 */
	signal?: AbortSignal
	/**
	 * Optional mutable counters updated as rows are read.
	 */
	counts?: MatrikkelenReadCounts
}

/**
 * Row counters collected while streaming a Matrikkelen CSV extract.
 *
 * @public
 */
export interface MatrikkelenReadCounts {
	total: number
	emitted: number
	cadastral: number
	wrongCountry: number
	wrongProjection: number
	badCoord: number
	missingStreetOrNumber: number
}

/**
 * Creates a zeroed {@link MatrikkelenReadCounts} accumulator.
 *
 * @public
 */
export function createMatrikkelenReadCounts(): MatrikkelenReadCounts {
	return {
		total: 0,
		emitted: 0,
		cadastral: 0,
		wrongCountry: 0,
		wrongProjection: 0,
		badCoord: 0,
		missingStreetOrNumber: 0,
	}
}

function cleanText(value: string | undefined): string | null {
	if (typeof value !== "string") return null

	const trimmed = value.replaceAll(/\s+/gu, " ").trim()

	return trimmed.length ? trimmed : null
}

function parseCoordinate(raw: string | undefined): number {
	if (typeof raw !== "string") return Number.NaN

	const trimmed = raw.trim()

	if (!trimmed) return Number.NaN

	return Number(trimmed.replace(",", "."))
}

function isGeographicPoint(lat: number, lon: number): boolean {
	return (
		Number.isFinite(lat) &&
		Number.isFinite(lon) &&
		lat >= MIN_WGS84_LAT &&
		lat <= MAX_WGS84_LAT &&
		lon >= MIN_WGS84_LON &&
		lon <= MAX_WGS84_LON &&
		!(lat === 0 && lon === 0)
	)
}

/**
 * Projects one `matrikkelenAdresse.csv` row into an {@link AddressRecord}.
 *
 * Returns `null` for cadastral (`matrikkeladresse`) rows, non-`EPSG:4258` projections,
 * invalid coordinates, rows outside `country`, or rows without a street or house number.
 *
 * @public
 */
export function matrikkelenAddressRecord(
	row: MatrikkelenCSVRecord,
	options: { country?: string; counts?: MatrikkelenReadCounts } = {}
): AddressRecord | null {
	const counts = options.counts

	if (counts) {
		counts.total++
	}

	const addressType = (row.adressetype ?? "").trim()

	if (addressType !== "vegadresse") {
		if (counts) {
			counts.cadastral++
		}

		return null
	}

	const kommunenummer = cleanText(row.kommunenummer)
	const country = countryOfMunicipality(kommunenummer ?? "")

	if (options.country && country !== options.country.toUpperCase()) {
		if (counts) {
			counts.wrongCountry++
		}

		return null
	}

	const epsg = (row["EPSG-kode"] ?? "").trim()

	if (epsg && epsg !== MATRIKKELEN_PROJECTION) {
		if (counts) {
			counts.wrongProjection++
		}

		return null
	}

	const lat = parseCoordinate(row.Nord)
	const lon = parseCoordinate(row["Øst"])

	if (!isGeographicPoint(lat, lon)) {
		if (counts) {
			counts.badCoord++
		}

		return null
	}

	const streetRaw = cleanText(row.adressenavn)
	const composedHouse = composeHouseNumber(row.nummer ?? "", row.bokstav ?? "")
	const number = composedHouse ? normalizeHouseNumberForKey(composedHouse, NO_STREET_LOCALE) : ""
	const streetKey = streetRaw ? normalizeStreetForKeyLocale(streetRaw, NO_STREET_LOCALE) : ""

	if (!streetRaw || !streetKey || !number) {
		if (counts) {
			counts.missingStreetOrNumber++
		}

		return null
	}

	const rawPostcode = cleanText(row.postnummer)
	const postcode = rawPostcode && NORWAY_POSTCODE_RE.test(rawPostcode) ? rawPostcode : null

	const { names, add } = collectAddressNames()
	const poststed = cleanText(row.poststed)
	const kommunenavn = cleanText(row.kommunenavn)
	const tettstednavn = cleanText(row.tettstednavn)

	add("locality", AddressNameForm.Postal, poststed)

	// Combined statistical settlements such as "Fredrikstad/Sarpsborg" join two distinct towns
	// and are not written as postal localities, so only single-name settlements are indexed.
	if (tettstednavn && !tettstednavn.includes("/")) {
		add("locality", AddressNameForm.Written, tettstednavn)
	}

	add("locality", AddressNameForm.Written, kommunenavn)
	add("subregion", AddressNameForm.Written, kommunenavn)

	const recordSeed = cleanText(row["adresseId"]) ?? cleanText(row.uuidAdresse)

	const sourceRecordID =
		recordSeed ??
		`no:${rawTextDiscriminator(`${streetRaw}|${number}|${postcode ?? ""}|${lat.toFixed(6)}|${lon.toFixed(6)}`)}`

	if (counts) {
		counts.emitted++
	}

	return {
		source: MATRIKKELEN_ADDRESS_SOURCE,
		sourceRecordID,
		country,
		subdivision: null,
		number,
		unit: null,
		streetRaw,
		streetKey,
		routeKey: canonicalizeRouteKey(streetKey),
		postcode,
		names,
		adminCode: kommunenummer,
		lat,
		lon,
		placement: "building",
		authority: MATRIKKELEN_ATTRIBUTION,
		status: AddressLifecycleStatus.Current,
	}
}

/**
 * Streams {@link AddressRecord} items from one Kartverket `matrikkelenAdresse.csv` extract.
 *
 * @public
 */
export async function* readMatrikkelenAddressRecords(
	csvPath: PathBuilderLike,
	options: ReadMatrikkelenAddressOptions = {}
): AsyncGenerator<AddressRecord> {
	const filterCountry = options.country?.trim().toUpperCase()

	if (filterCountry && !MATRIKKELEN_COUNTRIES.includes(filterCountry)) {
		throw new Error(
			`readMatrikkelenAddressRecords: unsupported country ${filterCountry} (expected one of ${MATRIKKELEN_COUNTRIES.join(", ")})`
		)
	}

	const rows = CSVSpliterator.fromAsync(csvPath.toString(), {
		normalizeKeys: false,
		columnDelimiter: MATRIKKELEN_DELIMITER,
	})

	let yielded = 0

	for await (const raw of rows as AsyncIterable<MatrikkelenCSVRecord>) {
		if (options.signal?.aborted) return

		if (typeof options.limit === "number" && yielded >= options.limit) return

		const record = matrikkelenAddressRecord(raw, {
			country: filterCountry,
			counts: options.counts,
		})

		if (!record) continue

		yield record

		yielded++
	}
}

/**
 * Options for {@link buildMatrikkelenAddressLayer}.
 *
 * @public
 */
export interface BuildMatrikkelenAddressLayerOptions {
	/**
	 * Path to Kartverket's extracted `matrikkelenAdresse.csv` (`EPSG:4258`).
	 */
	csvPath: PathBuilderLike
	/**
	 * Layer database root (`<data-root>/db`), under which `addresses/no/<version>/` is written.
	 */
	root: PathBuilderLike
	/**
	 * Immutable layer version directory name, an ISO date such as `2026-12-11`.
	 */
	version: string
	/**
	 * Upstream release tag recorded in `layer_manifest` (for example `2026-12-05`).
	 */
	sourceVintage?: string
	/**
	 * Git commit SHA recorded in `layer_manifest`.
	 */
	buildSHA: string
	/**
	 * Build command recorded in `layer_manifest`.
	 */
	buildCmd?: string
	/**
	 * Creation timestamp in ISO 8601 UTC format.
	 */
	createdAt?: string
	/**
	 * Optional directory for the temporary SQLite staging file.
	 */
	stagingDirectory?: PathBuilderLike
	/**
	 * SQLite sorter helper threads (0 to 8).
	 */
	sortThreads?: number
	/**
	 * When true, updates `<root>/addresses/index.json` while preserving all existing countries.
	 */
	updateIndex?: boolean
	/**
	 * Optional progress callback invoked every million staged records.
	 */
	onProgress?: (records: number) => void
	/**
	 * Abort signal to stop streaming early.
	 */
	signal?: AbortSignal
}

/**
 * Summary returned by {@link buildMatrikkelenAddressLayer}.
 *
 * @public
 */
export interface BuildMatrikkelenAddressLayerResult {
	country: "NO"
	version: string
	lookupPath: string
	detailPath: string
	manifestPath: string
	attributionPath: string
	indexPath: string | null
	bbox: LatLonBounds | undefined
	readCounts: MatrikkelenReadCounts
	summary: AddressLayerBuildSummary
	manifest: AddressLayerCountryManifest
}

function readDetailBounds(detailPath: PathBuilderLike): LatLonBounds | undefined {
	using db = new DatabaseClient<unknown>(detailPath, { readOnly: true })

	const row = db
		.prepare("SELECT MIN(lat) AS minLat, MAX(lat) AS maxLat, MIN(lon) AS minLon, MAX(lon) AS maxLon FROM address")
		.get() as {
		minLat: number | null
		maxLat: number | null
		minLon: number | null
		maxLon: number | null
	} | null

	if (
		!row ||
		typeof row.minLat !== "number" ||
		typeof row.maxLat !== "number" ||
		typeof row.minLon !== "number" ||
		typeof row.maxLon !== "number"
	) {
		return undefined
	}

	return {
		minLat: row.minLat,
		maxLat: row.maxLat,
		minLon: row.minLon,
		maxLon: row.maxLon,
	}
}

async function mergeAddressLayerIndex(
	root: PathBuilderLike,
	manifest: AddressLayerCountryManifest,
	bbox: LatLonBounds | undefined,
	updatedAt: string
): Promise<string> {
	const indexPath = addressLayerIndexPath(root)
	const existingRaw = await tryReadLocalJSONFile<unknown>(indexPath)
	const existing = existingRaw === null ? null : parseCountryLayerIndex(existingRaw)

	if (existingRaw !== null && !existing) {
		throw new Error(`Invalid existing address index JSON at ${indexPath}`)
	}

	const code = manifest.country.trim().toUpperCase()

	const mergedEntries: Record<string, CountryLayerIndexEntry> = {
		...existing?.countries,
		[code]: {
			version: manifest.version,
			manifest: `addresses/${code.toLowerCase()}/${manifest.version}/manifest.json`,
			...(bbox ? { bbox } : {}),
		},
	}

	const countries: Record<string, CountryLayerIndexEntry> = {}

	for (const key of Object.keys(mergedEntries).toSorted(compareByScalarValue)) {
		countries[key] = mergedEntries[key]!
	}

	const updated: CountryLayerIndex = {
		schemaVersion: 1,
		updatedAt,
		countries,
	}

	await writeLocalJSONFileAtomically(updated, indexPath)

	return resolvePath(indexPath)
}

/**
 * Builds Norway's sealed keyed address layer (`lookup.db`, `detail.db`, `ATTRIBUTION.json`,
 * and `manifest.json`) from Kartverket's `Matrikkelen - Adresse` CSV under `CC-BY-4.0`.
 *
 * @public
 */
export async function buildMatrikkelenAddressLayer(
	options: BuildMatrikkelenAddressLayerOptions
): Promise<BuildMatrikkelenAddressLayerResult> {
	const createdAt = options.createdAt ?? `${new Date().toISOString().slice(0, 19)}Z`
	const files = addressLayerFiles(options.root, "no", options.version)
	const readCounts = createMatrikkelenReadCounts()

	const sources = new Map<string, AddressSourceTerms>([
		[MATRIKKELEN_ADDRESS_SOURCE, { license: MATRIKKELEN_LICENSE, authority: MATRIKKELEN_ATTRIBUTION }],
	])

	const layerManifest: AddressLayerManifest = {
		name: "addresses-no",
		version: options.version,
		tier: LayerTier.Shipped,
		license: MATRIKKELEN_LICENSE,
		attribution: MATRIKKELEN_LAYER_ATTRIBUTION,
		source: MATRIKKELEN_ADDRESS_SOURCE,
		sourceVintage: options.sourceVintage ?? options.version,
		sourceURL: MATRIKKELEN_METADATA_URL,
		buildCmd: options.buildCmd ?? "buildMatrikkelenAddressLayer",
		buildSHA: options.buildSHA,
		freshnessPolicy: "versioned-refresh",
		createdAt,
	}

	const summary = await buildAddressLayer({
		records: readMatrikkelenAddressRecords(options.csvPath, {
			country: "NO",
			counts: readCounts,
			signal: options.signal,
		}),
		sources,
		manifest: layerManifest,
		lookupPath: files.lookup,
		detailPath: files.detail,
		...(options.stagingDirectory ? { stagingDirectory: options.stagingDirectory } : {}),
		sortThreads: options.sortThreads ?? 4,
		onProgress: options.onProgress,
	})

	const attribution = await writeAddressLayerAttribution(
		options.root,
		"no",
		options.version,
		new Map([
			[
				MATRIKKELEN_ADDRESS_SOURCE,
				{
					name: "Matrikkelen - Adresse",
					publisher: MATRIKKELEN_ATTRIBUTION,
					license: MATRIKKELEN_LICENSE,
					url: MATRIKKELEN_METADATA_URL,
				},
			],
		])
	)

	const [lookupFile, detailFile] = await Promise.all([
		describeAddressLayerFile(options.root, files.lookup),
		describeAddressLayerFile(options.root, files.detail),
	])

	const bbox = readDetailBounds(files.detail)

	const countryManifest: AddressLayerCountryManifest = {
		country: "NO",
		version: options.version,
		splitRows: ADDRESS_LAYER_SPLIT_ROWS,
		stackLimit: ADDRESS_LAYER_STACK_LIMIT,
		regions: [
			{
				region: "no",
				subdivision: null,
				records: summary.records,
				lookup: lookupFile,
				detail: detailFile,
				...(bbox ? { bbox } : {}),
				...(Object.keys(summary.refused).length ? { refused: summary.refused } : {}),
			},
		],
	}

	const manifestPath = await writeAddressLayerManifest(options.root, countryManifest)

	const indexPath = options.updateIndex
		? await mergeAddressLayerIndex(options.root, countryManifest, bbox, createdAt)
		: null

	return {
		country: "NO",
		version: options.version,
		lookupPath: files.lookup.toString(),
		detailPath: files.detail.toString(),
		manifestPath: manifestPath.toString(),
		attributionPath: attribution.path.toString(),
		indexPath,
		bbox,
		readCounts,
		summary,
		manifest: countryManifest,
	}
}
