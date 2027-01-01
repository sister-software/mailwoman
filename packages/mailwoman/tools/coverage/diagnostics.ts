// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Auxiliary per-country diagnostic signals for `jurisdictions-v3`.
 *
 * Reads postcode grain, POI and landmark totals, locale FSTs, local-script shares, and blockers.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import { type AddressSourceRegister, BackboneState } from "@mailwoman/source-register"
import { LicenseReviewState } from "@mailwoman/license/decision"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { type PathBuilderLike, resolvePathBuilder } from "path-ts"
import { Globerator } from "spliterator/node/fs"

/**
 * Spatial precision grain of a country's postcode catalog.
 */
export type PostcodeGrain = "unit" | "sub-district" | "area" | "none"

/**
 * Reason a jurisdiction lacks a permissive rooftop address register.
 */
export type DataBlocker = "none" | "data_residency" | "license_restricted" | "odbl_only" | "no_open_register"

/**
 * Blocker code paired with a concise explanation for hover cards and fallback strips.
 */
export interface CountryDataBlocker {
	blocker: DataBlocker
	note: string
}

/**
 * Per-country diagnostic signals collected from the local serving catalogs and source register.
 */
export interface JurisdictionDiagnosticSignals {
	postcodeGrain: Map<string, PostcodeGrain>
	poiCounts: Map<string, number>
	landmarkCounts: Map<string, number>
	localeFSTCountries: Set<string>
	osmRooftopCountries: Set<string>
	localScriptShare: Map<string, number>
	dataBlockers: Map<string, CountryDataBlocker>
}

interface POIRollupDatabase {
	poi_rollup_country_totals: { country: string; all_poi_count: number }
}

interface LandmarkDatabase {
	landmark_country: { qid: string; country: string }
}

interface CandidatePostcodeDatabase {
	candidate: { country_id: number; placetype_id: number; is_primary: number }
	country_codes: { id: number; code: string }
	placetype_codes: { id: number; placetype: string }
}

interface AdminScriptDatabase {
	spr: { id: number; country: string; placetype: string; is_current: number }
	place_population: { id: number; population: number }
	names: { id: number; name: string }
}

// country-branch: postcode precision grain differs by national postal-code design.
const KNOWN_POSTCODE_GRAIN: Readonly<Record<string, PostcodeGrain>> = {
	GB: "unit",
	NL: "unit",
	CA: "unit",
	SG: "unit",
	JP: "sub-district",
}

// country-branch: primary non-Latin script per country for WOF local-script audits.
const NON_LATIN_SCRIPT_BY_COUNTRY: Readonly<Record<string, RegExp>> = {
	AM: /\p{Script=Armenian}/u,
	BD: /\p{Script=Bengali}/u,
	BG: /\p{Script=Cyrillic}/u,
	BY: /\p{Script=Cyrillic}/u,
	CN: /\p{Script=Han}/u,
	EG: /\p{Script=Arabic}/u,
	ET: /\p{Script=Ethiopic}/u,
	GE: /\p{Script=Georgian}/u,
	GR: /\p{Script=Greek}/u,
	HK: /\p{Script=Han}/u,
	IL: /\p{Script=Hebrew}/u,
	IN: /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Oriya}]/u,
	IQ: /\p{Script=Arabic}/u,
	IR: /\p{Script=Arabic}/u,
	JO: /\p{Script=Arabic}/u,
	JP: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
	KG: /\p{Script=Cyrillic}/u,
	KH: /\p{Script=Khmer}/u,
	KP: /\p{Script=Hangul}/u,
	KR: /\p{Script=Hangul}/u,
	KZ: /\p{Script=Cyrillic}/u,
	LA: /\p{Script=Lao}/u,
	LB: /\p{Script=Arabic}/u,
	LK: /[\p{Script=Sinhala}\p{Script=Tamil}]/u,
	LY: /\p{Script=Arabic}/u,
	MA: /\p{Script=Arabic}/u,
	MK: /\p{Script=Cyrillic}/u,
	MM: /\p{Script=Myanmar}/u,
	MN: /\p{Script=Cyrillic}/u,
	MO: /\p{Script=Han}/u,
	NP: /\p{Script=Devanagari}/u,
	PK: /\p{Script=Arabic}/u,
	PS: /\p{Script=Arabic}/u,
	RS: /\p{Script=Cyrillic}/u,
	RU: /\p{Script=Cyrillic}/u,
	SA: /\p{Script=Arabic}/u,
	SD: /\p{Script=Arabic}/u,
	SY: /\p{Script=Arabic}/u,
	TH: /\p{Script=Thai}/u,
	TJ: /\p{Script=Cyrillic}/u,
	TN: /\p{Script=Arabic}/u,
	TW: /\p{Script=Han}/u,
	UA: /\p{Script=Cyrillic}/u,
	YE: /\p{Script=Arabic}/u,
}

async function readPOICounts(dataRoot: PathBuilderLike): Promise<Map<string, number>> {
	const out = new Map<string, number>()
	const dbPath = resolvePathBuilder(dataRoot, "db", "poi", "poi-rollups.db").toString()

	if (!(await pathExists(dbPath))) return out

	using db = new DatabaseClient<POIRollupDatabase>(dbPath, { readOnly: true })

	for (const row of allRows<{ country: string; all_poi_count: number }>(
		db.prepare("SELECT country, all_poi_count FROM poi_rollup_country_totals")
	)) {
		const cc = row.country.trim().toUpperCase()

		if (cc.length === 2) {
			out.set(cc, row.all_poi_count)
		}
	}

	return out
}

async function readLandmarkCounts(dataRoot: PathBuilderLike): Promise<Map<string, number>> {
	const out = new Map<string, number>()
	const dbPath = resolvePathBuilder(dataRoot, "db", "poi", "landmarks.db").toString()

	if (!(await pathExists(dbPath))) return out

	using db = new DatabaseClient<LandmarkDatabase>(dbPath, { readOnly: true })

	for (const row of allRows<{ country: string; cnt: number }>(
		db.prepare("SELECT country, COUNT(*) AS cnt FROM landmark_country GROUP BY country")
	)) {
		const cc = row.country.trim().toUpperCase()

		if (cc.length === 2) {
			out.set(cc, row.cnt)
		}
	}

	return out
}

async function readPostcodeGrain(dataRoot: PathBuilderLike): Promise<Map<string, PostcodeGrain>> {
	const out = new Map<string, PostcodeGrain>()
	const dbPath = resolvePathBuilder(dataRoot, "db", "wof", "candidate.db").toString()

	if (await pathExists(dbPath)) {
		using db = new DatabaseClient<CandidatePostcodeDatabase>(dbPath, { readOnly: true })

		for (const row of allRows<{ code: string | null }>(
			db.prepare(
				"SELECT DISTINCT cc.code FROM candidate c JOIN placetype_codes p ON p.id = c.placetype_id JOIN country_codes cc ON cc.id = c.country_id WHERE p.placetype = 'postalcode' AND c.is_primary = 1 AND cc.code IS NOT NULL"
			)
		)) {
			const cc = row.code?.trim().toUpperCase() ?? ""

			if (cc.length === 2) {
				out.set(cc, KNOWN_POSTCODE_GRAIN[cc] ?? "area")
			}
		}
	}

	for (const [cc, grain] of Object.entries(KNOWN_POSTCODE_GRAIN)) {
		if (!out.has(cc)) {
			out.set(cc, grain)
		}
	}

	return out
}

async function readLocaleFSTCountries(dataRoot: PathBuilderLike): Promise<Set<string>> {
	const out = new Set<string>()
	const dir = resolvePathBuilder(dataRoot, "db", "wof", "fst-per-locale").toString()

	if (!(await pathExists(dir))) return out

	const files = await Globerator.from("fst-*.bin", { cwd: dir, absolute: false }).toArray()

	for (const file of files) {
		const match = /^fst-[a-z]{2}-([a-z]{2})\.bin$/iu.exec(file)

		if (match?.[1]) {
			out.add(match[1].toUpperCase())
		}
	}

	return out
}

async function readOSMRooftopCountries(dataRoot: PathBuilderLike): Promise<Set<string>> {
	const out = new Set<string>()
	const dir = resolvePathBuilder(dataRoot, "db", "osm").toString()

	if (!(await pathExists(dir))) return out

	const files = await Globerator.from("address-points-*.db", { cwd: dir, absolute: false }).toArray()

	for (const file of files) {
		const stem = file.replaceAll(/^address-points-|\.db$/gu, "")
		const cc = stem.split("-")[0]?.toUpperCase() ?? ""

		if (cc.length === 2) {
			out.add(cc)
		}
	}

	return out
}

async function readLocalScriptShare(dataRoot: PathBuilderLike): Promise<Map<string, number>> {
	const out = new Map<string, number>()
	const dbPath = resolvePathBuilder(dataRoot, "db", "wof", "admin-global-priority.db").toString()

	if (!(await pathExists(dbPath))) return out

	using db = new DatabaseClient<AdminScriptDatabase>(dbPath, { readOnly: true })

	const topLocalities = db.prepare(
		"SELECT s.id FROM spr s JOIN place_population p ON p.id = s.id WHERE s.country = ? AND s.placetype = 'locality' AND s.is_current = 1 ORDER BY p.population DESC LIMIT 500"
	)

	const namesForID = db.prepare("SELECT name FROM names WHERE id = ?")

	for (const [cc, pattern] of Object.entries(NON_LATIN_SCRIPT_BY_COUNTRY)) {
		const rows = allRows<{ id: number }>(topLocalities, cc)

		if (!rows.length) continue

		let matched = 0

		for (const row of rows) {
			const names = allRows<{ name: string }>(namesForID, row.id)

			if (names.some((entry) => pattern.test(entry.name))) {
				matched++
			}
		}

		out.set(cc, Math.round((matched / rows.length) * 1000) / 1000)
	}

	return out
}

/**
 * Classifies why each register jurisdiction lacks a permissive rooftop address layer.
 */
export function classifyDataBlockers(
	register: AddressSourceRegister,
	rooftopCountries: ReadonlySet<string>,
	osmRooftopCountries: ReadonlySet<string>
): Map<string, CountryDataBlocker> {
	const licensesByID = new Map(register.licenses.map((license) => [license.licenseID, license]))
	const refusedByCountry = new Map<string, string[]>()
	const dataResidencyCountries = new Set<string>()

	for (const source of register.sources) {
		const cc = source.iso2.toUpperCase()
		const decision = licensesByID.get(source.license)
		const reason = `${source.license} ${source.note ?? ""} ${decision && "note" in decision ? (decision.note ?? "") : ""} ${decision && "refusedBecause" in decision ? String(decision.refusedBecause) : ""}`

		if (/KR-Juso-Coordinates-Domestic-Only|DataResidency|Article 25\(10\)|제25조/iu.test(reason)) {
			dataResidencyCountries.add(cc)
		}

		if (decision?.state === LicenseReviewState.Refused) {
			const list = refusedByCountry.get(cc) ?? []

			list.push(source.publisher ?? source.name)
			refusedByCountry.set(cc, list)
		}
	}

	const out = new Map<string, CountryDataBlocker>()

	for (const jurisdiction of register.jurisdictions) {
		const cc = jurisdiction.iso2.toUpperCase()

		if (rooftopCountries.has(cc)) {
			out.set(cc, { blocker: "none", note: "" })

			continue
		}

		if (dataResidencyCountries.has(cc)) {
			out.set(cc, {
				blocker: "data_residency",
				note: "Spatial coordinate export restricted by statute (text-only parser training)",
			})

			continue
		}

		const refused = refusedByCountry.get(cc)

		if (refused?.length) {
			const sample = [...new Set(refused)].slice(0, 2).join(", ")

			out.set(cc, {
				blocker: "license_restricted",
				note: `National register restricted under publisher terms (${sample})`,
			})

			continue
		}

		if (osmRooftopCountries.has(cc)) {
			out.set(cc, {
				blocker: "odbl_only",
				note: "No permissive national rooftop register (OSM ODbL quarantined to build-local)",
			})

			continue
		}

		if (jurisdiction.backboneState === BackboneState.Unverified || jurisdiction.backboneState === BackboneState.Exceptional) {
			out.set(cc, {
				blocker: "no_open_register",
				note: "No open national address register recorded",
			})

			continue
		}

		out.set(cc, {
			blocker: "no_open_register",
			note: "No permissive rooftop database built yet",
		})
	}

	return out
}

/**
 * Collects all Turn 2 diagnostic signals from `dataRoot` and `register` in a single fast pass.
 */
export async function readDiagnosticCatalogSignals(
	dataRoot: PathBuilderLike,
	register: AddressSourceRegister,
	rooftopCountries: ReadonlySet<string>
): Promise<JurisdictionDiagnosticSignals> {
	const [postcodeGrain, poiCounts, landmarkCounts, localeFSTCountries, osmRooftopCountries, localScriptShare] =
		await Promise.all([
			readPostcodeGrain(dataRoot),
			readPOICounts(dataRoot),
			readLandmarkCounts(dataRoot),
			readLocaleFSTCountries(dataRoot),
			readOSMRooftopCountries(dataRoot),
			readLocalScriptShare(dataRoot),
		])

	const dataBlockers = classifyDataBlockers(register, rooftopCountries, osmRooftopCountries)

	return {
		postcodeGrain,
		poiCounts,
		landmarkCounts,
		localeFSTCountries,
		osmRooftopCountries,
		localScriptShare,
		dataBlockers,
	}
}
