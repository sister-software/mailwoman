#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Grades the 100-address French BAN panel (`docs/static/benchmarks/fr-ban-sample.json`)
 *   through `createGeocodeSession` in two surface forms (clean and postcode-first reordered),
 *   and supports `--resample` to draw a fresh panel from a local BAN extract.
 */

import { banDatabaseRoot } from "@mailwoman/ban/paths"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { realPath } from "@mailwoman/core/fs/readers/stat"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { mulberry32 } from "@mailwoman/core/math/random"
import { median, percentile } from "@mailwoman/core/math/stats"
import { repoRootPath } from "@mailwoman/core/paths"
import { gitHead } from "@mailwoman/core/repo/git"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON, stringifyJSON, tryParsingJSON } from "@mailwoman/core/values/json"
import { resolveWeights } from "@mailwoman/neural/weights"
import { readLatestAddressLayerManifest } from "@mailwoman/resolver-wof-sqlite/address/keys/layout"
import type { AddressDetailDatabase } from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { basename, PathBuilder, resolvePath } from "path-ts"

import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import { readMailwomanManifest } from "#package/metadata"

const DEFAULT_SAMPLE_PATH = repoRootPath("docs", "static", "benchmarks", "fr-ban-sample.json").toString()
const DEFAULT_OUT_PATH = repoRootPath("docs", "static", "benchmarks", "fr-ban-results.json").toString()

const LOCALE = "fr-FR"
const SEED = 20_260_804
const PANEL_SIZE = 100
const DRAW_SIZE = 1200
const CENTROID_SAMPLE = 2000
const EXACT_ROW_KM = 0.001
const ROUTING_KM = 15

const { values: flags } = parseArguments({
	options: {
		"data-root": { type: "string" },
		out: { type: "string", default: DEFAULT_OUT_PATH },
		sample: { type: "string", default: DEFAULT_SAMPLE_PATH },
		resample: { type: "boolean", default: false },
		limit: { type: "string" },
	},
})

const DATA_ROOT = flags["data-root"] ? PathBuilder.from(flags["data-root"]) : dataRootPath()
const candidatePath = wofDatabaseRoot(DATA_ROOT)("candidate.db")

async function resolveBANDetailPath(): Promise<{ detailPath: string; release: string | null }> {
	const layerRoot = DATA_ROOT("db")
	const manifest = await readLatestAddressLayerManifest(layerRoot, "FR")
	const region = manifest?.regions.find((entry) => entry.subdivision === null) ?? manifest?.regions[0]

	if (region) {
		return { detailPath: resolvePath(layerRoot, region.detail.path), release: manifest?.version ?? null }
	}

	return { detailPath: banDatabaseRoot(DATA_ROOT)("address-points-fr", "detail.db").toString(), release: null }
}

interface PanelFile {
	source: string
	generated?: string
	seed: number
	release: string | null
	rows: PanelRow[]
}

interface PanelRow {
	number: string
	street: string
	postcode: string
	locality: string
	lat: number
	lon: number
	postcodeCentroid: { lat: number; lon: number; n: number }
}

interface GradedRecord {
	km: number | null
	tier?: string | null
	routed?: boolean
}

function titleCase(norm: string): string {
	return norm.replaceAll(
		/(^|[\s'’-])(\p{L})/gu,
		(_: string, lead: string, letter: string) => lead + letter.toUpperCase()
	)
}

function cleanForm(row: PanelRow): string {
	return `${row.number} ${row.street}, ${row.postcode} ${titleCase(row.locality)}`
}

function reorderedForm(row: PanelRow): string {
	return `${row.postcode} ${titleCase(row.locality)}, ${row.number} ${row.street}`
}

async function resample(): Promise<void> {
	const { detailPath, release } = await resolveBANDetailPath()

	using db = new DatabaseClient<AddressDetailDatabase>(detailPath, { readOnly: true })

	const { m: maxRowid } = db.prepare("SELECT max(address_id) m FROM address").get() as { m: number }

	const rowStatement = db.prepare(
		"SELECT number, street_raw, postcode, names, lat, lon FROM address WHERE address_id = ?"
	)

	const centroidStatement = db.prepare(`SELECT lat, lon FROM address WHERE postcode = ? LIMIT ${CENTROID_SAMPLE}`)

	const random = mulberry32(SEED)
	const seenPostcode = new Set<string>()
	const rows: PanelRow[] = []

	for (let draw = 0; draw < DRAW_SIZE && rows.length < PANEL_SIZE; draw++) {
		const rowid = 1 + Math.floor(random() * maxRowid)

		const hit = rowStatement.get(rowid) as
			| { number?: string; street_raw?: string; postcode?: string; names?: string; lat: number; lon: number }
			| undefined

		const parsedNames = hit?.names ? tryParsingJSON<Array<{ level?: string; value?: string }>>(hit.names) : null
		const localityRaw = parsedNames?.find((entry) => entry.level === "locality" && entry.value)?.value
		const localityNorm = localityRaw ? normalizeLocalityForKey(localityRaw) : null

		if (!hit?.postcode || !localityNorm || !hit.street_raw || !hit.number) continue

		if (seenPostcode.has(hit.postcode)) continue

		seenPostcode.add(hit.postcode)

		const points = centroidStatement.all(hit.postcode) as Array<{ lat: number; lon: number }>

		const centroid = {
			lat: points.reduce((sum, p) => sum + p.lat, 0) / points.length,
			lon: points.reduce((sum, p) => sum + p.lon, 0) / points.length,
			n: points.length,
		}

		rows.push({
			number: hit.number,
			street: hit.street_raw,
			postcode: hit.postcode,
			locality: localityNorm,
			lat: hit.lat,
			lon: hit.lon,
			postcodeCentroid: centroid,
		})
	}

	const panel = {
		source: "Base Adresse Nationale (BAN), via `mailwoman data pull fr`",
		license: "Licence Ouverte / Open Licence — https://adresse.data.gouv.fr/",
		release,
		seed: SEED,
		drawSize: DRAW_SIZE,
		centroidSampleCap: CENTROID_SAMPLE,
		note: "One row per postcode. Coordinates are BAN's own; they are the grading target.",
		rows,
	}

	await writeLocalTextFile(prettyJSON(panel), flags.sample)

	console.error(`fr-ban-panel: wrote ${rows.length} rows to ${flags.sample} (BAN release ${release}).`)
}

async function versionStamp() {
	const manifest = await readMailwomanManifest()
	const resolved = await resolveWeights({ locale: LOCALE })

	if (!resolved.modelCardPath) {
		throw new Error("fr-ban-panel: the resolved weights bundle ships no model card.")
	}

	const card = await readLocalJSONFile<{ name: string; version: string }>(resolved.modelCardPath)

	const { detailPath } = await resolveBANDetailPath()

	return {
		gitHead: await gitHead(repoRootPath()),
		mailwoman: manifest.version,
		model: basename(await realPath(resolved.modelPath)),
		modelCard: `${card.name}@${card.version}`,
		gazetteer: basename(await realPath(candidatePath)),
		nationalExtract: basename(await realPath(detailPath)),
	}
}

function summarize(records: GradedRecord[]) {
	const distances = records.flatMap((r) => (r.km === null ? [] : [r.km]))
	const within = (km: number): number => records.filter((r) => r.km !== null && r.km <= km).length
	const tiers: Record<string, number> = {}

	for (const record of records) {
		const bucket = record.km === null ? "none" : (record.tier ?? "none")

		tiers[bucket] = (tiers[bucket] ?? 0) + 1
	}

	return {
		n: records.length,
		resolved: distances.length,
		within1km: within(1),
		within5km: within(5),
		within25km: within(25),
		exactRow: records.filter((r) => r.km !== null && r.km <= EXACT_ROW_KM).length,
		routedToPostcodeArea: records.filter((r) => r.routed).length,
		medianKm: distances.length ? Number((median(distances) ?? 0).toFixed(4)) : null,
		p90Km: distances.length ? Number((percentile(distances, 90) ?? 0).toFixed(4)) : null,
		maxKm: distances.length ? Number(Math.max(...distances).toFixed(4)) : null,
		tiers,
	}
}

async function run(): Promise<void> {
	const panel = await readLocalJSONFile<PanelFile>(flags.sample)
	const rows = flags.limit ? panel.rows.slice(0, Number(flags.limit)) : panel.rows

	// country-branch: this benchmark grades the French BAN panel, so every row pins FR.
	await using session = await createGeocodeSession(
		createGeocodeSessionOptions({
			locale: LOCALE,
			defaultCountry: "FR",
			dataRoot: DATA_ROOT,
		})
	)

	const arms: Record<string, (row: PanelRow) => string> = { clean: cleanForm, reordered: reorderedForm }
	const results: Record<string, { summary: ReturnType<typeof summarize>; records: GradedRecord[] }> = {}
	const startedAt = Date.now()

	for (const [arm, render] of Object.entries(arms)) {
		const records = []

		for (const row of rows) {
			const input = render(row)

			try {
				const { result } = await session.geocode(input)

				const answer =
					typeof result.lat === "number" && typeof result.lon === "number" ? { lat: result.lat, lon: result.lon } : null

				const km = answer ? haversine(answer.lat, answer.lon, row.lat, row.lon) : null

				const routed =
					answer !== null &&
					haversine(answer.lat, answer.lon, row.postcodeCentroid.lat, row.postcodeCentroid.lon) <= ROUTING_KM

				records.push({
					input,
					expected: { lat: row.lat, lon: row.lon, postcode: row.postcode, locality: row.locality },
					got: { lat: result.lat, lon: result.lon },
					parsed: {
						house_number: result.house_number,
						street: result.street,
						postcode: result.postcode,
						locality: result.locality,
					},
					countryCode: result.countryCode,
					tier: result.resolution_tier,
					km: km === null ? null : Number(km.toFixed(4)),
					routed,
				})
			} catch (error) {
				records.push({
					input,
					error: error instanceof Error ? error.message : String(error),
					km: null,
					tier: null,
					routed: false,
				})
			}
		}

		results[arm] = { summary: summarize(records), records }
	}

	const report = {
		harness: "packages/mailwoman/tools/dev-tools/benchmark/fr-ban-panel.run.ts",
		ranAt: new Date().toISOString(),
		elapsedMs: Date.now() - startedAt,
		panel: {
			source: panel.source,
			release: panel.release,
			seed: panel.seed,
			rows: rows.length,
		},
		versions: await versionStamp(),
		config: {
			locale: LOCALE,
			// country-branch: French BAN panel pins France for every row.
			defaultCountry: "FR",
			gazetteer: "candidate.db",
			nationalTier: "BAN FR rooftop extract",
			routingRadiusKm: ROUTING_KM,
		},
		arms: Object.fromEntries(Object.entries(results).map(([arm, r]) => [arm, r.summary])),
		records: Object.fromEntries(Object.entries(results).map(([arm, r]) => [arm, r.records])),
	}

	await writeLocalTextFile(prettyJSON(report), flags.out)

	for (const [arm, summary] of Object.entries(report.arms)) {
		console.log(
			`${arm.padEnd(10)} n=${summary.n} resolved=${summary.resolved} ` +
				`@1km=${summary.within1km} @5km=${summary.within5km} @25km=${summary.within25km} ` +
				`exact=${summary.exactRow} routed=${summary.routedToPostcodeArea} ` +
				`median=${summary.medianKm}km p90=${summary.p90Km}km max=${summary.maxKm}km`
		)
		console.log(`${" ".repeat(10)} tiers ${stringifyJSON(summary.tiers)}`)
	}

	console.log(`wrote ${resolvePath(flags.out)}`)
}

await (flags.resample ? resample() : run())
