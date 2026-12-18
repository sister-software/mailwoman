// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `in-nhp-hospital-directory`: the Ministry of Health and Family Welfare's National
 *   Health Portal Hospital Directory (`hospital_directory.csv`), reserved by choice
 *   for evaluation only (`in-health-1` in `data/source-resolutions.json`).
 *
 *   Each institutional hospital row is filtered to urban cities (WOF `locality` with
 *   population >= 100,000), cross-checked against its India Post PIN centroid within 40 km
 *   (and against its published coordinate within 40 km whenever `Location_Coordinates` is populated),
 *   and segmented through {@linkcode segmentINStreetLine}.
 *   Personal and facility-contact columns (`Hospital_Name`, `Nodal_Person_Info`,
 *   telephone, email) are never read.
 *
 *   ## License
 *
 *   Published on Open Government Data Platform India (`data.gov.in`) under Government Open
 *   Data License – India (GODL-India, The Gazette of India: Extraordinary, Part I—Section 1,
 *   No. 42, 2017-02-13, `packages/corpus/data/licenses/in-godl-india-2017.md`).
 */

import { IN_STATE_ABBREVIATIONS, resolveINCityAlias, resolveINStateName } from "@mailwoman/codex/in"
import { foldName } from "@mailwoman/codex/names/normalize"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder, PathBuilderLike } from "path-ts"
import { CSVSpliterator } from "spliterator"

import {
	type EvaluationRecordReading,
	type EvaluationSource,
	evaluationSourceRead,
	fetchEvaluationFile,
	readEvaluationFetch,
} from "#evaluation/source"
import { segmentINStreetLine } from "#in/street-line/segment"

/**
 * The data.gov.in catalog page for the National Health Portal Hospital Directory.
 */
export const IN_NHP_HOSPITAL_DIRECTORY_URL = "https://www.data.gov.in/catalog/hospital-directory-national-health-portal"

/**
 * The CSV file stored under `<sources-root>/in-nhp-hospital-directory/`.
 */
export const IN_NHP_HOSPITAL_DIRECTORY_FILENAME = "hospital_directory.csv"

/**
 * Minimum WOF locality population required to treat a town or district as an urban city.
 */
const MIN_URBAN_POPULATION = 100_000

/**
 * Maximum distance in kilometers between a matched urban city centroid and either
 * the row's PIN centroid or the hospital's published coordinate.
 */
const MAX_CITY_DISTANCE_KM = 40

/**
 * A valid six-digit Indian PIN code.
 */
const INDIAN_PIN = /^[1-8]\d{5}$/u

/**
 * A comma-separated `latitude, longitude` coordinate string.
 */
const COORDINATE_PAIR = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/u

/**
 * Canonical Indian state and union territory names indexed by folded form.
 */
const CANONICAL_IN_STATES: ReadonlyMap<string, string> = new Map(
	Object.values(IN_STATE_ABBREVIATIONS).map((name) => [foldName(name), name])
)

/**
 * Indian district and legacy municipal names mapped to their served city's folded WOF name.
 */
export const IN_NHP_DISTRICT_CITY_ALIASES: ReadonlyMap<string, string> = new Map([
	["allahabad", "prayagraj"],
	["bangalore", "bengaluru"],
	["bangalore urban", "bengaluru"],
	["bengaluru urban", "bengaluru"],
	["calicut", "kozhikode"],
	["central delhi", "new delhi"],
	["dakshina kannada", "mangaluru"],
	["east delhi", "new delhi"],
	["ernakulam", "kochi"],
	["gautam buddha nagar", "noida"],
	["gurgaon", "gurugram"],
	["howrah", "haora"],
	["kamrup metropolitan", "guwahati"],
	["kanchipuram", "chennai"],
	["khordha", "bhubaneswar"],
	["kozhikode", "kozhikode"],
	["mangalore", "mangaluru"],
	["medchal malkajgiri", "hyderabad"],
	["mumbai city", "mumbai"],
	["mumbai suburban", "mumbai"],
	["mysore", "mysuru"],
	["new delhi", "new delhi"],
	["north 24 parganas", "kolkata"],
	["north delhi", "new delhi"],
	["north east delhi", "new delhi"],
	["north west delhi", "new delhi"],
	["pondicherry", "puducherry"],
	["ranga reddy", "hyderabad"],
	["rangareddy", "hyderabad"],
	["shahdara", "new delhi"],
	["south 24 parganas", "kolkata"],
	["south delhi", "new delhi"],
	["south east delhi", "new delhi"],
	["south west delhi", "new delhi"],
	["thiruvananthapuram", "thiruvananthapuram"],
	["tiruvallur", "chennai"],
	["trivandrum", "thiruvananthapuram"],
	["visakhapatnam", "visakhapatnam"],
	["vizag", "visakhapatnam"],
	["west delhi", "new delhi"],
])

/**
 * One WOF urban locality reference point used to validate hospital town/district assignments.
 */
export interface INUrbanCityPoint {
	name: string
	latitude: number
	longitude: number
}

/**
 * Spatial reference tables used to validate urban city and PIN proximity for NHP rows.
 */
export interface INUrbanReference {
	citiesByKey: ReadonlyMap<string, readonly INUrbanCityPoint[]>
	pinCentroids: ReadonlyMap<string, { latitude: number; longitude: number }>
}

/**
 * One raw CSV record from `hospital_directory.csv`.
 */
export interface NHPHospitalCSVRow {
	Sr_No?: string
	Location_Coordinates?: string
	Address_Original_First_Line?: string
	State?: string
	District?: string
	Town?: string
	Pincode?: string
}

/**
 * Normalizes an Indian state or union territory name to its canonical form, or `null` when unknown.
 */
export function normalizeINState(raw: string): string | null {
	const trimmed = raw.trim()

	if (!trimmed || trimmed === "0") return null

	const aliased = resolveINStateName(trimmed)

	if (aliased) return aliased

	return CANONICAL_IN_STATES.get(foldName(trimmed)) ?? null
}

/**
 * Loads India's WOF urban localities (`population >= 100,000`) from `candidate.db`
 * and India Post PIN centroids from `postalcode-in-indiapost.db`.
 *
 * @throws When either database is absent on the host.
 */
export async function loadINUrbanReference(options?: {
	candidateDBPath?: PathBuilderLike
	indiaPostDBPath?: PathBuilderLike
}): Promise<INUrbanReference> {
	const candidatePath = options?.candidateDBPath ?? wofDatabasePath("candidate.db")
	const indiaPostPath = options?.indiaPostDBPath ?? wofDatabasePath("postalcode-in-indiapost.db")

	if (!(await pathExists(candidatePath))) {
		throw new Error(`in-nhp-hospital-directory: candidate database is missing at ${candidatePath}`)
	}

	if (!(await pathExists(indiaPostPath))) {
		throw new Error(`in-nhp-hospital-directory: India Post PIN database is missing at ${indiaPostPath}`)
	}

	const citiesByKey = new Map<string, INUrbanCityPoint[]>()

	{
		using db = new DatabaseClient<CandidateDatabase>(candidatePath, { readOnly: true })

		const rows = await db
			.selectFrom("candidate as c")
			.innerJoin("country_codes as cc", "cc.id", "c.country_id")
			.innerJoin("placetype_codes as pc", "pc.id", "c.placetype_id")
			.select(["c.name", "c.latitude", "c.longitude"])
			.where("cc.code", "=", "IN")
			.where("pc.placetype", "=", "locality")
			.where("c.is_primary", "=", 1)
			.where("c.population", ">=", MIN_URBAN_POPULATION)
			.execute()

		for (const row of rows) {
			if (!row.name || typeof row.latitude !== "number" || typeof row.longitude !== "number") continue

			const key = foldName(row.name)
			const list = citiesByKey.get(key) ?? []

			list.push({ name: row.name, latitude: row.latitude, longitude: row.longitude })
			citiesByKey.set(key, list)
		}
	}

	const pinCentroids = new Map<string, { latitude: number; longitude: number }>()

	{
		using db = new DatabaseClient<WOFDatabase>(indiaPostPath, { readOnly: true })

		const rows = await db.selectFrom("spr").select(["name", "latitude", "longitude"]).execute()

		for (const row of rows) {
			if (!row.name || typeof row.latitude !== "number" || typeof row.longitude !== "number") continue

			pinCentroids.set(row.name, { latitude: row.latitude, longitude: row.longitude })
		}
	}

	return { citiesByKey, pinCentroids }
}

/**
 * Matches an NHP hospital row to its urban city, PIN centroid, optional coordinate,
 * and segmented street line.
 */
export function readNHPHospitalRecord(row: NHPHospitalCSVRow, reference: INUrbanReference): EvaluationRecordReading {
	const id = (row.Sr_No ?? "").trim()

	if (!id) return { refused: "row:identifier-absent" }

	const postcode = (row.Pincode ?? "").replaceAll(/\s+/gu, "").trim()

	if (!INDIAN_PIN.test(postcode)) return { refused: "row:postcode-invalid" }

	const pinPoint = reference.pinCentroids.get(postcode)

	if (!pinPoint) return { refused: "row:postcode-unverified" }

	const region = normalizeINState(row.State ?? "")

	if (!region) return { refused: "row:region-unknown" }

	const rawTown = (row.Town ?? "").trim()
	const rawDistrict = (row.District ?? "").trim()
	const placeName = rawTown && rawTown !== "0" ? rawTown : rawDistrict

	if (!placeName || placeName === "0") return { refused: "row:locality-absent" }

	const folded = foldName(placeName)
	const resolvedAlias = IN_NHP_DISTRICT_CITY_ALIASES.get(folded) ?? foldName(resolveINCityAlias(placeName) ?? placeName)
	const candidates = reference.citiesByKey.get(resolvedAlias) ?? reference.citiesByKey.get(folded)

	if (!candidates?.length) return { refused: "row:non-urban-city" }

	let matchedCity: INUrbanCityPoint | null = null
	let bestPinDistance = Number.POSITIVE_INFINITY

	for (const candidate of candidates) {
		const distance = haversine(pinPoint.latitude, pinPoint.longitude, candidate.latitude, candidate.longitude, "km")

		if (distance <= MAX_CITY_DISTANCE_KM && distance < bestPinDistance) {
			bestPinDistance = distance
			matchedCity = candidate
		}
	}

	if (!matchedCity) return { refused: "row:pin-far-from-city" }

	const coordText = (row.Location_Coordinates ?? "").trim()
	const coordMatch = COORDINATE_PAIR.exec(coordText)

	if (coordMatch) {
		const latitude = Number(coordMatch[1])
		const longitude = Number(coordMatch[2])
		const coordDistance = haversine(latitude, longitude, matchedCity.latitude, matchedCity.longitude, "km")

		if (coordDistance > MAX_CITY_DISTANCE_KM) return { refused: "row:coord-far-from-city" }
	}

	const addressLine = (row.Address_Original_First_Line ?? "").trim()

	if (!addressLine || addressLine === "0") return { refused: "row:street-line-absent" }

	const segmented = segmentINStreetLine(addressLine, { locality: matchedCity.name, region })

	if ("refused" in segmented) return { refused: `street:${segmented.refused}` }

	const { omitted: _omitted, ...parts } = segmented

	if (parts.dependent_locality && foldName(parts.dependent_locality) === foldName(matchedCity.name)) {
		delete parts.dependent_locality
	}

	return {
		id,
		stratum: region,
		components: {
			...parts,
			locality: matchedCity.name,
			region,
			postcode,
		},
	}
}

/**
 * Streams every row of `hospital_directory.csv` at `csvPath` through {@linkcode readNHPHospitalRecord}.
 */
export async function* readNHPHospitalDirectory(
	csvPath: PathBuilderLike,
	reference: INUrbanReference
): AsyncGenerator<EvaluationRecordReading> {
	const text = await readLocalTextFile(csvPath)

	for (const row of CSVSpliterator.from<NHPHospitalCSVRow>(text, { header: true, normalizeKeys: false })) {
		yield readNHPHospitalRecord(row, reference)
	}
}

/**
 * India's choice-reserved evaluation source, the National Health Portal Hospital Directory.
 */
export const inNHPHospitalDirectorySource: EvaluationSource = {
	id: "in-nhp-hospital-directory",
	country: "IN",
	publisher: "Ministry of Health and Family Welfare",
	attribution:
		"Ministry of Health and Family Welfare, Government of India, National Health Portal Hospital Directory (data.gov.in), published under Government Open Data License – India",
	license: "Government Open Data License – India (GODL-India)",
	registerSource: "in-health-1",

	fetch: (directory, report) =>
		fetchEvaluationFile(directory, IN_NHP_HOSPITAL_DIRECTORY_URL, IN_NHP_HOSPITAL_DIRECTORY_FILENAME, report),

	async read(directory: PathBuilder) {
		const fetched = await readEvaluationFetch(directory)
		const reference = await loadINUrbanReference()

		return evaluationSourceRead(
			`NHP Hospital Directory (fetched ${fetched.downloaded_at.slice(0, 10)})`,
			readNHPHospitalDirectory(directory(IN_NHP_HOSPITAL_DIRECTORY_FILENAME), reference)
		)
	},
}
