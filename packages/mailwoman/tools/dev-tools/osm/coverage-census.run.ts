#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Per-country coverage census across OpenStreetMap address-point databases
 *   and installed permissive registers.
 *
 *   Each layer is read through its own SQLite reader (`AddressPointSqliteLookup`) for
 *   manifest, coverage table, row count, and bidirectional shared-key overlap.
 *   An absent layer is reported separately from a built layer with zero rows.
 */

import { banDatabaseRoot } from "@mailwoman/ban/paths"
import { dataRootPath } from "@mailwoman/core/data-root"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { LayerManifestState, probeLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { median, percentile } from "@mailwoman/core/math/stats"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { osmDatabaseRoot } from "@mailwoman/osm/paths"
import { streetLocaleForOSMCountry, supportedOSMCountries } from "@mailwoman/osm/street-locale"
import { AddressPointSqliteLookup } from "@mailwoman/resolver-wof-sqlite"
import { addressPointDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder } from "path-ts"

import { streetLocaleForOvertureCountry } from "#geocode/layers/national-overture"

const AGREEMENT_THRESHOLD_M = 50
const DEFAULT_SAMPLE_SIZE = 2000

const { values: flags } = parseArguments({
	options: {
		"data-root": { type: "string" },
		out: { type: "string" },
		sample: { type: "string", default: String(DEFAULT_SAMPLE_SIZE) },
		country: { type: "string" },
		json: { type: "boolean", default: false },
	},
})

type LayerPresence = "present" | "zero_rows" | "absent"

interface LayerSummary {
	state: LayerPresence
	path: string
	rows: number | null
	manifestState: "present" | "absent" | null
	source: string | null
	rowSources: string[]
	license: string | null
	coverageBases: Record<string, number> | "unread" | null
}

interface OverlapSummary {
	sampleSize: number
	registerSampled: number
	registerMatchedInOSM: number
	registerShareInOSMPct: number
	osmSampled: number
	osmMatchedInRegister: number
	osmShareInRegisterPct: number
	pairedCount: number
	corroboratedWithin50m: number
	disputedOver50m: number
	medianDistanceM: number | null
	p95DistanceM: number | null
}

interface CountryCensusRow {
	country: string
	osm: LayerSummary
	register: LayerSummary
	overlap: OverlapSummary | null
}

interface RawPointRow {
	street_raw: string
	number: string
	postcode: string | null
	locality_norm: string | null
	lat: number
	lon: number
}

function registerPathFor(root: PathBuilder, cc: string): string {
	// country-branch: France's BAN address-point database lives under `db/ban/` rather than `db/address-points/`.
	if (cc === "fr") return banDatabaseRoot(root)("address-points-fr.db").toString()

	return addressPointDatabaseRoot(root)(`address-points-${cc}.db`).toString()
}

function registerLocaleFor(cc: string) {
	// country-branch: AU uses G-NAF and FR uses BAN, while the remaining national files come from national-overture.
	if (cc === "fr" || cc === "au") return streetLocaleForOSMCountry(cc)

	return streetLocaleForOvertureCountry(cc)
}

async function inspectLayer(filePath: string): Promise<LayerSummary> {
	if (!(await pathExists(filePath))) {
		return {
			state: "absent",
			path: filePath,
			rows: null,
			manifestState: null,
			source: null,
			rowSources: [],
			license: null,
			coverageBases: null,
		}
	}

	using db = new DatabaseClient<layerschemadatabase>(filePath, { readOnly: true })
	const manifestRead = await probeLayerManifest(db)

	const tables = new Set(
		(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
			(r) => r.name
		)
	)

	let rows = 0
	let rowSources: string[] = []

	if (tables.has("address_point")) {
		const countRow = db.prepare("SELECT COUNT(*) AS n FROM address_point").get() as { n: number }

		rows = Number(countRow.n)

		if (rows > 0) {
			rowSources = (
				db.prepare("SELECT DISTINCT source FROM address_point LIMIT 5").all() as Array<{ source: string }>
			).map((r) => r.source)
		}
	}

	let coverageBases: Record<string, number> | "unread" = "unread"

	if (tables.has("layer_coverage")) {
		const cols = new Set(
			(db.prepare("PRAGMA table_info(layer_coverage)").all() as Array<{ name: string }>).map((c) => c.name)
		)

		if (cols.has("basis")) {
			const grouped = db.prepare("SELECT basis, COUNT(*) AS n FROM layer_coverage GROUP BY basis").all() as Array<{
				basis: string
				n: number
			}>

			coverageBases = Object.fromEntries(grouped.map((g) => [g.basis, Number(g.n)]))
		}
	}

	return {
		state: rows > 0 ? "present" : "zero_rows",
		path: filePath,
		rows,
		manifestState: manifestRead.state === LayerManifestState.Present ? "present" : "absent",
		source: manifestRead.state === LayerManifestState.Present ? manifestRead.manifest.source : null,
		rowSources,
		license: manifestRead.state === LayerManifestState.Present ? manifestRead.manifest.license : null,
		coverageBases,
	}
}

function sampleRowsEvenly(filePath: string, totalRows: number, sampleSize: number): RawPointRow[] {
	using db = new DatabaseClient<never>(filePath, { readOnly: true })
	const maxRowID = (db.prepare("SELECT MAX(rowid) AS m FROM address_point").get() as { m: number | null })?.m ?? 0

	if (maxRowID <= 0) return []

	const stride = Math.max(1, Math.floor(totalRows / sampleSize))

	const selectOne = db.prepare(
		"SELECT street_raw, number, postcode, locality_norm, lat, lon FROM address_point WHERE rowid >= ? LIMIT 1"
	)

	const out: RawPointRow[] = []
	let lastRowID = 0

	for (let i = 0; i < sampleSize; i++) {
		const target = Math.min(maxRowID, 1 + i * stride)

		if (target <= lastRowID) continue

		const row = selectOne.get(target) as RawPointRow | undefined

		if (row && row.street_raw && row.number) {
			out.push(row)
			lastRowID = target
		}
	}

	return out
}

function measureOverlap(
	cc: string,
	osmPath: string,
	osmRows: number,
	registerPath: string,
	registerRows: number,
	sampleSize: number
): OverlapSummary {
	const osmLocale = streetLocaleForOSMCountry(cc)
	const regLocale = registerLocaleFor(cc)

	using osmLookup = new AddressPointSqliteLookup(osmPath, { streetLocale: osmLocale, localityLevel: "finest" })

	using regLookup = new AddressPointSqliteLookup(registerPath, {
		streetLocale: regLocale,
		// country-branch: AU G-NAF stores suburb-level locality names in `locality_norm`.
		localityLevel: cc === "au" ? "finest" : "place",
	})

	const regSample = sampleRowsEvenly(registerPath, registerRows, sampleSize)
	const osmSample = sampleRowsEvenly(osmPath, osmRows, sampleSize)

	let registerMatchedInOSM = 0
	const distancesM: number[] = []

	for (const row of regSample) {
		const hit = osmLookup.find({
			street: row.street_raw,
			number: row.number,
			...(row.postcode ? { postcode: row.postcode } : {}),
			...(row.locality_norm ? { locality: row.locality_norm } : {}),
			bbox: null,
		})

		if (hit) {
			registerMatchedInOSM++
			distancesM.push(Math.round(haversine(row.lat, row.lon, hit.lat, hit.lon) * 1000 * 100) / 100)
		}
	}

	let osmMatchedInRegister = 0

	for (const row of osmSample) {
		const hit = regLookup.find({
			street: row.street_raw,
			number: row.number,
			...(row.postcode ? { postcode: row.postcode } : {}),
			...(row.locality_norm ? { locality: row.locality_norm } : {}),
			bbox: null,
		})

		if (hit) {
			osmMatchedInRegister++
		}
	}

	const corroboratedWithin50m = distancesM.filter((d) => d <= AGREEMENT_THRESHOLD_M).length
	const disputedOver50m = distancesM.length - corroboratedWithin50m
	const medianVal = median(distancesM)
	const p95Val = percentile(distancesM, 95)

	return {
		sampleSize,
		registerSampled: regSample.length,
		registerMatchedInOSM,
		registerShareInOSMPct: regSample.length ? +((100 * registerMatchedInOSM) / regSample.length).toFixed(2) : 0,
		osmSampled: osmSample.length,
		osmMatchedInRegister,
		osmShareInRegisterPct: osmSample.length ? +((100 * osmMatchedInRegister) / osmSample.length).toFixed(2) : 0,
		pairedCount: distancesM.length,
		corroboratedWithin50m,
		disputedOver50m,
		medianDistanceM: medianVal != null ? +medianVal.toFixed(2) : null,
		p95DistanceM: p95Val != null ? +p95Val.toFixed(2) : null,
	}
}

function formatLayerCell(layer: LayerSummary): string {
	if (layer.state === "absent") return "layer absent"

	if (layer.state === "zero_rows") return "0 (zero rows built)"

	return layer.rows!.toLocaleString("en-US")
}

async function main(): Promise<void> {
	const root = flags["data-root"] ? PathBuilder.from(flags["data-root"]) : dataRootPath()
	const sampleSize = Number(flags.sample)

	if (!Number.isInteger(sampleSize) || sampleSize < 1) {
		throw new RangeError(`--sample must be a positive integer, got ${flags.sample}`)
	}

	const countries = flags.country
		? [flags.country.toLowerCase()]
		: [...supportedOSMCountries()].toSorted((a, b) => a.localeCompare(b))

	const rows: CountryCensusRow[] = []

	for (const cc of countries) {
		const osmPath = osmDatabaseRoot(root)(`address-points-${cc}-${cc}.db`).toString()
		const regPath = registerPathFor(root, cc)

		const osm = await inspectLayer(osmPath)
		const register = await inspectLayer(regPath)

		const overlap =
			osm.state === "present" && register.state === "present"
				? measureOverlap(cc, osmPath, osm.rows!, regPath, register.rows!, sampleSize)
				: null

		rows.push({ country: cc.toUpperCase(), osm, register, overlap })
	}

	const report = {
		generatedAt: new Date().toISOString(),
		dataRoot: root.toString(),
		sampleSize,
		agreementThresholdM: AGREEMENT_THRESHOLD_M,
		countries: rows,
	}

	if (flags.out) {
		await writeLocalJSONFile(report, flags.out)
	}

	if (flags.json) {
		process.stdout.write(prettyJSON(report))

		return
	}

	const lines = [
		"| Country | OSM rows | Register rows | Register license | Reg keys in OSM | OSM keys in Reg | <=50m / >50m | Median / P95 (m) |",
		"| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |",
	]

	for (const r of rows) {
		const regLic = r.register.state === "absent" ? "—" : (r.register.license ?? "manifest absent")
		const regInOsm = r.overlap ? `${r.overlap.registerShareInOSMPct.toFixed(1)}%` : "—"
		const osmInReg = r.overlap ? `${r.overlap.osmShareInRegisterPct.toFixed(1)}%` : "—"
		const agree = r.overlap ? `${r.overlap.corroboratedWithin50m} / ${r.overlap.disputedOver50m}` : "—"

		const dist =
			r.overlap && r.overlap.medianDistanceM != null && r.overlap.p95DistanceM != null
				? `${r.overlap.medianDistanceM.toFixed(1)} / ${r.overlap.p95DistanceM.toFixed(1)}`
				: "—"

		lines.push(
			`| ${r.country} | ${formatLayerCell(r.osm)} | ${formatLayerCell(r.register)} | ${regLic} | ${regInOsm} | ${osmInReg} | ${agree} | ${dist} |`
		)
	}

	process.stdout.write(`${lines.join("\n")}\n`)
}

await main()
