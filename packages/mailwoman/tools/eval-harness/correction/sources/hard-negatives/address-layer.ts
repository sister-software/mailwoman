// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-ODbL keyed address-layer discovery, sampling, and SQLite verification queries.
 */

import { databaseRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { isOpenStreetMapSource } from "@mailwoman/core/geocode"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { LicensePolicy, licenseVerdict } from "@mailwoman/license/policy"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { canonicalStreetKey } from "@mailwoman/resolver-wof-sqlite/labels/street/canonical"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"

/**
 * One installed regional keyed address database pair (`lookup.db` and `detail.db`).
 */
export interface AddressLayerDBHandle {
	regionKey: string
	country: string
	subdivision: string | null
	lookupPath: string
	detailPath: string
}

/**
 * One verified zero-ODbL street sampled from an installed keyed address layer.
 */
export interface SeedStreetRecord {
	regionKey: string
	country: string
	subdivision: string | null
	postcode: string
	postcodeScope: string
	locality: string
	localityScope: string
	streetRaw: string
	streetKey: string
	sampleNumber: string
}

/**
 * One postcode or locality scope where at least two thoroughfare classes share one bare core.
 */
export interface CompetingThoroughfareScope {
	readonly scopeKind: "postcode" | "locality"
	readonly scope: string
	readonly core: string
	readonly classes: readonly string[]
	readonly sampleNumber: string
	readonly seed: SeedStreetRecord
}

interface AddressIndexDoc {
	countries?: Record<string, { version?: string; manifest?: string }>
}

interface AddressManifestDoc {
	country?: string
	version?: string
	regions?: Array<{
		region?: string
		subdivision?: string | null
		records?: number
		lookup?: { path?: string }
		detail?: { path?: string }
	}>
}

interface AddressNameEntry {
	level?: string
	form?: string
	value?: string
}

interface AddressDetailRow {
	source_id: number
	number: string
	street_raw: string
	postcode: string | null
	names: string
}

interface SourceRow {
	source_id: number
	name: string
	license: string | null
}

/**
 * Upper bound on sampled numeric house numbers so outlier parcel IDs do not skew offsets.
 */
const MAX_SAMPLED_HOUSE_NUMBER = 500_000

/**
 * Maximum number of US state address regions sampled per run to keep generation bounded.
 */
const MAX_SAMPLED_COUNTRY_REGIONS = 12

const PRIORITY_US_REGIONS = new Set([
	"us-wa",
	"us-ca",
	"us-tx",
	"us-ny",
	"us-fl",
	"us-il",
	"us-ma",
	"us-co",
	"us-or",
	"us-va",
	"us-oh",
	"us-nc",
])

function isSourceZeroODbL(row: SourceRow): boolean {
	if (isOpenStreetMapSource(row.name)) return false

	if (/odbl|openstreetmap|\bosm\b/iu.test(row.name)) return false

	const license = row.license?.trim() ?? ""

	if (!license.length) return true

	const verdict = licenseVerdict(license, LicensePolicy.ShareAlikeFree)

	return verdict.refusal == null && !verdict.mentionsShareAlike
}

function parseLocalityAndRegion(
	namesJSON: string,
	subdivision: string | null
): { locality: string | null; region: string | null } {
	let locality: string | null = null
	let regionFromNames: string | null = null

	const parsed = tryParsingJSON<AddressNameEntry[]>(namesJSON)

	if (Array.isArray(parsed)) {
		for (const entry of parsed) {
			if (!entry?.value?.trim()) continue

			if (entry.level === "locality" && (locality == null || entry.form === "postal" || entry.form === "written")) {
				locality = entry.value.trim()
			} else if (entry.level === "region" && regionFromNames == null) {
				regionFromNames = entry.value.trim()
			}
		}
	}

	const fallbackRegion = subdivision?.includes("-") ? (subdivision.split("-")[1] ?? null) : null

	return { locality, region: regionFromNames ?? fallbackRegion }
}

function readAllowedSourceIDs(lookupDB: DatabaseClient<Record<string, never>>): Set<number> {
	const sourceRows: SourceRow[] = lookupDB
		.prepare("SELECT source_id, name, license FROM source")
		.all()
		.map((raw) => ({
			source_id: Number(raw.source_id),
			name: String(raw.name ?? ""),
			license: typeof raw.license === "string" ? raw.license : null,
		}))

	return new Set(sourceRows.filter(isSourceZeroODbL).map((row) => row.source_id))
}

/**
 * Verifies that `candidateNumber` is absent for `streetKey` across postcode, locality, and region tables.
 */
export function verifyHouseNumberAbsent(
	lookupDB: DatabaseClient<Record<string, never>>,
	postcodeScope: string,
	localityScope: string,
	streetKey: string,
	candidateNumber: string
): boolean {
	const inPostcode = lookupDB
		.prepare("SELECT 1 FROM key_postcode WHERE scope = ? AND street = ? AND number = ? LIMIT 1")
		.get(postcodeScope, streetKey, candidateNumber)

	if (inPostcode != null) return false

	if (localityScope.length) {
		const inLocality = lookupDB
			.prepare("SELECT 1 FROM key_locality WHERE scope = ? AND street = ? AND number = ? LIMIT 1")
			.get(localityScope, streetKey, candidateNumber)

		if (inLocality != null) return false
	}

	const inRegion = lookupDB
		.prepare("SELECT 1 FROM key_region WHERE street = ? AND number = ? LIMIT 1")
		.get(streetKey, candidateNumber)

	return inRegion == null
}

/**
 * Verifies that `streetKey` is absent across direct, alias, and regional lookup tables.
 */
export function verifyStreetAbsentInScope(
	lookupDB: DatabaseClient<Record<string, never>>,
	postcodeScope: string,
	localityScope: string,
	streetKey: string
): boolean {
	const directPostcode = lookupDB
		.prepare("SELECT 1 FROM street_postcode WHERE scope = ? AND street = ? LIMIT 1")
		.get(postcodeScope, streetKey)

	if (directPostcode != null) return false

	const aliasPostcode = lookupDB
		.prepare("SELECT 1 FROM street_alias_postcode WHERE scope = ? AND (street = ? OR street_canon = ?) LIMIT 1")
		.get(postcodeScope, streetKey, streetKey)

	if (aliasPostcode != null) return false

	if (localityScope.length) {
		const directLocality = lookupDB
			.prepare("SELECT 1 FROM street_locality WHERE scope = ? AND street = ? LIMIT 1")
			.get(localityScope, streetKey)

		if (directLocality != null) return false

		const aliasLocality = lookupDB
			.prepare("SELECT 1 FROM street_alias_locality WHERE scope = ? AND (street = ? OR street_canon = ?) LIMIT 1")
			.get(localityScope, streetKey, streetKey)

		if (aliasLocality != null) return false
	}

	const inRegion = lookupDB.prepare("SELECT 1 FROM key_region WHERE street = ? LIMIT 1").get(streetKey)

	return inRegion == null
}

/**
 * Verifies that no address row in `lookupDB` shares both `postcodeScope` and `localityScope`.
 */
export function verifyPostcodeLocalityDisjointInLookup(
	lookupDB: DatabaseClient<Record<string, never>>,
	postcodeScope: string,
	localityScope: string
): boolean {
	if (!postcodeScope.length || !localityScope.length) return false

	const overlap = lookupDB
		.prepare(
			"SELECT 1 FROM key_postcode kp " +
				"JOIN key_locality kl ON kp.address_id = kl.address_id " +
				"WHERE kp.scope = ? AND kl.scope = ? LIMIT 1"
		)
		.get(postcodeScope, localityScope)

	return overlap == null
}

/**
 * Finds the largest bounded numeric house number on `streetKey` inside `postcodeScope`.
 */
export function findMaxNumericHouseNumber(
	lookupDB: DatabaseClient<Record<string, never>>,
	postcodeScope: string,
	streetKey: string
): number {
	const rows = lookupDB
		.prepare("SELECT number FROM key_postcode WHERE scope = ? AND street = ? LIMIT 250")
		.all(postcodeScope, streetKey) as Array<{ number: string }>

	let maxNum = 0

	for (const row of rows) {
		const match = /^\d+/u.exec(row.number.trim())

		if (!match) continue

		const parsed = Number.parseInt(match[0], 10)

		if (Number.isFinite(parsed) && parsed > maxNum && parsed < MAX_SAMPLED_HOUSE_NUMBER) {
			maxNum = parsed
		}
	}

	return maxNum
}

/**
 * Discovers installed keyed address layer handles under `$MAILWOMAN_DATA_ROOT/db/addresses`.
 */
export async function discoverAddressLayerHandles(dataRoot: PathBuilder): Promise<AddressLayerDBHandle[]> {
	const dbRoot = databaseRootPath(dataRoot)
	const indexPath = dbRoot("addresses", "index.json")

	if (!(await pathExists(indexPath))) return []

	const indexDoc = await readLocalJSONFile<AddressIndexDoc>(indexPath)
	const handles: AddressLayerDBHandle[] = []

	for (const [cc, entry] of Object.entries(indexDoc.countries ?? {}).toSorted(([a], [b]) => a.localeCompare(b))) {
		if (!entry.manifest) continue

		const manifestPath = dbRoot(entry.manifest)

		if (!(await pathExists(manifestPath))) continue

		const manifest = await readLocalJSONFile<AddressManifestDoc>(manifestPath)
		const upperCC = (manifest.country ?? cc).toUpperCase()
		const regions = manifest.regions ?? []

		const selectedRegions =
			regions.length > MAX_SAMPLED_COUNTRY_REGIONS
				? regions
						.filter((r) => r.region != null && PRIORITY_US_REGIONS.has(r.region.toLowerCase()))
						.concat(regions.filter((r) => r.region != null && !PRIORITY_US_REGIONS.has(r.region.toLowerCase())))
						.slice(0, MAX_SAMPLED_COUNTRY_REGIONS)
				: regions

		for (const region of selectedRegions) {
			if (!region.lookup?.path || !region.detail?.path) continue

			const lookupPath = dbRoot(region.lookup.path)
			const detailPath = dbRoot(region.detail.path)

			if (!(await pathExists(lookupPath)) || !(await pathExists(detailPath))) continue

			handles.push({
				regionKey: (region.region ?? upperCC).toLowerCase(),
				country: upperCC,
				subdivision: region.subdivision ?? null,
				lookupPath: lookupPath.toString(),
				detailPath: detailPath.toString(),
			})
		}
	}

	return handles
}

/**
 * Samples distinct zero-ODbL streets from one regional keyed address database pair.
 */
export function sampleSeedStreets(handle: AddressLayerDBHandle, limit: number): SeedStreetRecord[] {
	using lookupDB = new DatabaseClient<Record<string, never>>(handle.lookupPath, { readOnly: true })
	using detailDB = new DatabaseClient<Record<string, never>>(handle.detailPath, { readOnly: true })

	const allowedSourceIDs = readAllowedSourceIDs(lookupDB)

	if (!allowedSourceIDs.size) return []

	// country-branch: Japanese and Taiwanese street names and 3-digit postcodes are shorter.
	const isCJKRegister = handle.country === "JP" || handle.country === "TW"
	const minPostcodeLength = isCJKRegister ? 3 : 4
	const minStreetLength = isCJKRegister ? 2 : 4

	const rows: AddressDetailRow[] = detailDB
		.prepare(
			"SELECT source_id, number, street_raw, postcode, names FROM address " +
				"WHERE postcode IS NOT NULL AND length(trim(postcode)) >= ? " +
				"AND street_raw IS NOT NULL AND length(trim(street_raw)) >= ? " +
				"AND number IS NOT NULL AND length(trim(number)) >= 1 " +
				"LIMIT ?"
		)
		.all(minPostcodeLength, minStreetLength, limit * 18)
		.map((raw) => ({
			source_id: Number(raw.source_id),
			number: String(raw.number ?? ""),
			street_raw: String(raw.street_raw ?? ""),
			postcode: typeof raw.postcode === "string" ? raw.postcode : null,
			names: String(raw.names ?? "[]"),
		}))

	const records: SeedStreetRecord[] = []
	const seenStreets = new Set<string>()
	const houseNumberRe = isCJKRegister ? /^\d{1,5}(?:-\d{1,4}){0,2}$/u : /^\d{1,5}$/u

	for (const row of rows) {
		if (records.length >= limit) break

		if (!allowedSourceIDs.has(row.source_id)) continue

		const postcode = row.postcode?.trim() ?? ""
		const streetRaw = row.street_raw.trim()
		const sampleNumber = row.number.trim()

		if (!postcode.length || !streetRaw.length || !houseNumberRe.test(sampleNumber)) continue

		const { locality, region } = parseLocalityAndRegion(row.names, handle.subdivision)

		if (!locality || locality.length < 2) continue

		const postcodeScope = addressPostcodeKey(handle.country, postcode) || foldKeyText(postcode).replaceAll(" ", "")
		const localityScope = normalizeLocalityForKey(locality) || foldKeyText(locality)
		const streetKey = foldKeyText(streetRaw)

		if (!postcodeScope.length || !streetKey.length) continue

		const dedupeKey = `${postcodeScope}|${streetKey}`

		if (seenStreets.has(dedupeKey)) continue

		const existsInLookup = lookupDB
			.prepare("SELECT 1 FROM street_postcode WHERE scope = ? AND street = ? LIMIT 1")
			.get(postcodeScope, streetKey)

		if (existsInLookup == null) continue

		seenStreets.add(dedupeKey)

		records.push({
			regionKey: handle.regionKey,
			country: handle.country,
			subdivision: region ?? handle.subdivision,
			postcode,
			postcodeScope,
			locality,
			localityScope,
			streetRaw,
			streetKey,
			sampleNumber,
		})
	}

	return records
}

/**
 * Finds postcode or locality scopes containing at least two thoroughfare classes sharing one bare core.
 */
export function findCompetingThoroughfareScopes(
	lookupDB: DatabaseClient<Record<string, never>>,
	country: string,
	seeds: readonly SeedStreetRecord[],
	limit: number
): CompetingThoroughfareScope[] {
	const allowedSourceIDs = readAllowedSourceIDs(lookupDB)

	if (!allowedSourceIDs.size) return []

	const locale = streetLocaleForCountry(country)
	const results: CompetingThoroughfareScope[] = []
	const seenCoreScopes = new Set<string>()

	const inspectScopeTable = (
		scopeKind: "postcode" | "locality",
		streetTable: "street_postcode" | "street_locality",
		keyTable: "key_postcode" | "key_locality",
		seedByScope: ReadonlyMap<string, SeedStreetRecord>
	): void => {
		for (const [scope, seed] of seedByScope) {
			if (results.length >= limit) break

			const streetRows = lookupDB
				.prepare(`SELECT street FROM ${streetTable} WHERE scope = ? LIMIT 500`)
				.all(scope) as Array<{ street: string }>

			const byCore = new Map<string, { classes: Set<string>; streets: string[] }>()

			for (const row of streetRows) {
				const street = row.street.trim()

				if (!street.length) continue

				const parsed = canonicalStreetKey(street, locale)

				if (parsed.thoroughfareClass == null || parsed.core.length < 2) continue

				const keyRows = lookupDB
					.prepare(`SELECT number, source_id FROM ${keyTable} WHERE scope = ? AND street = ? LIMIT 10`)
					.all(scope, street) as Array<{ number: string; source_id: number }>

				if (!keyRows.some((kr) => allowedSourceIDs.has(Number(kr.source_id)))) continue

				const entry = byCore.get(parsed.core)

				if (entry != null) {
					entry.classes.add(parsed.thoroughfareClass)
					entry.streets.push(street)
				} else {
					byCore.set(parsed.core, {
						classes: new Set([parsed.thoroughfareClass]),
						streets: [street],
					})
				}
			}

			for (const [core, entry] of [...byCore.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
				if (results.length >= limit) break

				if (entry.classes.size < 2) continue

				const dedupeKey = `${seed.postcodeScope}|${core}`

				if (seenCoreScopes.has(dedupeKey)) continue

				const sampleStreet = entry.streets[0]!

				const numberRow = lookupDB
					.prepare(`SELECT number, source_id FROM ${keyTable} WHERE scope = ? AND street = ? LIMIT 20`)
					.all(scope, sampleStreet)
					.map((raw) => ({ number: String(raw.number ?? "").trim(), source_id: Number(raw.source_id) }))
					.find((kr) => allowedSourceIDs.has(kr.source_id) && kr.number.length > 0)

				seenCoreScopes.add(dedupeKey)

				results.push({
					scopeKind,
					scope,
					core,
					classes: [...entry.classes].toSorted(),
					sampleNumber: numberRow?.number ?? seed.sampleNumber,
					seed,
				})
			}
		}
	}

	const seedByPostcode = new Map<string, SeedStreetRecord>()
	const seedByLocality = new Map<string, SeedStreetRecord>()

	for (const seed of seeds) {
		if (!seedByPostcode.has(seed.postcodeScope)) {
			seedByPostcode.set(seed.postcodeScope, seed)
		}

		if (seed.localityScope.length && !seedByLocality.has(seed.localityScope)) {
			seedByLocality.set(seed.localityScope, seed)
		}
	}

	inspectScopeTable("postcode", "street_postcode", "key_postcode", seedByPostcode)

	if (results.length < limit) {
		inspectScopeTable("locality", "street_locality", "key_locality", seedByLocality)
	}

	return results
}
