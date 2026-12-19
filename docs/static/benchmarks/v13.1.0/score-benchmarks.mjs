#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Standalone zero-network offline scorer for the Mailwoman v13.1.0 Option 2 global benchmark.
 *
 * Reads gzipped (`.jsonl.gz`) or plain (`.jsonl`) panels and frozen engine answers under `--root`,
 * falling back to the shared frozen panels and competitor baselines under `../v12.5.0/`.
 *
 * Usage:
 * - `node docs/static/benchmarks/v13.1.0/score-benchmarks.mjs --require-all`
 * - `node docs/static/benchmarks/v13.1.0/score-benchmarks.mjs --require-all --write`
 */

/* oxlint-disable typescript/no-restricted-imports -- standalone offline scorer (node builtins only) */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { gunzipSync } from "node:zlib"
/* oxlint-enable typescript/no-restricted-imports */

import {
	clusterPairedBootstrapCI,
	computeClusterICC,
	exactMcNemar,
	groupBy,
	haversineM,
	holmAdjust,
	quantile,
	round,
	sortedEntries,
	wilsonCI,
} from "./stats.mjs"

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))

const { values: cli } = parseArgs({
	options: {
		root: { type: "string", default: SCRIPT_DIR },
		out: { type: "string", default: "" },
		write: { type: "boolean", default: false },
		"require-all": { type: "boolean", default: false },
		"bootstrap-iters": { type: "string", default: "1000" },
	},
	strict: true,
})

const SHARED_BASELINE_ROOT = join(cli.root, "..", "v12.5.0")

const PANELS_DIR = existsSync(join(cli.root, "panels"))
	? join(cli.root, "panels")
	: join(SHARED_BASELINE_ROOT, "panels")

const ANSWERS_DIR = join(cli.root, "answers")
const OUT_DIR = cli.out || cli.root
const BOOTSTRAP_ITERS = Number(cli["bootstrap-iters"]) || 1000
const FULL_ENGINES = ["mailwoman-permissive", "mailwoman-plus-osm", "pelias-planet", "photon-1.3.0"]
const ALL_ENGINES = [...FULL_ENGINES, "nominatim-osmf-planet"]

const PANEL_FILES = [
	"tier-a1-rooftop.jsonl",
	"tier-a2-perturbations.jsonl",
	"tier-b-worldwide.jsonl",
	"tier-c-gauntlet-external.jsonl",
	"tier-d-abstention-esoteric.jsonl",
]

const PERTURBATIONS = [
	"canonical",
	"plus_unknown_venue",
	"plus_secondary_unit",
	"no_commas_abbreviated",
	"drop_postcode",
	"drop_house_number",
]

const C = { pct: 100, km: 1000, lowN: 50, qMed: 0.5, q90: 0.9, padEng: 22, maxEx: 3 }

const TH = {
	all: [100, 1000, 5000, 25_000],
	fine: [100, 1000],
	coarse: [1000, 5000, 25_000],
	settle: [5000, 25_000],
	poi: [1000, 5000],
	multi: [100, 1000, 5000],
}

const print = (line) => process.stdout.write(`${line}\n`)
// oxlint-disable-next-line no-restricted-properties -- standalone offline scorer where corrupt JSON must throw
const parseJSON = (text) => JSON.parse(text)
const readJSON = (p) => (existsSync(p) ? parseJSON(readFileSync(p, "utf8")) : null)

function readJSONL(filePath) {
	const raw = existsSync(filePath)
		? readFileSync(filePath, "utf8")
		: existsSync(`${filePath}.gz`)
			? gunzipSync(readFileSync(`${filePath}.gz`)).toString("utf8")
			: null

	if (raw == null) {
		return []
	}

	// oxlint-disable-next-line mailwoman/prefer-spliterator -- standalone offline scorer outside workspace imports
	const lines = raw.split("\n")

	return lines
		.map((l) => l.trim())
		.filter(Boolean)
		.map(parseJSON)
}

function loadEngineAnswers(engine) {
	const localDir = join(ANSWERS_DIR, engine)
	const sharedDir = join(SHARED_BASELINE_ROOT, "answers", engine)
	const dir = existsSync(localDir) ? localDir : sharedDir

	if (!existsSync(dir)) {
		return null
	}

	const stems = new Set(
		readdirSync(dir)
			.filter((entry) => entry.endsWith(".jsonl") || entry.endsWith(".jsonl.gz"))
			.map((entry) => (entry.endsWith(".gz") ? entry.slice(0, -".gz".length) : entry))
	)

	if (!stems.size) {
		return null
	}

	const byId = new Map()

	for (const stem of [...stems].toSorted()) {
		for (const row of readJSONL(join(dir, stem))) {
			byId.set(row.id, row)
		}
	}

	return { engine, byId, ops: readJSON(join(dir, "ops.json")) }
}

function evaluateRow(panelRow, ans) {
	if (!ans?.ok || ans.lat == null || ans.lon == null || !Number.isFinite(ans.lat) || !Number.isFinite(ans.lon)) {
		return { empty: true, distM: null }
	}

	return panelRow.expect_abstain
		? { empty: false, distM: null }
		: { empty: false, distM: haversineM(panelRow.lat, panelRow.lon, ans.lat, ans.lon) }
}

function scoreCoordGroup(rows, engineData, thresholds = TH.all) {
	const n = rows.length
	const hits = new Map(thresholds.map((t) => [t, 0]))
	let tolHits = 0
	let empty = 0
	const dists = []

	for (const r of rows) {
		const ev = evaluateRow(r, engineData.byId.get(r.id))

		if (ev.empty) {
			empty += 1

			continue
		}

		dists.push(ev.distM)

		for (const t of thresholds) {
			if (ev.distM <= t) {
				hits.set(t, hits.get(t) + 1)
			}
		}

		tolHits += Number(ev.distM <= (r.tolerance_m ?? C.km))
	}

	const sortedDists = dists.toSorted((a, b) => a - b)

	const out = {
		n,
		low_n: n < C.lowN,
		empty,
		empty_pct: round((empty / Math.max(1, n)) * C.pct, 2),
		within_tol: { hits: tolHits, ...wilsonCI(tolHits, n) },
		median_m: round(quantile(sortedDists, C.qMed), 1),
		p90_m: round(quantile(sortedDists, C.q90), 1),
	}

	for (const t of thresholds) {
		const k = hits.get(t)
		out[t < C.km ? `le_${t}m` : `le_${t / C.km}km`] = { hits: k, ...wilsonCI(k, n) }
	}

	return out
}

function scoreAbstainGroup(rows, engineData) {
	const n = rows.length
	const abstained = rows.filter((r) => evaluateRow(r, engineData.byId.get(r.id)).empty).length

	return { n, low_n: n < C.lowN, abstained, hallucinated: n - abstained, ...wilsonCI(abstained, n) }
}

function pairedComparison(rows, dataA, dataB, thresholdM, useRowTol = false, clusterBoot = true) {
	const makeHit = (data) => (r) => {
		const ev = evaluateRow(r, data.byId.get(r.id))

		return r.expect_abstain
			? ev.empty
			: !ev.empty && ev.distM <= (useRowTol ? (r.tolerance_m ?? thresholdM) : thresholdM)
	}

	const hitA = makeHit(dataA)
	const hitB = makeHit(dataB)
	let n10 = 0
	let n01 = 0
	let aHits = 0
	let bHits = 0

	for (const r of rows) {
		const a = hitA(r)
		const b = hitB(r)
		aHits += Number(a)
		bHits += Number(b)
		n10 += Number(a && !b)
		n01 += Number(!a && b)
	}

	const n = rows.length
	const denom = Math.max(1, n)

	return {
		n,
		a_pct: round((aHits / denom) * C.pct, 2),
		b_pct: round((bHits / denom) * C.pct, 2),
		delta_pp: round(((aHits - bHits) / denom) * C.pct, 2),
		n10,
		n01,
		discordant_pct: round(((n10 + n01) / denom) * C.pct, 2),
		mcnemar_p: exactMcNemar(n10, n01),
		cluster_boot: clusterBoot ? clusterPairedBootstrapCI(rows, hitA, hitB, BOOTSTRAP_ITERS) : null,
	}
}

// --- Load panels and frozen engine answers ---
const bySuite = new Map(PANEL_FILES.map((file) => [file, readJSONL(join(PANELS_DIR, file))]))
const allRows = [...bySuite.values()].flat()
const allRowsById = new Map(allRows.map((r) => [r.id, r]))
let subsampleRows = readJSONL(join(PANELS_DIR, "nominatim-subsample-2000.jsonl"))

if (!subsampleRows.length) {
	const subsampleIDs = readJSON(join(PANELS_DIR, "subsample-2000-ids.json"))

	if (Array.isArray(subsampleIDs)) {
		subsampleRows = subsampleIDs.map((id) => allRowsById.get(id)).filter(Boolean)
	}
}

const engines = new Map()

for (const name of ALL_ENGINES) {
	const loaded = loadEngineAnswers(name)

	if (loaded) {
		engines.set(name, loaded)
	} else if (cli["require-all"]) {
		throw new Error(`Missing required engine answers: ${name}`)
	}
}

const activeFull = FULL_ENGINES.filter((e) => engines.has(e))
const activeAll = ALL_ENGINES.filter((e) => engines.has(e))

print(
	`Loaded ${allRows.length} main rows + ${subsampleRows.length} subsample rows. Engines present: ${activeAll.join(", ")}`
)

const scoreCoord = (rows, list, thresholds) =>
	Object.fromEntries(list.map((e) => [e, scoreCoordGroup(rows, engines.get(e), thresholds)]))

const scoreAbstain = (rows, list) => Object.fromEntries(list.map((e) => [e, scoreAbstainGroup(rows, engines.get(e))]))

const summarizeByKey = (rows, keyFn, list, thresholds) =>
	Object.fromEntries(
		sortedEntries(groupBy(rows, keyFn)).map(([k, grp]) => [
			k,
			{
				n: grp.length,
				countries: new Set(grp.map((r) => r.country)).size,
				low_n: grp.length < C.lowN,
				engines: scoreCoord(grp, list, thresholds),
			},
		])
	)

// 1. Tier A1: Rooftop
const tierA1 = bySuite.get("tier-a1-rooftop.jsonl") ?? []

const a1ByProv = Object.fromEntries(
	[...groupBy(tierA1, (r) => r.provenance_arm)].map(([prov, rows]) => [
		prov,
		{ n: rows.length, countries: new Set(rows.map((r) => r.country)).size, engines: scoreCoord(rows, activeFull) },
	])
)

const a1ByCountry = {}
const mcnemarPel1k = []
const mcnemarPel100 = []
const mcnemarPho1k = []
const mwOsm = engines.get("mailwoman-plus-osm")
const pel = engines.get("pelias-planet")
const pho = engines.get("photon-1.3.0")

for (const [cc, rows] of sortedEntries(groupBy(tierA1, (r) => r.country))) {
	const paired = {}

	if (mwOsm && pel) {
		paired.mw_osm_vs_pelias_1km = pairedComparison(rows, mwOsm, pel, TH.all[1], false, false)
		paired.mw_osm_vs_pelias_100m = pairedComparison(rows, mwOsm, pel, TH.all[0], false, false)
		mcnemarPel1k.push({ key: cc, p: paired.mw_osm_vs_pelias_1km.mcnemar_p })
		mcnemarPel100.push({ key: cc, p: paired.mw_osm_vs_pelias_100m.mcnemar_p })
	}

	if (mwOsm && pho) {
		paired.mw_osm_vs_photon_1km = pairedComparison(rows, mwOsm, pho, TH.all[1], false, false)
		mcnemarPho1k.push({ key: cc, p: paired.mw_osm_vs_photon_1km.mcnemar_p })
	}

	a1ByCountry[cc] = {
		country: cc,
		continent: rows[0]?.continent ?? null,
		provenance_arm: rows[0]?.provenance_arm ?? null,
		n: rows.length,
		engines: scoreCoord(rows, activeFull),
		paired,
	}
}

const [holmPel1k, holmPel100, holmPho1k] = [mcnemarPel1k, mcnemarPel100, mcnemarPho1k].map(holmAdjust)

for (const [cc, entry] of Object.entries(a1ByCountry)) {
	for (const [field, map] of [
		["mw_osm_vs_pelias_1km", holmPel1k],
		["mw_osm_vs_pelias_100m", holmPel100],
		["mw_osm_vs_photon_1km", holmPho1k],
	]) {
		if (entry.paired[field]) {
			entry.paired[field].p_holm = map.get(cc)
		}
	}
}

const a1ByShape = Object.fromEntries(
	sortedEntries(groupBy(tierA1, (r) => r.shape_id)).map(([shape, rows]) => [
		shape,
		{ n: rows.length, engines: scoreCoord(rows, activeFull) },
	])
)

const a1USStates = Object.fromEntries(
	sortedEntries(
		groupBy(
			tierA1.filter((r) => r.country === "US"),
			(r) => r.admin1
		)
	).map(([st, rows]) => [
		st,
		{ n: rows.length, low_n: rows.length < C.lowN, engines: scoreCoord(rows, activeFull, TH.fine) },
	])
)

const a1OverallPaired = {}

if (mwOsm) {
	for (const opp of ["pelias-planet", "photon-1.3.0", "mailwoman-permissive"].filter((e) => engines.has(e))) {
		a1OverallPaired[`mw_osm_vs_${opp}_1km`] = pairedComparison(tierA1, mwOsm, engines.get(opp), TH.all[1])
		a1OverallPaired[`mw_osm_vs_${opp}_100m`] = pairedComparison(tierA1, mwOsm, engines.get(opp), TH.all[0])
	}
}

// 2. Tier A2: Disjoint paired perturbations
const tierA2 = bySuite.get("tier-a2-perturbations.jsonl") ?? []
const a2ByBase = groupBy(tierA2, (r) => r.base_id)
const a2ByPerturbation = {}

for (const pert of PERTURBATIONS) {
	const rows = tierA2.filter((r) => r.perturbation === pert)

	if (!rows.length) {
		continue
	}

	const pairedCanon =
		pert === "canonical"
			? []
			: rows
					.map((r) => ({
						cluster_id: r.base_id,
						pert: r,
						canon: (a2ByBase.get(r.base_id) ?? []).find((x) => x.perturbation === "canonical"),
					}))
					.filter((p) => p.canon)

	a2ByPerturbation[pert] = {
		n: rows.length,
		engines: Object.fromEntries(
			activeFull.map((e) => {
				const data = engines.get(e)

				const hitAt = (tol, key) => (p) => {
					const ev = evaluateRow(p[key], data.byId.get(p[key].id))

					return !ev.empty && ev.distM <= tol
				}

				return [
					e,
					{
						...scoreCoordGroup(rows, data, TH.fine),
						paired_vs_canonical_1km:
							pert === "canonical"
								? null
								: clusterPairedBootstrapCI(
										pairedCanon,
										hitAt(TH.all[1], "pert"),
										hitAt(TH.all[1], "canon"),
										BOOTSTRAP_ITERS
									),
						paired_vs_canonical_100m:
							pert === "canonical"
								? null
								: clusterPairedBootstrapCI(
										pairedCanon,
										hitAt(TH.all[0], "pert"),
										hitAt(TH.all[0], "canon"),
										BOOTSTRAP_ITERS
									),
					},
				]
			})
		),
	}
}

const a2Clustering = Object.fromEntries(
	activeFull.map((e) => {
		const data = engines.get(e)

		return [
			e,
			computeClusterICC(tierA2, (r) => {
				const ev = evaluateRow(r, data.byId.get(r.id))

				return !ev.empty && ev.distM <= TH.all[1]
			}),
		]
	})
)

const a2ByCountry = Object.fromEntries(
	sortedEntries(groupBy(tierA2, (r) => r.country)).map(([cc, rows]) => [
		cc,
		{
			country: cc,
			n: rows.length,
			bases: new Set(rows.map((r) => r.base_id)).size,
			engines: scoreCoord(rows, activeFull, TH.fine),
		},
	])
)

// 3. Tier B: Worldwide, Tier C: Gauntlet and external, Tier D: Abstention and esoteric
const tierB = bySuite.get("tier-b-worldwide.jsonl") ?? []

const [b1Rows, b2Rows, b3aRows, b3bRows] = [
	"B1_settlement",
	"B2_civic_poi",
	"B3a_multilingual_address",
	"B3b_multilingual_place",
].map((k) => tierB.filter((r) => r.sub_tier === k))

const tierBSummary = {
	B1_settlement: {
		n: b1Rows.length,
		countries: new Set(b1Rows.map((r) => r.country)).size,
		overall: scoreCoord(b1Rows, activeFull, TH.coarse),
		by_continent: summarizeByKey(b1Rows, (r) => r.continent || "Other", activeFull, TH.coarse),
		by_settlement_band: summarizeByKey(b1Rows, (r) => r.settlement_band || "unknown", activeFull, TH.coarse),
		by_country: summarizeByKey(b1Rows, (r) => r.country, activeFull, TH.settle),
	},
	B2_civic_poi: {
		n: b2Rows.length,
		countries: new Set(b2Rows.map((r) => r.country)).size,
		overall: scoreCoord(b2Rows, activeFull, TH.all),
		by_continent: summarizeByKey(b2Rows, (r) => r.continent || "Other", activeFull, TH.coarse),
		by_category: summarizeByKey(b2Rows, (r) => r.poi_category || "unknown", activeFull, TH.coarse),
		by_country: summarizeByKey(b2Rows, (r) => r.country, activeFull, TH.poi),
	},
	B3a_multilingual_address: {
		n: b3aRows.length,
		countries: new Set(b3aRows.map((r) => r.country)).size,
		overall: scoreCoord(b3aRows, activeFull, TH.all),
		by_script: summarizeByKey(b3aRows, (r) => r.script || "Unknown", activeFull, TH.all),
		by_country: summarizeByKey(b3aRows, (r) => r.country, activeFull, TH.multi),
	},
	B3b_multilingual_place: {
		n: b3bRows.length,
		countries: new Set(b3bRows.map((r) => r.country)).size,
		overall: scoreCoord(b3bRows, activeFull, TH.coarse),
		by_script: summarizeByKey(b3bRows, (r) => r.script || "Unknown", activeFull, TH.coarse),
	},
}

const tierC = bySuite.get("tier-c-gauntlet-external.jsonl") ?? []

const [c1Pass, c1Target, c2Rows] = ["C1_gauntlet_pass", "C1_gauntlet_target", "C2_pelias_acceptance"].map((k) =>
	tierC.filter((r) => r.sub_tier === k)
)

const c1All = tierC.filter((r) => r.sub_tier === "C1_gauntlet_pass" || r.sub_tier === "C1_gauntlet_target")

const tierCSummary = {
	C1_gauntlet_all: {
		n: c1All.length,
		countries: new Set(c1All.map((r) => r.country)).size,
		overall: scoreCoord(c1All, activeFull, TH.all),
		by_tol_band: summarizeByKey(
			c1All,
			(r) => ((r.tolerance_m ?? C.km) <= C.km ? "fine_le_1km" : "coarse_gt_1km"),
			activeFull,
			TH.coarse
		),
		by_continent: summarizeByKey(c1All, (r) => r.continent || "Other", activeFull, TH.coarse),
	},
	C1_gauntlet_pass: { n: c1Pass.length, overall: scoreCoord(c1Pass, activeFull, TH.all) },
	C1_gauntlet_target: { n: c1Target.length, overall: scoreCoord(c1Target, activeFull, TH.all) },
	C2_pelias_acceptance: {
		n: c2Rows.length,
		overall: scoreCoord(c2Rows, activeFull, TH.all),
		by_query_kind: summarizeByKey(c2Rows, (r) => r.query_kind || "unknown", activeFull, TH.all),
	},
}

const tierD = bySuite.get("tier-d-abstention-esoteric.jsonl") ?? []

const [d1Rows, d2Coord, d2Spatial] = ["D1_abstention", "D2_esoteric_coord", "D2_esoteric_spatial_abstain"].map((k) =>
	tierD.filter((r) => r.sub_tier === k)
)

const tierDSummary = {
	D1_abstention: {
		n: d1Rows.length,
		overall: scoreAbstain(d1Rows, activeFull),
		by_stratum: Object.fromEntries(
			sortedEntries(groupBy(d1Rows, (r) => r.stratum || "unknown")).map(([st, grp]) => [
				st,
				{ n: grp.length, engines: scoreAbstain(grp, activeFull) },
			])
		),
		by_script_family: Object.fromEntries(
			[...groupBy(d1Rows, (r) => (r.script === "Latn" ? "Latin" : "Non-Latin"))].map(([sf, grp]) => [
				sf,
				{ n: grp.length, engines: scoreAbstain(grp, activeFull) },
			])
		),
	},
	D2_esoteric_coord: {
		n: d2Coord.length,
		overall: scoreCoord(d2Coord, activeFull, TH.fine),
		by_stratum: summarizeByKey(d2Coord, (r) => r.stratum || "unknown", activeFull, TH.fine),
	},
	D2_esoteric_spatial_abstain: { n: d2Spatial.length, overall: scoreAbstain(d2Spatial, activeFull) },
}

// 4. Five-engine paired subsample (2,000 ID-matched rows)
const subSlices = [
	["A1_all", (r) => r.tier === "A1", "coord", TH.all[1], false],
	[
		"A1_shared_national_register",
		(r) => r.tier === "A1" && r.provenance_arm === "shared_national_register",
		"coord",
		TH.all[1],
		false,
	],
	[
		"A1_independent_or_osm_only",
		(r) => r.tier === "A1" && r.provenance_arm === "independent_or_osm_only",
		"coord",
		TH.all[1],
		false,
	],
	...PERTURBATIONS.map((p) => [`A2_${p}`, (r) => r.tier === "A2" && r.perturbation === p, "coord", TH.all[1], false]),
	["B1_settlement", (r) => r.sub_tier === "B1_settlement", "coord", TH.all[2], false],
	["B2_civic_poi", (r) => r.sub_tier === "B2_civic_poi", "coord", TH.all[1], false],
	["B3a_multilingual_address", (r) => r.sub_tier === "B3a_multilingual_address", "coord", TH.all[1], false],
	["B3b_multilingual_place", (r) => r.sub_tier === "B3b_multilingual_place", "coord", TH.all[2], false],
	[
		"C1_gauntlet",
		(r) => r.sub_tier === "C1_gauntlet_pass" || r.sub_tier === "C1_gauntlet_target",
		"coord",
		TH.all[1],
		true,
	],
	["C2_pelias_acceptance", (r) => r.sub_tier === "C2_pelias_acceptance", "coord", TH.all[1], false],
	["D1_abstention", (r) => r.sub_tier === "D1_abstention", "abstain", TH.all[1], false],
	["D2_esoteric_coord", (r) => r.sub_tier === "D2_esoteric_coord", "coord", TH.all[0], true],
	["D2_esoteric_spatial_abstain", (r) => r.sub_tier === "D2_esoteric_spatial_abstain", "abstain", TH.all[1], false],
]

const nom = engines.get("nominatim-osmf-planet")

const subsampleSummary = {
	n: subsampleRows.length,
	engines_present: activeAll,
	slices: Object.fromEntries(
		subSlices.map(([key, pred, kind, tol, useRowTol]) => {
			const rows = subsampleRows.filter(pred)

			return [
				key,
				{
					n: rows.length,
					kind,
					engines: kind === "abstain" ? scoreAbstain(rows, activeAll) : scoreCoord(rows, activeAll, TH.all),
					paired_vs_nominatim: nom
						? Object.fromEntries(
								activeFull.map((e) => [e, pairedComparison(rows, engines.get(e), nom, tol, useRowTol, true)])
							)
						: {},
				},
			]
		})
	),
}

// 5. Operational footprint and weakness diagnostics
const ops = Object.fromEntries(activeAll.map((e) => [e, engines.get(e).ops]))

const diagnostics = {
	tier_a1_worst_countries_mw_osm_1km: [],
	tier_a1_worst_shapes_mw_osm_1km: [],
	tier_b2_worst_categories_mw_osm_1km: [],
	concrete_failures_where_competitor_won: [],
}

if (mwOsm) {
	diagnostics.tier_a1_worst_countries_mw_osm_1km = Object.values(a1ByCountry)
		.map((c) => ({
			country: c.country,
			n: c.n,
			provenance_arm: c.provenance_arm,
			mw_osm_1km: c.engines["mailwoman-plus-osm"].le_1km.pct,
			mw_osm_100m: c.engines["mailwoman-plus-osm"].le_100m.pct,
			pelias_1km: c.engines["pelias-planet"]?.le_1km.pct ?? null,
			photon_1km: c.engines["photon-1.3.0"]?.le_1km.pct ?? null,
			delta_vs_pelias_1km: c.paired.mw_osm_vs_pelias_1km?.delta_pp ?? null,
			p_holm_vs_pelias_1km: c.paired.mw_osm_vs_pelias_1km?.p_holm ?? null,
		}))
		.toSorted((a, b) => a.mw_osm_1km - b.mw_osm_1km)

	diagnostics.tier_a1_worst_shapes_mw_osm_1km = Object.entries(a1ByShape)
		.map(([shape, s]) => ({
			shape,
			n: s.n,
			mw_osm_1km: s.engines["mailwoman-plus-osm"].le_1km.pct,
			mw_osm_100m: s.engines["mailwoman-plus-osm"].le_100m.pct,
			pelias_1km: s.engines["pelias-planet"]?.le_1km.pct ?? null,
			photon_1km: s.engines["photon-1.3.0"]?.le_1km.pct ?? null,
		}))
		.toSorted((a, b) => a.mw_osm_1km - b.mw_osm_1km)

	diagnostics.tier_b2_worst_categories_mw_osm_1km = Object.entries(tierBSummary.B2_civic_poi.by_category)
		.map(([category, s]) => ({
			category,
			n: s.n,
			mw_osm_1km: s.engines["mailwoman-plus-osm"].le_1km.pct,
			pelias_1km: s.engines["pelias-planet"]?.le_1km.pct ?? null,
			photon_1km: s.engines["photon-1.3.0"]?.le_1km.pct ?? null,
		}))
		.toSorted((a, b) => a.mw_osm_1km - b.mw_osm_1km)

	const examplesByCountry = new Map()

	for (const r of [...tierA1, ...b2Rows, ...b3aRows]) {
		const mwEv = evaluateRow(r, mwOsm.byId.get(r.id))

		if (!mwEv.empty && mwEv.distM <= C.km) {
			continue
		}

		const pelEv = pel ? evaluateRow(r, pel.byId.get(r.id)) : null
		const phoEv = pho ? evaluateRow(r, pho.byId.get(r.id)) : null

		if (!(pelEv && !pelEv.empty && pelEv.distM <= C.km) && !(phoEv && !phoEv.empty && phoEv.distM <= C.km)) {
			continue
		}

		const key = `${r.sub_tier}:${r.country}`
		const count = examplesByCountry.get(key) ?? 0

		if (count >= C.maxEx) {
			continue
		}

		examplesByCountry.set(key, count + 1)
		const mwAns = mwOsm.byId.get(r.id)

		diagnostics.concrete_failures_where_competitor_won.push({
			id: r.id,
			sub_tier: r.sub_tier,
			country: r.country,
			shape_id: r.shape_id,
			query: r.query,
			truth: [r.lat, r.lon],
			mw_osm_dist_m: mwEv.empty ? "empty" : round(mwEv.distM, 1),
			mw_osm_label: mwAns?.label ?? null,
			mw_osm_layer: mwAns?.layer ?? null,
			pelias_dist_m: pelEv ? (pelEv.empty ? "empty" : round(pelEv.distM, 1)) : null,
			photon_dist_m: phoEv ? (phoEv.empty ? "empty" : round(phoEv.distM, 1)) : null,
		})
	}
}

const summary = {
	generated_at: new Date().toISOString(),
	total_main_queries: allRows.length,
	total_subsample_queries: subsampleRows.length,
	engines_full: activeFull,
	engines_all: activeAll,
	ops,
	tier_a1_rooftop: {
		n: tierA1.length,
		countries: Object.keys(a1ByCountry).length,
		overall: scoreCoord(tierA1, activeFull),
		overall_paired: a1OverallPaired,
		by_provenance_arm: a1ByProv,
		by_country: a1ByCountry,
		by_shape: a1ByShape,
		us_by_state: a1USStates,
	},
	tier_a2_perturbations: {
		n: tierA2.length,
		bases: a2ByBase.size,
		countries: Object.keys(a2ByCountry).length,
		clustering_1km: a2Clustering,
		by_perturbation: a2ByPerturbation,
		by_country: a2ByCountry,
	},
	tier_b_worldwide: tierBSummary,
	tier_c_gauntlet_external: tierCSummary,
	tier_d_abstention_esoteric: tierDSummary,
	five_engine_subsample_2000: subsampleSummary,
}

if (cli.write) {
	mkdirSync(OUT_DIR, { recursive: true })
	// oxlint-disable-next-line no-restricted-properties -- standalone offline scorer writes formatted JSON
	writeFileSync(join(OUT_DIR, "scores-summary.json"), `${JSON.stringify(summary, null, "\t")}\n`)
	// oxlint-disable-next-line no-restricted-properties -- standalone offline scorer writes formatted JSON
	writeFileSync(join(OUT_DIR, "diagnostics-weaknesses.json"), `${JSON.stringify(diagnostics, null, "\t")}\n`)
}

const headlines = [
	[
		`Tier A1 Rooftop (n=${tierA1.length}, ${Object.keys(a1ByCountry).length} countries):`,
		summary.tier_a1_rooftop.overall,
		(s) =>
			`<=100m=${s.le_100m.pct}% [${s.le_100m.lo},${s.le_100m.hi}] | <=1km=${s.le_1km.pct}% [${s.le_1km.lo},${s.le_1km.hi}] | empty=${s.empty_pct}% | med=${s.median_m}m`,
	],
	[
		`Tier B1 Settlement (n=${b1Rows.length}, ${tierBSummary.B1_settlement.countries} countries):`,
		tierBSummary.B1_settlement.overall,
		(s) => `<=5km=${s.le_5km.pct}% [${s.le_5km.lo},${s.le_5km.hi}] | <=25km=${s.le_25km.pct}% | empty=${s.empty_pct}%`,
	],
	[
		`Tier B2 Civic POIs (n=${b2Rows.length}, ${tierBSummary.B2_civic_poi.countries} countries):`,
		tierBSummary.B2_civic_poi.overall,
		(s) => `<=1km=${s.le_1km.pct}% [${s.le_1km.lo},${s.le_1km.hi}] | <=5km=${s.le_5km.pct}% | empty=${s.empty_pct}%`,
	],
	[
		`Tier C1 Gauntlet All (n=${c1All.length}, ${tierCSummary.C1_gauntlet_all.countries} countries):`,
		tierCSummary.C1_gauntlet_all.overall,
		(s) =>
			`within_tol=${s.within_tol.pct}% [${s.within_tol.lo},${s.within_tol.hi}] | <=1km=${s.le_1km.pct}% | empty=${s.empty_pct}%`,
	],
	[
		`Tier D1 Abstention (n=${d1Rows.length}):`,
		tierDSummary.D1_abstention.overall,
		(s) => `abstained=${s.pct}% (${s.abstained}/${s.n}) [${s.lo},${s.hi}]`,
	],
]

print("\n=== MAILWOMAN v13.1.0 OPTION 2 HEADLINE SUMMARY ===")

for (const [title, group, format] of headlines) {
	print(title)

	for (const e of activeFull) {
		print(`  ${e.padEnd(C.padEng)} ${format(group[e])}`)
	}
}

if (cli.write) {
	print(`Wrote ${join(OUT_DIR, "scores-summary.json")} and diagnostics-weaknesses.json`)
}
