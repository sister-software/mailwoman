// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reusable ISO 19160-1 and K-Address schema mapper for CSV and GeoJSON address registers.
 *
 * Projects road-name, building main/sub number, object-address, national-grid-code,
 * administrative hierarchy (`admin1`..`admin4`), postcode, and optional legacy plot/block/woreda
 * records into Mailwoman's {@link AddressRecord} and dual-regime {@link KAddressCorpusRow}.
 *
 * Defaults to layer tier `build-local` so recipient-country agencies can build sovereign
 * local indexes without bundling non-open coordinates or depending on Korean Juso files.
 */

import { formatDualRegimeAddress, kAddressConventionFor } from "@mailwoman/codex/k-address/conventions"
import { AddressingRegime } from "@mailwoman/codex/k-address/types"
import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import type { LayerTier } from "@mailwoman/license/publication"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import {
	AddressNameForm,
	type AddressRecord,
	type AddressStreetAlias,
	collectAddressNames,
} from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeStreetForKeyLocale,
	parseStreetLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import type { PathBuilderLike } from "path-ts"
import { CSVSpliterator } from "spliterator"

import { rawTextDiscriminator } from "#adapters/record-id"
import {
	assertSovereignBuildTier,
	cleanKAddressText,
	formatKAddressBuildingNumber,
	K_ADDRESS_DEFAULT_TIER,
	mapISO19160LifecycleStatus,
	normalizeKAddressGridCode,
	normalizeKAddressPostcode,
} from "#sdk/k-address/normalize"

const UND_STREET_LOCALE = parseStreetLocale("und")
const MIN_WGS84_LAT = -90
const MAX_WGS84_LAT = 90
const MIN_WGS84_LON = -180
const MAX_WGS84_LON = 180

/**
 * Supported file formats for {@link readKAddressRecords}.
 *
 * @public
 */
export const KAddressFormat = {
	CSV: "csv",
	GeoJSON: "geojson",
} as const

/**
 * One of the {@link KAddressFormat} values.
 *
 * @public
 */
export type KAddressFormat = (typeof KAddressFormat)[keyof typeof KAddressFormat]

/**
 * Which addressing forms a parsed K-Address record stores.
 *
 * @public
 */
export type KAddressRecordRegime = "k-address" | "legacy" | "dual"

/**
 * Normalized input shape for one ISO 19160-1 / K-Address register feature or row.
 *
 * @public
 */
export interface KAddressInput {
	/**
	 * ISO 3166-1 alpha-2 country code (`BW`, `ET`, `KG`, `MN`, `TZ`, `UZ`, or another adopter).
	 */
	country: string
	/**
	 * Optional ISO 3166-2 subdivision code.
	 */
	subdivision?: string | null
	/**
	 * Publisher or ISO 19160-1 `addressId` / `localId`.
	 */
	recordID?: string | null
	/**
	 * K-Address road / thoroughfare name.
	 */
	roadName?: string | null
	/**
	 * Optional former or parallel-script road name recorded as a street alias.
	 */
	alternateRoadName?: string | null
	/**
	 * Primary building number (`bonbeon` / house number / plot number).
	 */
	buildingMainNumber?: string | null
	/**
	 * Optional secondary building sub-number (`bubeon`), joined as `<main>-<sub>`.
	 */
	buildingSubNumber?: string | null
	/**
	 * Optional unit, door, apartment, or floor designator.
	 */
	unit?: string | null
	/**
	 * Optional ISO 19160 / K-Address object-address name (park, bus stop, utility facility).
	 */
	objectAddressName?: string | null
	/**
	 * Optional legacy plot, block, kebele/woreda, khoroo, or mahalla identifier.
	 */
	legacyIdentifier?: string | null
	/**
	 * Optional national grid code or Plus Code associated with the address or object.
	 */
	nationalGridCode?: string | null
	/**
	 * First-level administrative area (`region`: province, aimag, mkoa, viloyat, oblast).
	 */
	admin1?: string | null
	/**
	 * Second-level administrative area (`subregion`: district, wilaya, tuman, sum, duureg).
	 */
	admin2?: string | null
	/**
	 * Third-level administrative area or settlement (`locality`: city, town, ward, shahar).
	 */
	admin3?: string | null
	/**
	 * Fourth-level sub-locality (`dependent_locality`: khoroo, bagh, kebele, mahalla, ward, block).
	 */
	admin4?: string | null
	/**
	 * Optional postcode string (validated against the country's convention).
	 */
	postcode?: string | null
	/**
	 * Optional publisher administrative code.
	 */
	adminCode?: string | null
	/**
	 * Optional WGS 84 latitude in decimal degrees.
	 */
	lat?: number | null
	/**
	 * Optional WGS 84 longitude in decimal degrees.
	 */
	lon?: number | null
	/**
	 * Optional geometry placement specification (`entrance`, `building`, `parcel`, `object`).
	 */
	placement?: string | null
	/**
	 * Optional assigning authority name.
	 */
	authority?: string | null
	/**
	 * Optional ISO 19160-1 lifecycle status string.
	 */
	status?: string | null
	/**
	 * Layer tier for sovereign hosting compliance.
	 * Defaults to `"build-local"`.
	 */
	tier?: LayerTier
	/**
	 * Optional license expression for sovereign build validation.
	 */
	licenseExpression?: string | null
	/**
	 * Explicit opt-in flag certifying that primary national publisher terms were elected for `"shipped"`.
	 */
	hasElectedShippedLicense?: boolean
	/**
	 * Optional source identifier override.
	 * Defaults to `k-address:<cc>`.
	 */
	source?: string | null
}

/**
 * Dual-regime corpus record emitted by {@link buildKAddressCorpusRow}.
 *
 * Retains both the K-Address road-name rendering and any legacy plot/block/woreda rendering,
 * alongside the geocoded {@link AddressRecord} when valid coordinates are present.
 *
 * @public
 */
export interface KAddressCorpusRow {
	source: string
	sourceRecordID: string
	country: string
	tier: LayerTier
	regime: KAddressRecordRegime
	/**
	 * Rendered ISO 19160-1 / K-Address road-name form, or `null` for legacy-only records.
	 */
	rawKAddress: string | null
	/**
	 * Rendered legacy form (plot/block/woreda/khoroo/mahalla), or `null` when absent.
	 */
	rawLegacy: string | null
	/**
	 * Normalized national grid code or Plus Code, or `null` when absent.
	 */
	nationalGridCode: string | null
	/**
	 * Standardized component map extracted from the record.
	 */
	components: Readonly<Record<string, string>>
	/**
	 * Geocoded Mailwoman {@link AddressRecord}, or `null` when coordinates or street/number are absent.
	 */
	addressRecord: AddressRecord | null
}

/**
 * Default metadata passed when parsing CSV rows or GeoJSON features for a country register.
 *
 * @public
 */
export interface KAddressRowDefaults {
	country: string
	tier?: LayerTier
	authority?: string | null
	source?: string | null
	licenseExpression?: string | null
	hasElectedShippedLicense?: boolean
}

/**
 * Options for streaming K-Address files via {@link readKAddressRecords}.
 *
 * @public
 */
export interface KAddressStreamOptions extends KAddressRowDefaults {
	/**
	 * Explicit file format (`"csv"` or `"geojson"`).
	 * When omitted, inferred from the file extension.
	 */
	format?: KAddressFormat
	/**
	 * Column delimiter for CSV files (defaults to `","`).
	 */
	csvDelimiter?: string
	/**
	 * Abort signal to stop streaming early.
	 */
	signal?: AbortSignal
	/**
	 * Maximum number of valid {@link KAddressCorpusRow} items to yield.
	 */
	limit?: number
}

function isValidWGS84(lat: number | null | undefined, lon: number | null | undefined): boolean {
	return (
		typeof lat === "number" &&
		typeof lon === "number" &&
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
 * Builds the default sovereign K-Address source identifier (`k-address:<cc>`).
 *
 * @public
 */
export function kAddressSourceID(countryCode: string, customSource?: string | null): string {
	const cleaned = cleanKAddressText(customSource)

	if (cleaned) return cleaned

	return `k-address:${countryCode.trim().toLowerCase()}`
}

/**
 * Projects one {@link KAddressInput} into Mailwoman's geocoded {@link AddressRecord}.
 *
 * Returns `null` when valid WGS 84 coordinates, a thoroughfare or object name,
 * or a building or legacy designator is absent.
 * Enforces {@link assertSovereignBuildTier}.
 *
 * @public
 */
export function kAddressToAddressRecord(input: KAddressInput): AddressRecord | null {
	const country = input.country.trim().toUpperCase()
	const tier = input.tier ?? K_ADDRESS_DEFAULT_TIER

	assertSovereignBuildTier({
		country,
		tier,
		licenseExpression: input.licenseExpression,
		hasElectedShippedLicense: input.hasElectedShippedLicense,
	})

	if (!isValidWGS84(input.lat, input.lon)) return null

	const roadRaw = cleanKAddressText(input.roadName) ?? cleanKAddressText(input.objectAddressName)

	const buildingNumber = formatKAddressBuildingNumber(
		cleanKAddressText(input.buildingMainNumber) ?? "",
		cleanKAddressText(input.buildingSubNumber)
	)

	const legacy = cleanKAddressText(input.legacyIdentifier)
	const rawNumber = buildingNumber || legacy

	if (!roadRaw || !rawNumber) return null

	const streetKey = normalizeStreetForKeyLocale(roadRaw, UND_STREET_LOCALE)
	const number = normalizeHouseNumberForKey(rawNumber, UND_STREET_LOCALE)

	if (!streetKey || !number) return null

	const postcode = normalizeKAddressPostcode(input.postcode, country)
	const { names, add } = collectAddressNames()

	add("dependent_locality", AddressNameForm.Written, cleanKAddressText(input.admin4))
	add("locality", AddressNameForm.Written, cleanKAddressText(input.admin3))
	add("subregion", AddressNameForm.Written, cleanKAddressText(input.admin2))
	add("region", AddressNameForm.Written, cleanKAddressText(input.admin1))

	const streetAliases: AddressStreetAlias[] = []
	const alternate = cleanKAddressText(input.alternateRoadName)

	if (alternate && alternate.toLowerCase() !== roadRaw.toLowerCase()) {
		streetAliases.push({
			name: alternate,
			status: AddressLifecycleStatus.Historical,
			supersededBy: roadRaw,
		})
	}

	if (legacy && buildingNumber && legacy.toLowerCase() !== roadRaw.toLowerCase()) {
		streetAliases.push({
			name: legacy,
			status: AddressLifecycleStatus.Historical,
			supersededBy: roadRaw,
		})
	}

	const recordID = cleanKAddressText(input.recordID)
	const lat = input.lat!
	const lon = input.lon!

	const sourceRecordID =
		recordID ??
		`${country.toLowerCase()}:${rawTextDiscriminator(`${roadRaw}|${number}|${postcode ?? ""}|${lat.toFixed(6)}|${lon.toFixed(6)}`)}`

	return {
		source: kAddressSourceID(country, input.source),
		sourceRecordID,
		country,
		subdivision: cleanKAddressText(input.subdivision),
		number,
		unit: cleanKAddressText(input.unit),
		streetRaw: roadRaw,
		streetKey,
		routeKey: canonicalizeRouteKey(streetKey),
		postcode,
		names,
		adminCode: cleanKAddressText(input.adminCode),
		lat,
		lon,
		placement: cleanKAddressText(input.placement) ?? (input.objectAddressName && !input.roadName ? "object" : null),
		authority: cleanKAddressText(input.authority),
		status: mapISO19160LifecycleStatus(input.status),
		...(streetAliases.length ? { streetAliases } : {}),
	}
}

function fallbackSingleLine(parts: ReadonlyArray<string | null | undefined>): string {
	return parts.filter((part): part is string => Boolean(part?.trim())).join(", ")
}

/**
 * Projects one {@link KAddressInput} into a dual-regime {@link KAddressCorpusRow}.
 *
 * Accepts both geocoded records (attaching `addressRecord`) and text-only
 * register extracts (`addressRecord: null`).
 * Returns `null` when the input contains neither road-name, object-address, nor legacy addressing data.
 *
 * @public
 */
export function buildKAddressCorpusRow(input: KAddressInput): KAddressCorpusRow | null {
	const country = input.country.trim().toUpperCase()
	const tier = input.tier ?? K_ADDRESS_DEFAULT_TIER

	assertSovereignBuildTier({
		country,
		tier,
		licenseExpression: input.licenseExpression,
		hasElectedShippedLicense: input.hasElectedShippedLicense,
	})

	const roadName = cleanKAddressText(input.roadName)
	const objectName = cleanKAddressText(input.objectAddressName)

	const buildingNumber = formatKAddressBuildingNumber(
		cleanKAddressText(input.buildingMainNumber) ?? "",
		cleanKAddressText(input.buildingSubNumber)
	)

	const unit = cleanKAddressText(input.unit)
	const legacy = cleanKAddressText(input.legacyIdentifier)
	const nationalGridCode = normalizeKAddressGridCode(input.nationalGridCode)
	const postcode = normalizeKAddressPostcode(input.postcode, country)
	const admin1 = cleanKAddressText(input.admin1)
	const admin2 = cleanKAddressText(input.admin2)
	const admin3 = cleanKAddressText(input.admin3)
	const admin4 = cleanKAddressText(input.admin4)

	const hasKAddress = Boolean(roadName || objectName)
	const hasLegacy = Boolean(legacy)

	if (!hasKAddress && !hasLegacy) return null

	const houseNumber = buildingNumber || legacy

	const components: Record<string, string> = {
		...(objectName ? { venue: objectName } : {}),
		...(roadName ? { street: roadName } : {}),
		...(houseNumber ? { house_number: houseNumber } : {}),
		...(unit ? { unit } : {}),
		...(admin4 ? { dependent_locality: admin4 } : {}),
		...(admin3 ? { locality: admin3 } : {}),
		...(admin2 ? { subregion: admin2 } : {}),
		...(admin1 ? { region: admin1 } : {}),
		...(postcode ? { postcode } : {}),
	}

	const convention = kAddressConventionFor(country)

	const rawKAddress = hasKAddress
		? (convention
				? formatDualRegimeAddress(
						{
							...(objectName ? { venue: objectName } : {}),
							...(roadName ? { street: roadName } : {}),
							...(buildingNumber ? { house_number: buildingNumber } : {}),
							...(unit ? { unit } : {}),
							...(admin4 ? { dependent_locality: admin4 } : {}),
							...(admin3 ? { locality: admin3 } : {}),
							...(admin2 ? { subregion: admin2 } : {}),
							...(admin1 ? { region: admin1 } : {}),
							...(postcode ? { postcode } : {}),
						},
						country,
						{ regime: AddressingRegime.KAddress, singleLine: true }
					)
				: fallbackSingleLine([
						objectName,
						roadName && buildingNumber ? `${roadName} ${buildingNumber}` : (roadName ?? buildingNumber),
						unit,
						admin4,
						postcode && admin3 ? `${postcode} ${admin3}` : (admin3 ?? postcode),
						admin2,
						admin1,
					])) || null
		: null

	const rawLegacy = hasLegacy
		? (convention
				? formatDualRegimeAddress(
						{
							...(objectName ? { venue: objectName } : {}),
							house_number: legacy!,
							...(unit ? { unit } : {}),
							...(roadName ? { street: roadName } : {}),
							...(admin4 ? { dependent_locality: admin4 } : {}),
							...(admin3 ? { locality: admin3 } : {}),
							...(admin2 ? { subregion: admin2 } : {}),
							...(admin1 ? { region: admin1 } : {}),
							...(postcode ? { postcode } : {}),
						},
						country,
						{ regime: AddressingRegime.Legacy, singleLine: true }
					)
				: fallbackSingleLine([legacy, roadName, admin4, admin3, admin2, admin1, postcode])) || null
		: null

	const regime: KAddressRecordRegime = hasKAddress && hasLegacy ? "dual" : hasKAddress ? "k-address" : "legacy"
	const addressRecord = kAddressToAddressRecord(input)
	const recordID = cleanKAddressText(input.recordID)

	const sourceRecordID =
		addressRecord?.sourceRecordID ??
		recordID ??
		`${country.toLowerCase()}:${rawTextDiscriminator(`${rawKAddress ?? ""}|${rawLegacy ?? ""}|${nationalGridCode ?? ""}`)}`

	return {
		source: kAddressSourceID(country, input.source),
		sourceRecordID,
		country,
		tier,
		regime,
		rawKAddress,
		rawLegacy,
		nationalGridCode,
		components,
		addressRecord,
	}
}

function pickField(props: Record<string, unknown>, keys: readonly string[]): string | null {
	for (const key of keys) {
		const direct = cleanKAddressText(props[key])

		if (direct) return direct
	}

	const lower = new Map<string, unknown>()

	for (const [key, value] of Object.entries(props)) {
		lower.set(key.toLowerCase(), value)
	}

	for (const key of keys) {
		const hit = cleanKAddressText(lower.get(key.toLowerCase()))

		if (hit) return hit
	}

	return null
}

function parseCoordinate(raw: string | null): number | null {
	if (!raw) return null

	const parsed = Number(raw.replace(",", "."))

	return Number.isFinite(parsed) ? parsed : null
}

/**
 * Maps one ISO 19160-1 / K-Address CSV row object into a normalized {@link KAddressInput}.
 *
 * Supports common international K-Address and ISO 19160-1 column spellings across `BW`,
 * `ET`, `KG`, `MN`, `TZ`, and `UZ`.
 *
 * @public
 */
export function kAddressInputFromCSV(row: Record<string, string>, defaults: KAddressRowDefaults): KAddressInput {
	const country = pickField(row, ["country", "country_code", "iso2"]) ?? defaults.country

	return {
		country,
		subdivision: pickField(row, ["subdivision", "iso3166_2"]),
		recordID: pickField(row, ["address_id", "addressId", "local_id", "localId", "record_id", "id"]),
		roadName: pickField(row, ["road_name", "roadName", "thoroughfare", "street", "street_name"]),
		alternateRoadName: pickField(row, ["alternate_road_name", "alt_road_name", "former_street", "alias"]),
		buildingMainNumber: pickField(row, [
			"building_main_no",
			"building_main_number",
			"main_no",
			"house_number",
			"designator",
		]),
		buildingSubNumber: pickField(row, ["building_sub_no", "building_sub_number", "sub_no"]),
		unit: pickField(row, ["unit", "sub_unit", "door", "apartment", "toot", "xonadon"]),
		objectAddressName: pickField(row, ["object_name", "object_address", "facility_name", "venue"]),
		legacyIdentifier: pickField(row, [
			"legacy_id",
			"legacy_address",
			"plot_no",
			"plot_number",
			"woreda_kebele",
			"khoroolol",
			"mahalla",
			"microdistrict",
		]),
		nationalGridCode: pickField(row, ["national_grid_code", "grid_code", "state_point_code", "plus_code"]),
		admin1: pickField(row, ["admin1", "region", "province", "aimag", "mkoa", "viloyat", "oblast"]),
		admin2: pickField(row, ["admin2", "subregion", "district", "duureg", "sum", "wilaya", "tuman", "sub_city"]),
		admin3: pickField(row, ["admin3", "locality", "city", "town", "ward", "shahar"]),
		admin4: pickField(row, ["admin4", "dependent_locality", "khoroo", "bagh", "kebele", "woreda", "neighborhood"]),
		postcode: pickField(row, ["postcode", "post_code", "postal_code", "zip_code", "zipcode"]),
		adminCode: pickField(row, ["admin_code", "adminCode", "municipality_code"]),
		lat: parseCoordinate(pickField(row, ["lat", "latitude", "y", "wgs84_lat"])),
		lon: parseCoordinate(pickField(row, ["lon", "lng", "longitude", "x", "wgs84_lon"])),
		placement: pickField(row, ["placement", "specification", "geometry_specification"]),
		authority: pickField(row, ["authority", "assigning_authority"]) ?? defaults.authority ?? null,
		status: pickField(row, ["status", "lifecycle_status"]),
		tier: defaults.tier ?? K_ADDRESS_DEFAULT_TIER,
		licenseExpression: defaults.licenseExpression ?? null,
		hasElectedShippedLicense: defaults.hasElectedShippedLicense,
		source: defaults.source ?? null,
	}
}

/**
 * Parses a GeoJSON FeatureCollection or single Feature of ISO 19160-1 / K-Address
 * points into {@link KAddressCorpusRow} items.
 *
 * @public
 */
export function* parseKAddressGeoJSON(geojson: unknown, defaults: KAddressRowDefaults): Generator<KAddressCorpusRow> {
	if (!geojson || typeof geojson !== "object") return

	const root = geojson as { type?: unknown; features?: unknown[] }

	const features: unknown[] =
		root.type === "FeatureCollection" && Array.isArray(root.features)
			? root.features
			: root.type === "Feature"
				? [root]
				: []

	for (const item of features) {
		if (!item || typeof item !== "object") continue

		const feature = item as {
			id?: unknown
			geometry?: { type?: unknown; coordinates?: unknown } | null
			properties?: Record<string, unknown> | null
		}

		let lat: number | null = null
		let lon: number | null = null

		if (feature.geometry?.type === "Point" && Array.isArray(feature.geometry.coordinates)) {
			const [x, y] = feature.geometry.coordinates as [unknown, unknown]

			if (typeof x === "number" && typeof y === "number") {
				lon = x
				lat = y
			}
		}

		const stringProps: Record<string, string> = {}

		for (const [key, value] of Object.entries(feature.properties ?? {})) {
			if (typeof value === "string" || typeof value === "number") {
				stringProps[key] = String(value)
			}
		}

		if (feature.id != null && !stringProps["id"]) {
			stringProps["id"] = String(feature.id)
		}

		const input = kAddressInputFromCSV(stringProps, defaults)

		if (lat != null && lon != null) {
			input.lat = lat
			input.lon = lon
		}

		const row = buildKAddressCorpusRow(input)

		if (row) {
			yield row
		}
	}
}

function inferKAddressFormat(pathText: string): KAddressFormat {
	const lower = pathText.toLowerCase()

	return lower.endsWith(".geojson") || lower.endsWith(".json") ? KAddressFormat.GeoJSON : KAddressFormat.CSV
}

/**
 * Streams ISO 19160-1 / K-Address records from a local CSV or GeoJSON extract.
 *
 * @public
 */
export async function* readKAddressRecords(
	inputPath: PathBuilderLike,
	options: KAddressStreamOptions
): AsyncGenerator<KAddressCorpusRow> {
	const format = options.format ?? inferKAddressFormat(String(inputPath))
	let yielded = 0

	if (format === KAddressFormat.CSV) {
		const rows = CSVSpliterator.fromAsync(inputPath.toString(), {
			normalizeKeys: false,
			...(options.csvDelimiter ? { columnDelimiter: options.csvDelimiter } : {}),
		})

		for await (const rawRow of rows as AsyncIterable<Record<string, string>>) {
			if (options.signal?.aborted) return

			if (typeof options.limit === "number" && yielded >= options.limit) return

			const record = buildKAddressCorpusRow(kAddressInputFromCSV(rawRow, options))

			if (!record) continue

			yield record
			yielded += 1
		}

		return
	}

	const text = await readLocalTextFile(inputPath)

	for (const record of parseKAddressGeoJSON(parseJSONStrict<unknown>(text), options)) {
		if (options.signal?.aborted) return

		if (typeof options.limit === "number" && yielded >= options.limit) return

		yield record
		yielded += 1
	}
}
