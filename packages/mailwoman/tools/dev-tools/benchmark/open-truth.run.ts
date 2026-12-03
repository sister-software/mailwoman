#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Runs or scores the 297-row open-truth three-arm benchmark using warm
 *   `createGeocodeSession` instances rather than cold CLI spawns.
 *
 *   Defaults to replaying the committed Pelias and Photon arms while running only
 *   Mailwoman (`--run` without `--live-external`), and records per-row parsed spans,
 *   resolved coordinates, resolution tier, and full provenance.
 */

import { APIClient } from "@mailwoman/core/api"
import { dataRootPath } from "@mailwoman/core/data-root"
import { groupTuplesByTag } from "@mailwoman/core/decoder"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { realPath } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFile, writeLocalJSONLFile } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { gitHead } from "@mailwoman/core/repo/git"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { resolveWeights } from "@mailwoman/neural/weights"
import { DEFAULT_WEIGHTS_LOCALE } from "@mailwoman/neural/weights/families"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { basename, PathBuilder } from "path-ts"
import { JSONSpliterator } from "spliterator"

import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession, type GeocodeSession } from "#geocode/session"
import { readMailwomanManifest } from "#package/metadata"
import {
	renderOpenTruthMarkdown,
	scoreOpenTruth,
	type OpenTruthPanelRow,
	type OpenTruthResultRow,
} from "#tools/eval-harness/evaluation/open-truth"

const DEFAULT_PANEL_PATH = repoRootPath("docs", "static", "benchmarks", "open-truth-panel.jsonl").toString()
const DEFAULT_RESULTS_PATH = repoRootPath("docs", "static", "benchmarks", "open-truth-results.jsonl").toString()

const EXTERNAL_HTTP_TIMEOUT_MS = 20_000
const EXTERNAL_MIN_INTERVAL_MS = 50
const PROGRESS_INTERVAL = 50

const LANE_LOCALES: Readonly<Record<string, string>> = {
	"en-us": "en-US",
	"fr-fr": "fr-FR",
	"de-de": "de-DE",
	"en-au": "en-AU",
	"en-nz": "en-NZ",
	"eu-mixed": DEFAULT_WEIGHTS_LOCALE,
}

const { values: flags } = parseArguments({
	options: {
		run: { type: "boolean", default: false },
		"live-external": { type: "boolean", default: false },
		panel: { type: "string", default: DEFAULT_PANEL_PATH },
		results: { type: "string", default: DEFAULT_RESULTS_PATH },
		out: { type: "string" },
		receipt: { type: "string" },
		"data-root": { type: "string" },
		"pelias-url": { type: "string", default: "http://127.0.0.1:4000" },
		"photon-url": { type: "string", default: "http://127.0.0.1:2323" },
		lane: { type: "string" },
		limit: { type: "string" },
	},
})

async function fetchGeoJSONTop1(client: APIClient, path: string): Promise<{ lat: number | null; lon: number | null }> {
	try {
		const response = await client.fetch<{ features?: Array<{ geometry?: { coordinates?: unknown } }> }>({ url: path })
		const coordinates = response.data?.features?.[0]?.geometry?.coordinates

		if (!Array.isArray(coordinates) || typeof coordinates[0] !== "number" || typeof coordinates[1] !== "number") {
			return { lat: null, lon: null }
		}

		return { lat: coordinates[1], lon: coordinates[0] }
	} catch {
		return { lat: null, lon: null }
	}
}

async function collectProvenance(root: PathBuilder, mode: "mailwoman-only" | "live-external") {
	const manifest = await readMailwomanManifest()
	const weights = await resolveWeights({ locale: DEFAULT_WEIGHTS_LOCALE })

	if (!weights.modelCardPath) {
		throw new Error("open-truth: resolved base weights bundle ships no model card.")
	}

	const card = await readLocalJSONFile<{ name: string; version: string }>(weights.modelCardPath)
	const candidatePath = wofDatabaseRoot(root)("candidate.db")

	return {
		harness: "packages/mailwoman/tools/dev-tools/benchmark/open-truth.run.ts",
		ranAt: new Date().toISOString(),
		mode,
		gitHead: await gitHead(repoRootPath()),
		mailwoman: manifest.version,
		model: basename(await realPath(weights.modelPath)),
		modelCard: `${card.name}@${card.version}`,
		gazetteer: basename(await realPath(candidatePath)),
		dataRoot: root.toString(),
	}
}

async function runBenchmark(): Promise<void> {
	const root = flags["data-root"] ? PathBuilder.from(flags["data-root"]) : dataRootPath()
	const panelAll = await JSONSpliterator.fromAsync<OpenTruthPanelRow>(flags.panel).toArray()

	const filtered = flags.lane
		? panelAll.filter((row) => row.locale.toLowerCase() === flags.lane!.toLowerCase())
		: panelAll

	const panel = flags.limit ? filtered.slice(0, Number(flags.limit)) : filtered

	const recordedByID = new Map<string, OpenTruthResultRow>()

	if (!flags["live-external"]) {
		const recorded = await JSONSpliterator.fromAsync<OpenTruthResultRow>(flags.results).toArray()

		for (const row of recorded) {
			recordedByID.set(row.id, row)
		}
	}

	const peliasClient = flags["live-external"]
		? new APIClient({
				displayName: "open-truth:pelias",
				minRequestIntervalMs: EXTERNAL_MIN_INTERVAL_MS,
				axios: { baseURL: flags["pelias-url"], timeout: EXTERNAL_HTTP_TIMEOUT_MS },
			})
		: null

	const photonClient = flags["live-external"]
		? new APIClient({
				displayName: "open-truth:photon",
				minRequestIntervalMs: EXTERNAL_MIN_INTERVAL_MS,
				axios: { baseURL: flags["photon-url"], timeout: EXTERNAL_HTTP_TIMEOUT_MS },
			})
		: null

	const sessions = new Map<string, GeocodeSession>()
	const results: OpenTruthResultRow[] = []

	try {
		for (let i = 0; i < panel.length; i++) {
			const row = panel[i]!
			const locale = LANE_LOCALES[row.locale.toLowerCase()] ?? DEFAULT_WEIGHTS_LOCALE
			let session = sessions.get(locale)

			if (!session) {
				session = await createGeocodeSession(createGeocodeSessionOptions({ locale, dataRoot: root }))
				sessions.set(locale, session)
			}

			const run = await session.geocode(row.input)
			const mwLat = typeof run.result.lat === "number" ? run.result.lat : null
			const mwLon = typeof run.result.lon === "number" ? run.result.lon : null
			const mwKm = mwLat !== null && mwLon !== null ? haversine(row.truth_lat, row.truth_lon, mwLat, mwLon) : null

			let peliasKm: number | null = null
			let photonKm: number | null = null

			if (flags["live-external"] && peliasClient && photonClient) {
				const pe = await fetchGeoJSONTop1(peliasClient, `/v1/search?text=${encodeURIComponent(row.input)}&size=1`)
				const ph = await fetchGeoJSONTop1(photonClient, `/api?q=${encodeURIComponent(row.input)}&limit=1`)

				peliasKm = pe.lat !== null && pe.lon !== null ? haversine(row.truth_lat, row.truth_lon, pe.lat, pe.lon) : null
				photonKm = ph.lat !== null && ph.lon !== null ? haversine(row.truth_lat, row.truth_lon, ph.lat, ph.lon) : null
			} else {
				const prior = recordedByID.get(row.id)

				if (!prior) {
					throw new Error(`open-truth: no recorded Pelias/Photon row for ${row.id} in ${flags.results}.`)
				}

				peliasKm = prior.pelias_km
				photonKm = prior.photon_km
			}

			results.push({
				id: row.id,
				locale: row.locale,
				country: row.country,
				truth_type: row.truth_type,
				input: row.input,
				mailwoman_km: mwKm,
				pelias_km: peliasKm,
				photon_km: photonKm,
				mailwoman_lat: mwLat,
				mailwoman_lon: mwLon,
				mailwoman_tier: run.result.resolution_tier ?? null,
				mailwoman_parse: Object.fromEntries(groupTuplesByTag(run.tree)),
			})

			if ((i + 1) % PROGRESS_INTERVAL === 0 || i + 1 === panel.length) {
				console.error(`open-truth: geocoded ${i + 1}/${panel.length}`)
			}
		}
	} finally {
		for (const session of sessions.values()) {
			await session[Symbol.asyncDispose]()
		}
	}

	if (flags.out) {
		await writeLocalJSONLFile(results, flags.out)

		console.error(`open-truth: wrote ${results.length} rows -> ${flags.out}`)
	}

	const report = scoreOpenTruth(results)

	if (flags.receipt) {
		const provenance = await collectProvenance(root, flags["live-external"] ? "live-external" : "mailwoman-only")

		await writeLocalJSONFile({ provenance, report }, flags.receipt)

		console.error(`open-truth: wrote receipt -> ${flags.receipt}`)
	}

	process.stdout.write(renderOpenTruthMarkdown(report))
}

async function scoreCommitted(): Promise<void> {
	const rows = await JSONSpliterator.fromAsync<OpenTruthResultRow>(flags.results).toArray()

	process.stdout.write(renderOpenTruthMarkdown(scoreOpenTruth(rows)))
}

await (flags.run ? runBenchmark() : scoreCommitted())
