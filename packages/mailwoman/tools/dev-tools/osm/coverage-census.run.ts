#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Per-country coverage census across OpenStreetMap address-point databases
 *   and installed permissive registers.
 *
 *   Each layer is read through its keyed SQLite reader (`openAddressLayerLookup`) for
 *   manifest, coverage table, row count, and bidirectional shared-key overlap.
 *   An absent layer is reported separately from a built layer with zero rows.
 */

import { LayerManifestState, probeLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { median, percentile } from "@mailwoman/core/math/stats"
import { osmDatabaseRoot } from "@mailwoman/osm/paths"
import { supportedOSMCountries } from "@mailwoman/osm/street-locale"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { openAddressLayerLookup, readLatestAddressLayerManifest } from "@mailwoman/resolver-wof-sqlite"
import { prettyJSON, tryParsingJSON } from "@mailwoman/sdk/values/json"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { dirname, PathBuilder, resolvePath } from "path-ts"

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

async function registerPathFor(root: PathBuilder, cc: string): Promise<string> {
	const layerRoot = root("db")
	const manifest = await readLatestAddressLayerManifest(layerRoot, cc.toUpperCase())
	const region = manifest?.regions.find((entry) => entry.subdivision === null) ?? manifest?.regions[0]

	if (region) {
		return resolvePath(layerRoot, region.lookup.path)
	}

	return root("db", "address-points", `address-points-${cc}`, "lookup.db").toString()
}

function firstLocalityFromNames(rawNames: string | null): string | null {
	if (!rawNames) return null

	const parsed = tryParsingJSON<Array<{ level?: string; value?: string }>>(rawNames)

	if (!Array.isArray(parsed)) return null

	for (const entry of parsed) {
		if ((entry.level === "locality" || entry.level === "dependent_locality") && typeof entry.value === "string") {
			const trimmed = entry.value.trim()

			if (trimmed) return trimmed
		}
	}

	return null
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

	if (tables.has("source")) {
		const sourceRows = db.prepare("SELECT name, records FROM source ORDER BY records DESC").all() as Array<{
			name: string
			records: number
		}>

		rows = sourceRows.reduce((sum, entry) => sum + Number(entry.records), 0)
		rowSources = sourceRows.slice(0, 5).map((entry) => entry.name)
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

function sampleRowsEvenly(lookupPath: string, totalRows: number, sampleSize: number): RawPointRow[] {
	const detailPath = resolvePath(dirname(lookupPath), "detail.db")

	using db = new DatabaseClient<never>(detailPath, { readOnly: true })
	const maxRowID = (db.prepare("SELECT MAX(address_id) AS m FROM address").get() as { m: number | null })?.m ?? 0

	if (maxRowID <= 0) return []

	const stride = Math.max(1, Math.floor(totalRows / sampleSize))

	const selectOne = db.prepare(
		"SELECT street_raw, number, postcode, names, lat, lon FROM address WHERE address_id >= ? LIMIT 1"
	)

	const out: RawPointRow[] = []
	let lastRowID = 0

	for (let i = 0; i < sampleSize; i++) {
		const target = Math.min(maxRowID, 1 + i * stride)

		if (target <= lastRowID) continue

		const row = selectOne.get(target) as
			| { street_raw: string; number: string; postcode: string | null; names: string | null; lat: number; lon: number }
			| undefined

		if (row && row.street_raw && row.number) {
			out.push({
				street_raw: row.street_raw,
				number: row.number,
				postcode: row.postcode,
				locality_norm: firstLocalityFromNames(row.names),
				lat: row.lat,
				lon: row.lon,
			})

			lastRowID = target
		}
	}

	return out
}

async function measureOverlap(
	cc: string,
	osmPath: string,
	osmRows: number,
	registerPath: string,
	registerRows: number,
	sampleSize: number
): Promise<OverlapSummary> {
	using osmLookup = openAddressLayerLookup(osmPath, cc)
	using regLookup = openAddressLayerLookup(registerPath, cc)

	const regSample = sampleRowsEvenly(registerPath, registerRows, sampleSize)
	const osmSample = sampleRowsEvenly(osmPath, osmRows, sampleSize)

	let registerMatchedInOSM = 0
	const distancesM: number[] = []

	for (const row of regSample) {
		const hit = await osmLookup.find({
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
		const hit = await regLookup.find({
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
		const osmPath = osmDatabaseRoot(root)("address", cc, "lookup.db").toString()
		const regPath = await registerPathFor(root, cc)

		const osm = await inspectLayer(osmPath)
		const register = await inspectLayer(regPath)

		const overlap =
			osm.state === "present" && register.state === "present"
				? await measureOverlap(cc, osmPath, osm.rows!, regPath, register.rows!, sampleSize)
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
