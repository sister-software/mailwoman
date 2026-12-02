// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build `address-points/address-points-au.db` — the AU rooftop database from
 *   Geoscape G-NAF, on the shared situs schema + H3 spine + `street_scope_index`,
 *   served by `NationalRegisterDatabaseProvider` outside the OpenStreetMap directory.
 *
 *   G-NAF is Australia's authoritative national address register
 *   (~16M principal addresses including rural LOT numbering), published under the Open G-NAF
 *   End User License Agreement (26 February 2016; `LicenseRef-Open-GNAF-EULA-2016`): CC BY 4.0
 *   attribution plus the §2(a)(2) mail-list verification use restriction, with no share-alike term.
 *
 *   The acquisition provenance (EULA, use-restriction fact sheet, sha256) lives beside
 *   the source data under `<data-root>/gnaf/<release>/provenance.md`.
 *
 *   Join shape (per state, streaming): `LOCALITY` (pid -> name) and `STREET_LOCALITY`
 *   (pid -> name/type/suffix) load as maps; `ADDRESS_DEFAULT_GEOCODE` (detail-pid -> lon/lat)
 *   loads as a map, then `ADDRESS_DETAIL` streams once.
 *   Retired rows and non-principal (alias) addresses are skipped.
 *
 *   `NUMBER_FIRST` wins.
 *   A number-less row falls back to `LOT_NUMBER`
 *   (the `LOT 373` rural class the parser reads as unit + house_number).
 *
 *   Street rendering joins `STREET_NAME`, `STREET_TYPE_CODE`, and expanded directional
 *   suffixes (the register stores types as full words and suffixes as codes),
 *   keyed under the shared `en` normalizer.
 *
 *   G-NAF PSV is CRLF-terminated and quote-free: `TextSpliterator` trims the trailing `\r`
 *   so the final `LATITUDE` column parses as a finite number.
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, removePath } from "@mailwoman/core/fs/writers"
import { LayerFreshnessPolicy, LayerTier, writeLayerManifest } from "@mailwoman/core/layers"
import { GNAF_ATTRIBUTION, GNAF_LICENSE, GNAF_SOURCE_NAME } from "@mailwoman/corpus/au/adapters/gnaf/source"
import { createAddressPointIndexes, createStreetScopeIndex } from "@mailwoman/resolver-wof-sqlite/address"
import {
	createSpineAddressPointIndexes,
	createSpineAddressPointTables,
	ADDRESS_POINT_H3_RESOLUTION,
	SPINE_ADDRESS_POINT_COLUMNS,
	type SpineAddressPointDatabase,
} from "@mailwoman/resolver-wof-sqlite/address/point/spine-schema"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"
import { latLngToCell } from "@sister.software/h3"
import { nationalAddressPointsPath } from "mailwoman/geocode/layers/national-overture"
import { dirname, PathBuilder } from "path-ts"
import { TextSpliterator, titleCase } from "spliterator"
import { Globerator } from "spliterator/node/fs"

/**
 * The street locale G-NAF's keys are built under, the one Australia's reader probes under.
 */
const GNAF_STREET_LOCALE = streetLocaleForCountry("AU")

/**
 * G-NAF `STREET_SUFFIX_CODE` → display word.
 */
const SUFFIX_WORDS = new Map<string, string>([
	["N", "North"],
	["S", "South"],
	["E", "East"],
	["W", "West"],
	["NE", "North East"],
	["NW", "North West"],
	["SE", "South East"],
	["SW", "South West"],
	["CN", "Central"],
	["EX", "Extension"],
	["LR", "Lower"],
	["UP", "Upper"],
])

export interface GNAFRooftopOptions {
	/**
	 * The extracted `Standard/` PSV directory.
	 *
	 * @defaultValue `<data-root>/gnaf/may26/extracted/G-NAF/G-NAF may 2026/Standard`
	 */
	standardDir?: string
	/**
	 * Output database path.
	 *
	 * @defaultValue `<data-root>/db/address-points/address-points-au.db` (the national address-points home).
	 */
	out?: string
	/**
	 * Restrict to these state prefixes (e.g. `["ACT"]`) — the smoke rung.
	 *
	 * @defaultValue every state present.
	 */
	states?: string[] | null
	/**
	 * The G-NAF release tag written to `release` and the layer manifest.
	 */
	release?: string
	buildSHA: string
	/**
	 * ISO-8601.
	 *
	 * The builder never invents provenance time.
	 */
	createdAt: string
	log?: (line: string) => void
}

export interface GNAFRooftopResult {
	out: string
	written: number
	retired: number
	alias: number
	noNumber: number
	noGeocode: number
	noStreet: number
}

function rowReader(header: string): (line: string) => Record<string, string> {
	const cols = header.split("|")

	return (line) => {
		const parts = line.split("|")
		const rec: Record<string, string> = {}

		for (let i = 0; i < cols.length; i++) {
			rec[cols[i]!] = parts[i] ?? ""
		}

		return rec
	}
}

async function loadMap(
	path: PathBuilder,
	build: (rec: Record<string, string>) => [string, string] | null
): Promise<Map<string, string>> {
	const map = new Map<string, string>()
	let read: ((line: string) => Record<string, string>) | null = null

	for await (const line of TextSpliterator.fromAsync(path)) {
		if (!line) continue

		if (!read) {
			read = rowReader(line)

			continue
		}

		const entry = build(read(line))

		if (entry) {
			map.set(entry[0], entry[1])
		}
	}

	return map
}

export async function buildGNAFRooftopDatabase(options: GNAFRooftopOptions): Promise<GNAFRooftopResult> {
	const release = options.release ?? "may26-gda2020"

	const standardDir = PathBuilder.from(
		options.standardDir ?? dataRootPath("gnaf", "may26", "extracted", "G-NAF", "G-NAF MAY 2026", "Standard")
	)

	const out = options.out ?? nationalAddressPointsPath(dataRootPath(), "au")
	const log = options.log ?? (() => {})

	if (!new Date(options.createdAt).toISOString() || new Date(options.createdAt).toISOString() !== options.createdAt) {
		throw new Error("createdAt must be an exact ISO-8601 timestamp")
	}

	const only = options.states ? new Set(options.states.map((s) => s.toUpperCase())) : null

	const states = (await Globerator.files("psv", { cwd: standardDir, absolute: false, recursive: false }).toArray())
		.filter((f) => f.endsWith("_ADDRESS_DETAIL_psv.psv"))
		.map((f) => f.replace("_ADDRESS_DETAIL_psv.psv", ""))
		.filter((s) => !only || only.has(s))
		.toSorted()

	if (!states.length) {
		throw new Error(`no G-NAF state files under ${standardDir}`)
	}

	await makeDirectories(dirname(out))

	const tmp = `${out}.tmp-${process.pid}`

	if (await pathExists(tmp)) {
		await removePath(tmp)
	}

	const counts: GNAFRooftopResult = {
		out: out.toString(),
		written: 0,
		retired: 0,
		alias: 0,
		noNumber: 0,
		noGeocode: 0,
		noStreet: 0,
	}

	{
		using kdb = new DatabaseClient<SpineAddressPointDatabase>(tmp)

		kdb.exec("PRAGMA page_size=8192; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-2000000;")

		await createSpineAddressPointTables(kdb)

		const insert = kdb.prepare(
			`INSERT INTO address_point VALUES (${SPINE_ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`
		)

		const BATCH = 50_000

		for (const state of states) {
			const p = (family: string) => standardDir(`${state}_${family}_psv.psv`)

			const localities = await loadMap(p("LOCALITY"), (r) =>
				r["LOCALITY_PID"] && r["LOCALITY_NAME"] ? [r["LOCALITY_PID"], r["LOCALITY_NAME"]] : null
			)

			const streets = await loadMap(p("STREET_LOCALITY"), (r) => {
				if (!r["STREET_LOCALITY_PID"] || !r["STREET_NAME"]) return null

				const type = r["STREET_TYPE_CODE"] ? ` ${r["STREET_TYPE_CODE"]}` : ""

				const suffix = r["STREET_SUFFIX_CODE"]
					? ` ${SUFFIX_WORDS.get(r["STREET_SUFFIX_CODE"]) ?? r["STREET_SUFFIX_CODE"]}`
					: ""

				return [r["STREET_LOCALITY_PID"], titleCase(`${r["STREET_NAME"]}${type}${suffix}`)]
			})

			const geocodes = await loadGeocodes(p("ADDRESS_DEFAULT_GEOCODE"))

			log(
				`[gnaf] ${state}: ${localities.size.toLocaleString()} localities, ${streets.size.toLocaleString()} streets, ${geocodes.size.toLocaleString()} geocodes`
			)

			let read: ((line: string) => Record<string, string>) | null = null

			kdb.exec("BEGIN")

			for await (const line of TextSpliterator.fromAsync(p("ADDRESS_DETAIL"))) {
				if (!line) continue

				if (!read) {
					read = rowReader(line)

					continue
				}

				const r = read(line)

				if (r["DATE_RETIRED"]) {
					counts.retired++

					continue
				}

				if (r["ALIAS_PRINCIPAL"] && r["ALIAS_PRINCIPAL"] !== "P") {
					counts.alias++

					continue
				}

				const streetRaw = streets.get(r["STREET_LOCALITY_PID"] ?? "")

				if (!streetRaw) {
					counts.noStreet++

					continue
				}

				const number = (
					r["NUMBER_FIRST"]
						? `${r["NUMBER_FIRST_PREFIX"] ?? ""}${r["NUMBER_FIRST"]}${r["NUMBER_FIRST_SUFFIX"] ?? ""}`
						: `${r["LOT_NUMBER_PREFIX"] ?? ""}${r["LOT_NUMBER"] ?? ""}${r["LOT_NUMBER_SUFFIX"] ?? ""}`
				)
					.trim()
					.toLowerCase()

				if (!number) {
					counts.noNumber++

					continue
				}

				const geo = geocodes.get(r["ADDRESS_DETAIL_PID"] ?? "")

				if (!geo) {
					counts.noGeocode++

					continue
				}

				const streetNorm = normalizeStreetForKeyLocale(streetRaw, GNAF_STREET_LOCALE)

				if (!streetNorm) {
					counts.noStreet++

					continue
				}

				const unit = (
					r["FLAT_NUMBER"] ? `${r["FLAT_NUMBER_PREFIX"] ?? ""}${r["FLAT_NUMBER"]}${r["FLAT_NUMBER_SUFFIX"] ?? ""}` : ""
				)
					.trim()
					.toLowerCase()

				const locality = localities.get(r["LOCALITY_PID"] ?? "")
				const [lon, lat] = geo
				const h3Cell = shortCellToInt(latLngToCell(lat, lon, ADDRESS_POINT_H3_RESOLUTION))

				insert.run(
					streetNorm,
					canonicalizeRouteKey(streetNorm),
					number,
					unit || null,
					r["POSTCODE"]?.trim() || null,
					locality ? normalizeLocalityForKey(locality) : null,
					streetRaw,
					lat,
					lon,
					"gnaf:au",
					release,
					null,
					null,
					h3Cell
				)

				counts.written++

				if (counts.written % BATCH === 0) {
					kdb.exec("COMMIT")
					kdb.exec("BEGIN")

					if (counts.written % 1_000_000 === 0) {
						log(`[gnaf]   ${counts.written.toLocaleString()} written…`)
					}
				}
			}

			kdb.exec("COMMIT")
		}

		log(`[gnaf] indexing…`)

		await createStreetScopeIndex(kdb, GNAF_STREET_LOCALE, { country: "AU" })
		await createAddressPointIndexes(kdb)
		await createSpineAddressPointIndexes(kdb)

		await writeLayerManifest(kdb, {
			name: "gnaf-address-points-au",
			version: release,
			schemaVersion: 1,
			tier: LayerTier.BuildLocal,
			license: GNAF_LICENSE,
			attribution: GNAF_ATTRIBUTION,
			source: `${GNAF_SOURCE_NAME}:au`,
			sourceVintage: release,
			buildCmd: "mailwoman gazetteer build gnaf-rooftop",
			buildSHA: options.buildSHA,
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { h3: { column: "h3_cell", resolution: ADDRESS_POINT_H3_RESOLUTION } },
			createdAt: options.createdAt,
			sourceRecords: null,
		})

		kdb.exec("ANALYZE")
	}

	await swapDatabaseIntoPlace(tmp, out)
	await sealDatabase(out)

	return counts
}

async function loadGeocodes(path: PathBuilder): Promise<Map<string, [number, number]>> {
	const map = new Map<string, [number, number]>()
	let read: ((line: string) => Record<string, string>) | null = null

	for await (const line of TextSpliterator.fromAsync(path)) {
		if (!line) continue

		if (!read) {
			read = rowReader(line)

			continue
		}

		const r = read(line)
		const lon = Number(r["LONGITUDE"])
		const lat = Number(r["LATITUDE"])

		if (r["ADDRESS_DETAIL_PID"] && Number.isFinite(lon) && Number.isFinite(lat)) {
			map.set(r["ADDRESS_DETAIL_PID"], [lon, lat])
		}
	}

	return map
}
