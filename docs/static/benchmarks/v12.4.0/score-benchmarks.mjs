#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Standalone zero-network offline scorer for the v12.4.0 full-planet seven-suite benchmark archive.
 *
 * Reads the seven panel JSONL files and frozen per-engine answer JSONL files in this
 * directory, plus the August 2026 baseline at `../open-truth-results.jsonl`.
 * All five engines cover the full planet across every suite, with no partial-country Pelias exclusion.
 *
 * Usage:
 * - `node docs/static/benchmarks/v12.4.0/score-benchmarks.mjs`
 * - `node docs/static/benchmarks/v12.4.0/score-benchmarks.mjs --write`
 */

/* oxlint-disable typescript/no-restricted-imports -- standalone offline scorer (node builtins only) */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
/* oxlint-enable typescript/no-restricted-imports */

const BENCH_DIR = dirname(fileURLToPath(import.meta.url))
const REL_AUG_2026_PATH = join(BENCH_DIR, "..", "open-truth-results.jsonl")
const CWD_AUG_2026_PATH = join(process.cwd(), "docs", "static", "benchmarks", "open-truth-results.jsonl")
const AUG_2026_RESULTS_PATH = existsSync(REL_AUG_2026_PATH) ? REL_AUG_2026_PATH : CWD_AUG_2026_PATH

const { values: flags } = parseArgs({
	options: { write: { type: "boolean", default: false } },
})

const ENGINES = [
	"mailwoman-12.4.0-permissive",
	"mailwoman-12.4.0-plus-osm",
	"pelias-planet",
	"photon-1.3.0",
	"nominatim-osmf-planet",
]

const GLOBAL_ENGINES = [
	"mailwoman-12.4.0-permissive",
	"mailwoman-12.4.0-plus-osm",
	"pelias-planet",
	"photon-1.3.0",
	"nominatim-osmf-planet",
]

const FULL_LOCAL_ENGINES = ["mailwoman-12.4.0-permissive", "mailwoman-12.4.0-plus-osm", "pelias-planet", "photon-1.3.0"]

const SUITES = [
	"open-truth-297",
	"perturbation-ablation",
	"pelias-acceptance",
	"abstention-precision",
	"multilingual-scripts",
	"worldwide-coverage",
	"esoteric-spatial-inputs",
]

const PERTS = [
	"canonical",
	"plus_unknown_venue",
	"plus_secondary_unit",
	"no_commas_abbreviated",
	"drop_postcode",
	"drop_house_number",
]

const CONTINENTS = ["Africa", "Asia", "Europe", "North America", "South America", "Oceania"]

const ESOTERIC_COORD_STRATA = [
	"plus_code_global",
	"plus_code_local",
	"coordinates_decimal",
	"coordinates_dms",
	"h3_cell",
	"geohash_prefixed",
]

// oxlint-disable-next-line mailwoman/prefer-home -- standalone offline scorer outside workspace imports
const EARTH_RADIUS_METERS = 6_371_000
const DEGREES_PER_HALF_TURN = 180
const METERS_PER_KM = 1000
const PERCENT_SCALE = 100
const THRESHOLD = { m100: 100, km1: 1000, km5: 5000, km25: 25_000, hit: 50, miss: 5000 }
const DECIMALS = { coord: 4, km: 2 }
const SAMPLE_MAX = { suite4: 10, miss: 25, win: 15, sqHalluc: 8, defect: 3 }
const BOOTSTRAP = { seed: 20_261_206, resamples: 1000, low: 0.025, high: 0.975 }
const PCT = { p50: 50, p90: 90, p95: 95, p99: 99 }
const PAD = { engine: 28, str: 22, eso: 20, cont: 15, pct: 6, empty: 5, med: 8, p90: 9, c2: 2, c3: 3 }

function readJSONL(filePath, required = false) {
	if (!existsSync(filePath)) {
		if (required) {
			throw new Error(`Missing required benchmark file: ${filePath}`)
		}

		return []
	}

	// oxlint-disable-next-line mailwoman/prefer-spliterator -- standalone offline scorer outside workspace imports
	const lines = readFileSync(filePath, "utf8")
		.split(/\r?\n/u)
		.filter((line) => line.trim().length > 0)

	// oxlint-disable-next-line no-restricted-properties -- standalone offline scorer where corrupt JSON must throw
	return lines.map((line) => JSON.parse(line))
}

// oxlint-disable-next-line no-restricted-properties -- standalone offline scorer where corrupt JSON must throw
const readJSON = (filePath) => (existsSync(filePath) ? JSON.parse(readFileSync(filePath, "utf8")) : null)

function haversineMeters(lat1, lon1, lat2, lon2) {
	const toRad = (deg) => (deg * Math.PI) / DEGREES_PER_HALF_TURN
	const dLat = toRad(lat2 - lat1)
	const dLon = toRad(lon2 - lon1)

	const halfChordSq = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2

	return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(halfChordSq), Math.sqrt(1 - halfChordSq))
}

const percentile = (sorted, p) =>
	sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / PERCENT_SCALE) * sorted.length))] : null

// Matches `@mailwoman/core/math/random` mulberry32.
function mulberry32(seed) {
	let state = seed >>> 0

	return function () {
		state |= 0
		// oxlint-disable-next-line mailwoman/prefer-home -- standalone offline scorer outside workspace imports
		state = (state + 0x6d_2b_79_f5) | 0
		let t = Math.imul(state ^ (state >>> 15), 1 | state)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t

		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
	}
}

function hasCoordinate(answer) {
	return Boolean(answer && !answer.empty && answer.lat != null && answer.lon != null)
}

function rowDistance(row, answer) {
	return hasCoordinate(answer) ? haversineMeters(row.truth_lat, row.truth_lon, answer.lat, answer.lon) : null
}

function summarizeDistances(n, dists, lats, wTol, empty, errors) {
	const sortedDists = dists.toSorted((a, b) => a - b)
	const sortedLats = lats.toSorted((a, b) => a - b)
	const pct = (v) => (n ? (PERCENT_SCALE * v) / n : 0)
	const count = (t) => dists.filter((d) => d <= t).length
	const [w100, w1k, w5k, w25k] = [THRESHOLD.m100, THRESHOLD.km1, THRESHOLD.km5, THRESHOLD.km25].map(count)

	return {
		n,
		acc100m: pct(w100),
		acc1km: pct(w1k),
		acc5km: pct(w5k),
		acc25km: pct(w25k),
		accTol: pct(wTol),
		within100: w100,
		within1k: w1k,
		within5k: w5k,
		within25k: w25k,
		withinTol: wTol,
		empty,
		emptyPct: pct(empty),
		errors,
		medianM: percentile(sortedDists, PCT.p50),
		p90M: percentile(sortedDists, PCT.p90),
		latP50Ms: percentile(sortedLats, PCT.p50),
		latP95Ms: percentile(sortedLats, PCT.p95),
	}
}

function scoreCoordGroup(rows, ansMap) {
	let wTol = 0
	let empty = 0
	let errors = 0
	const dists = []
	const lats = []

	for (const r of rows) {
		const a = ansMap.get(r.id)
		errors += Number(Boolean(a?.error))

		if (typeof a?.latency_ms === "number") {
			lats.push(a.latency_ms)
		}

		const d = rowDistance(r, a)

		if (d == null) {
			empty += 1

			continue
		}

		dists.push(d)
		wTol += Number(d <= (r.tolerance_m ?? THRESHOLD.km1))
	}

	return summarizeDistances(rows.length, dists, lats, wTol, empty, errors)
}

function pairedBootstrapDelta(pairs, seed = BOOTSTRAP.seed, resamples = BOOTSTRAP.resamples) {
	const n = pairs.length

	if (!n) {
		return { canonPct: 0, pertPct: 0, deltaPP: 0, ciLow: 0, ciHigh: 0, n: 0 }
	}

	let cSum = 0
	let pSum = 0

	for (const [c, p] of pairs) {
		cSum += c
		pSum += p
	}

	const canonPct = (PERCENT_SCALE * cSum) / n
	const pertPct = (PERCENT_SCALE * pSum) / n
	const rng = mulberry32(seed)
	const deltas = []

	for (let b = 0; b < resamples; b += 1) {
		let diff = 0

		for (let i = 0; i < n; i += 1) {
			const idx = Math.floor(rng() * n)
			diff += pairs[idx][1] - pairs[idx][0]
		}

		deltas.push((PERCENT_SCALE * diff) / n)
	}

	const sorted = deltas.toSorted((a, b) => a - b)

	return {
		n,
		canonPct,
		pertPct,
		deltaPP: pertPct - canonPct,
		ciLow: sorted[Math.floor(BOOTSTRAP.low * resamples)],
		ciHigh: sorted[Math.floor(BOOTSTRAP.high * resamples)],
	}
}

function scoreFrozenAug2026(rawRows, field) {
	const dists = rawRows
		.filter((r) => typeof r[field] === "number" && Number.isFinite(r[field]))
		.map((r) => r[field] * METERS_PER_KM)

	const s = summarizeDistances(rawRows.length, dists, [], 0, rawRows.length - dists.length, 0)

	return {
		n: s.n,
		acc100m: s.acc100m,
		acc1km: s.acc1km,
		acc5km: s.acc5km,
		acc25km: s.acc25km,
		within100: s.within100,
		within1k: s.within1k,
		empty: s.empty,
		emptyPct: s.emptyPct,
		medianM: s.medianM,
		p90M: s.p90M,
	}
}

function buildPairedTable(rows, answersByEngine, engineList, thresholdM) {
	const byBaseCanon = new Map(rows.filter((r) => r.perturbation === "canonical").map((r) => [r.base_id, r]))
	const table = {}

	for (const e of engineList) {
		table[e] = {}
		const ansMap = answersByEngine[e]["perturbation-ablation"]

		for (const p of PERTS) {
			const sub = rows.filter((r) => r.perturbation === p)
			const pairs = []
			let emptyP = 0

			for (const r of sub) {
				const base = byBaseCanon.get(r.base_id)
				const dc = rowDistance(base, ansMap.get(base.id))
				const dp = rowDistance(r, ansMap.get(r.id))
				emptyP += Number(dp == null)
				pairs.push([Number(dc != null && dc <= thresholdM), Number(dp != null && dp <= thresholdM)])
			}

			table[e][p] = {
				...pairedBootstrapDelta(pairs, BOOTSTRAP.seed),
				emptyPct: sub.length ? (PERCENT_SCALE * emptyP) / sub.length : 0,
			}
		}
	}

	return table
}

function scoreWorldwideGroup(rows, ansMap) {
	const countriesTotal = new Set(rows.map((r) => r.country)).size

	const hitCountries = new Set(
		rows
			.filter((r) => {
				const d = rowDistance(r, ansMap.get(r.id))

				return d != null && d <= THRESHOLD.km25
			})
			.map((r) => r.country)
	)

	return {
		...scoreCoordGroup(rows, ansMap),
		countriesTotal,
		countriesCovered25km: hitCountries.size,
		countriesCoveredPct: countriesTotal ? (PERCENT_SCALE * hitCountries.size) / countriesTotal : 0,
	}
}

function scoreEsotericCoordGroup(rows, ansMap) {
	const wrongHits = rows.filter((r) => {
		const d = rowDistance(r, ansMap.get(r.id))

		return d != null && d > (r.tolerance_m ?? THRESHOLD.km1)
	}).length

	return {
		...scoreCoordGroup(rows, ansMap),
		wrongHits,
		wrongHitPct: rows.length ? (PERCENT_SCALE * wrongHits) / rows.length : 0,
	}
}

function collectGlobalMissAndWinSamples(rows, mwMap, pelMap, phoMap, nomMap, extraFields, includeLabels) {
	const misses = []
	const wins = []
	const toKM = (d) => (d == null ? "EMPTY" : Number((d / METERS_PER_KM).toFixed(DECIMALS.km)))

	for (const r of rows) {
		const [mw, pel, pho, nom] = [mwMap.get(r.id), pelMap.get(r.id), phoMap.get(r.id), nomMap.get(r.id)]

		const [mwD, pelD, phoD, nomD] = [rowDistance(r, mw), rowDistance(r, pel), rowDistance(r, pho), rowDistance(r, nom)]

		const labels = includeLabels
			? {
					pelias_label: pel?.label ?? null,
					photon_label: pho?.label ?? null,
					nominatim_label: nom?.label ?? null,
				}
			: {}

		const base = {
			id: r.id,
			...extraFields(r),
			input: r.input,
			mw_km: toKM(mwD),
			pelias_km: toKM(pelD),
			photon_km: toKM(phoD),
			nominatim_km: toKM(nomD),
			...labels,
		}

		if ((mwD == null || mwD > THRESHOLD.km25) && misses.length < SAMPLE_MAX.miss) {
			misses.push({ ...base, mw_label: mw?.label ?? null })
		}

		if (
			mwD != null &&
			mwD <= THRESHOLD.km5 &&
			(phoD == null || phoD > THRESHOLD.km25) &&
			wins.length < SAMPLE_MAX.win
		) {
			wins.push(base)
		}
	}

	return { mailwoman_misses: misses, photon_misses_mw_hits: wins }
}

function scoreEngines(engineList, rows, suite, scorer = scoreCoordGroup) {
	return Object.fromEntries(engineList.map((e) => [e, scorer(rows, answers[e][suite])]))
}

function scoreGrouped(rows, field, engineList, suite) {
	return Object.fromEntries(
		[...new Set(rows.map((r) => r[field]))].toSorted().map((key) => {
			const sub = rows.filter((r) => r[field] === key)

			return [key, { n: sub.length, ...scoreEngines(engineList, sub, suite) }]
		})
	)
}

const panels = Object.fromEntries(SUITES.map((s) => [s, readJSONL(join(BENCH_DIR, `${s}.panel.jsonl`), true)]))
const answers = {}
const ops = {}

for (const e of ENGINES) {
	answers[e] = Object.fromEntries(
		SUITES.map((s) => {
			const required = !(e === "nominatim-osmf-planet" && s === "pelias-acceptance")
			const rows = readJSONL(join(BENCH_DIR, "answers", e, `${s}.answers.jsonl`), required)

			return [s, new Map(rows.map((x) => [x.id, x]))]
		})
	)

	ops[e] = {
		core: readJSON(join(BENCH_DIR, "answers", e, "ops.json")),
		extended: readJSON(join(BENCH_DIR, "answers", e, "ops-extended.json")),
		hardware: readJSON(join(BENCH_DIR, "answers", e, "hardware-receipt.json")),
		import_ledger: readJSON(join(BENCH_DIR, "answers", e, "import-ledger.json")),
	}
}

const recognizerSuite7 = new Map(
	readJSONL(join(BENCH_DIR, "answers", "mailwoman-recognizer", "esoteric-spatial-inputs.answers.jsonl"), true).map(
		(x) => [x.id, x]
	)
)

const aug2026Raw = readJSONL(AUG_2026_RESULTS_PATH)

const otRows = panels["open-truth-297"]
const pertRows = panels["perturbation-ablation"]
const nomPertIds = new Set(answers["nominatim-osmf-planet"]["perturbation-ablation"].keys())
const pertNom100 = pertRows.filter((r) => nomPertIds.has(r.id))
const accRows = panels["pelias-acceptance"]
const absRows = panels["abstention-precision"]
const mlRows = panels["multilingual-scripts"]
const wwRows = panels["worldwide-coverage"]
const esoRows = panels["esoteric-spatial-inputs"]
const esoCoordRows = esoRows.filter((r) => ESOTERIC_COORD_STRATA.includes(r.stratum))

const summary = {
	suite1_open_truth_297: {
		...scoreEngines(ENGINES, otRows, "open-truth-297"),
		...(aug2026Raw.length
			? {
					"mailwoman-aug2026-frozen": scoreFrozenAug2026(aug2026Raw, "mailwoman_km"),
					"pelias-aug2026-frozen": scoreFrozenAug2026(aug2026Raw, "pelias_km"),
					"photon-aug2026-frozen": scoreFrozenAug2026(aug2026Raw, "photon_km"),
				}
			: {}),
	},
	suite1_open_truth_297_by_country: scoreGrouped(otRows, "country", ENGINES, "open-truth-297"),
	suite2_perturbation_all: scoreEngines(FULL_LOCAL_ENGINES, pertRows, "perturbation-ablation"),
	suite2_perturbation_by_country: scoreGrouped(pertRows, "country", FULL_LOCAL_ENGINES, "perturbation-ablation"),
	suite2_perturbation_paired_100m: buildPairedTable(pertRows, answers, FULL_LOCAL_ENGINES, THRESHOLD.m100),
	suite2_perturbation_paired_1km: buildPairedTable(pertRows, answers, FULL_LOCAL_ENGINES, THRESHOLD.km1),
	suite2_perturbation_nominatim100_all: scoreEngines(ENGINES, pertNom100, "perturbation-ablation"),
	suite2_perturbation_nominatim100_paired_100m: buildPairedTable(pertNom100, answers, ENGINES, THRESHOLD.m100),
	suite2_perturbation_nominatim100_paired_1km: buildPairedTable(pertNom100, answers, ENGINES, THRESHOLD.km1),
	suite3_global_500: scoreEngines(FULL_LOCAL_ENGINES, accRows, "pelias-acceptance"),
	suite3_by_stratum: scoreGrouped(accRows, "stratum", FULL_LOCAL_ENGINES, "pelias-acceptance"),
	suite3_v12_3_footprint_416: scoreEngines(
		FULL_LOCAL_ENGINES,
		accRows.filter((r) => r.in_pelias_footprint),
		"pelias-acceptance"
	),
	suite4_abstention_90: {},
	suite4_abstention_by_stratum: {},
	suite4_hallucination_samples: {},
	suite2_failure_samples: [],
	suite5_multilingual_all_314: scoreEngines(GLOBAL_ENGINES, mlRows, "multilingual-scripts"),
	suite5_multilingual_by_stratum: scoreGrouped(mlRows, "stratum", GLOBAL_ENGINES, "multilingual-scripts"),
	suite5_multilingual_by_script: scoreGrouped(mlRows, "script", GLOBAL_ENGINES, "multilingual-scripts"),
	suite5_multilingual_by_country: scoreGrouped(mlRows, "country", GLOBAL_ENGINES, "multilingual-scripts"),
	suite5_failure_samples: collectGlobalMissAndWinSamples(
		mlRows,
		answers["mailwoman-12.4.0-plus-osm"]["multilingual-scripts"],
		answers["pelias-planet"]["multilingual-scripts"],
		answers["photon-1.3.0"]["multilingual-scripts"],
		answers["nominatim-osmf-planet"]["multilingual-scripts"],
		(r) => ({ stratum: r.stratum, script: r.script, country: r.country }),
		true
	),
	suite6_worldwide_all: scoreEngines(GLOBAL_ENGINES, wwRows, "worldwide-coverage", scoreWorldwideGroup),
	suite6_worldwide_by_continent: Object.fromEntries(
		CONTINENTS.map((cont) => {
			const sub = wwRows.filter((r) => r.continent === cont)
			const countries = new Set(sub.map((r) => r.country)).size

			return [
				cont,
				{ n: sub.length, countries, ...scoreEngines(GLOBAL_ENGINES, sub, "worldwide-coverage", scoreWorldwideGroup) },
			]
		})
	),
	suite6_worldwide_by_country: Object.fromEntries(
		[...new Set(wwRows.map((r) => r.country))].toSorted().map((cc) => {
			const sub = wwRows.filter((r) => r.country === cc)

			return [
				cc,
				{
					n: sub.length,
					continent: sub[0]?.continent ?? null,
					...scoreEngines(GLOBAL_ENGINES, sub, "worldwide-coverage"),
				},
			]
		})
	),
	suite6_worldwide_by_truth_type: scoreGrouped(wwRows, "truth_type", GLOBAL_ENGINES, "worldwide-coverage"),
	suite6_failure_samples: collectGlobalMissAndWinSamples(
		wwRows,
		answers["mailwoman-12.4.0-plus-osm"]["worldwide-coverage"],
		answers["pelias-planet"]["worldwide-coverage"],
		answers["photon-1.3.0"]["worldwide-coverage"],
		answers["nominatim-osmf-planet"]["worldwide-coverage"],
		(r) => ({ continent: r.continent, country: r.country, truth_type: r.truth_type }),
		false
	),
	suite7_esoteric_100_coord_summary: {
		...scoreEngines(ENGINES, esoCoordRows, "esoteric-spatial-inputs", scoreEsotericCoordGroup),
		"mailwoman-recognizer": scoreEsotericCoordGroup(esoCoordRows, recognizerSuite7),
	},
	suite7_esoteric_by_stratum: Object.fromEntries(
		ESOTERIC_COORD_STRATA.map((st) => {
			const subAll = esoRows.filter((r) => r.stratum === st)
			const recDetected = subAll.filter((r) => recognizerSuite7.get(r.id)?.detected).length

			return [
				st,
				{
					n: subAll.length,
					...scoreEngines(ENGINES, subAll, "esoteric-spatial-inputs", scoreEsotericCoordGroup),
					"mailwoman-recognizer": {
						...scoreEsotericCoordGroup(subAll, recognizerSuite7),
						detected: recDetected,
						detectedPct: subAll.length ? (PERCENT_SCALE * recDetected) / subAll.length : 0,
					},
				},
			]
		})
	),
	suite7_recognizer_summary: {},
	suite7_spatial_queries_abstention: {},
	suite7_defect_samples: [],
	ops_by_engine: {},
}

for (const p of ["plus_unknown_venue", "plus_secondary_unit", "no_commas_abbreviated"]) {
	for (const r of pertRows.filter((row) => row.perturbation === p)) {
		const mwD = rowDistance(r, answers["mailwoman-12.4.0-permissive"]["perturbation-ablation"].get(r.id))
		const pel = answers["pelias-planet"]["perturbation-ablation"].get(r.id)
		const pho = answers["photon-1.3.0"]["perturbation-ablation"].get(r.id)
		const nom = answers["nominatim-osmf-planet"]["perturbation-ablation"].get(r.id)
		const pelD = rowDistance(r, pel)
		const phoD = rowDistance(r, pho)
		const nomD = rowDistance(r, nom)

		if (
			mwD != null &&
			mwD <= THRESHOLD.hit &&
			(pelD == null || pelD > THRESHOLD.miss) &&
			(phoD == null || phoD > THRESHOLD.miss)
		) {
			summary.suite2_failure_samples.push({
				id: r.id,
				country: r.country,
				perturbation: p,
				input: r.input,
				mw_m: Math.round(mwD),
				pelias_m: pelD == null ? "EMPTY" : Math.round(pelD),
				pelias_label: pel?.label ?? null,
				photon_m: phoD == null ? "EMPTY" : Math.round(phoD),
				photon_label: pho?.label ?? null,
				nominatim_m: nom == null ? "NOT_SAMPLED" : nomD == null ? "EMPTY" : Math.round(nomD),
				nominatim_label: nom?.label ?? null,
			})

			break
		}
	}
}

function scoreAbstention(rows, ansMap, maxSamples, includeStratum) {
	const hallucinations = rows
		.filter((r) => hasCoordinate(ansMap.get(r.id)))
		.map((r) => {
			const a = ansMap.get(r.id)
			const base = { id: r.id, ...(includeStratum ? { stratum: r.stratum } : {}), input: r.input }

			return {
				...base,
				lat: Number(a.lat.toFixed(DECIMALS.coord)),
				lon: Number(a.lon.toFixed(DECIMALS.coord)),
				tier: a.tier,
				label: a.label,
			}
		})

	const abstained = rows.length - hallucinations.length

	return {
		n: rows.length,
		abstained,
		hallucinated: hallucinations.length,
		abstentionPct: (PERCENT_SCALE * abstained) / rows.length,
		hallucinationPct: (PERCENT_SCALE * hallucinations.length) / rows.length,
		samples: hallucinations.slice(0, maxSamples),
	}
}

for (const e of ENGINES) {
	const r = scoreAbstention(absRows, answers[e]["abstention-precision"], SAMPLE_MAX.suite4, true)
	const { samples, ...stats } = r
	summary.suite4_abstention_90[e] = stats
	summary.suite4_hallucination_samples[e] = samples
}

for (const st of new Set(absRows.map((r) => r.stratum))) {
	const sub = absRows.filter((r) => r.stratum === st)

	summary.suite4_abstention_by_stratum[st] = {
		n: sub.length,
		...Object.fromEntries(
			ENGINES.map((e) => {
				const abstained = sub.filter((r) => !hasCoordinate(answers[e]["abstention-precision"].get(r.id))).length

				return [e, { abstained, abstentionPct: (PERCENT_SCALE * abstained) / sub.length }]
			})
		),
	}
}

const sqRows = esoRows.filter((r) => r.stratum === "spatial_queries")

for (const e of ENGINES) {
	const r = scoreAbstention(sqRows, answers[e]["esoteric-spatial-inputs"], SAMPLE_MAX.sqHalluc, false)

	summary.suite7_spatial_queries_abstention[e] = {
		n: r.n,
		abstained: r.abstained,
		hallucinated: r.hallucinated,
		abstentionPct: r.abstentionPct,
		hallucinationSamples: r.samples,
	}
}

const intentGroups = {}
let sqRecDetected = 0

for (const r of sqRows) {
	const ra = recognizerSuite7.get(r.id)
	const k = r.expected_intent
	intentGroups[k] ??= { n: 0, matched: 0, misses: [] }
	intentGroups[k].n += 1

	if (ra?.detected) {
		sqRecDetected += 1
		intentGroups[k].matched += 1
	} else {
		intentGroups[k].misses.push({
			input: r.input,
			expected: k,
			detected_intent: ra?.detected_intent ?? null,
			all_kinds: ra?.all_kinds ?? [],
			abstention: ra?.intent_abstention ?? null,
		})
	}
}

summary.suite7_recognizer_summary = {
	spatial_queries_total: sqRows.length,
	spatial_queries_matched: sqRecDetected,
	spatial_queries_pct: (PERCENT_SCALE * sqRecDetected) / sqRows.length,
	by_expected_intent: intentGroups,
}

for (const st of [...ESOTERIC_COORD_STRATA, "spatial_queries"]) {
	for (const r of esoRows.filter((row) => row.stratum === st).slice(0, SAMPLE_MAX.defect)) {
		const mw = answers["mailwoman-12.4.0-plus-osm"]["esoteric-spatial-inputs"].get(r.id)
		const rec = recognizerSuite7.get(r.id)

		const dist = (a) => {
			if (r.truth_lat != null && hasCoordinate(a)) {
				return Math.round(haversineMeters(r.truth_lat, r.truth_lon, a.lat, a.lon))
			}

			return a && !a.empty ? "HIT" : "EMPTY"
		}

		summary.suite7_defect_samples.push({
			id: r.id,
			stratum: st,
			input: r.input,
			mw_geocode: dist(mw),
			mw_tier: mw?.tier ?? null,
			mw_label: mw?.label ?? null,
			mw_recognizer_detected: rec?.detected ?? false,
			mw_recognizer_kind: rec?.tier ?? rec?.detected_intent ?? null,
			mw_recognizer_dist_m: dist(rec),
			pelias_planet: dist(answers["pelias-planet"]["esoteric-spatial-inputs"].get(r.id)),
			photon: dist(answers["photon-1.3.0"]["esoteric-spatial-inputs"].get(r.id)),
			nominatim_osmf_planet: dist(answers["nominatim-osmf-planet"]["esoteric-spatial-inputs"].get(r.id)),
		})
	}
}

const latSummary = (xs) => ({
	n: xs.length,
	p50: percentile(xs, PCT.p50),
	p95: percentile(xs, PCT.p95),
	p99: percentile(xs, PCT.p99),
})

const NOMINATIM_META = {
	latency_scope_note:
		"Remote public OSMF planet service. HTTP latency includes WAN RTT and is not comparable to local same-host latency.",
	attribution: "Data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)",
}

const PELIAS_PLANET_META = {
	latency_scope_note:
		"Dedicated AWS r7i.8xlarge loopback host (32 vCPU, 256 GiB RAM, gp3 EBS). Reported with its hardware receipt separately from homelab host timings.",
}

for (const e of ENGINES) {
	const allLats = []

	const suiteLat = Object.fromEntries(
		SUITES.map((s) => {
			const list = [...answers[e][s].values()]
				.map((a) => a.latency_ms)
				.filter((x) => typeof x === "number")
				.toSorted((a, b) => a - b)

			allLats.push(...list)

			return [s, latSummary(list)]
		})
	)

	const statsPath = join(BENCH_DIR, "answers", e, "container-stats.txt")

	summary.ops_by_engine[e] = {
		ops: ops[e],
		all_suites_latency_ms: latSummary(allLats.toSorted((a, b) => a - b)),
		per_suite_latency_ms: suiteLat,
		container_stats: existsSync(statsPath) ? readFileSync(statsPath, "utf8").trim() : null,
		...(e === "nominatim-osmf-planet" ? NOMINATIM_META : {}),
		...(e === "pelias-planet" ? PELIAS_PLANET_META : {}),
	}
}

if (flags.write) {
	// oxlint-disable-next-line no-restricted-properties -- standalone offline scorer writes formatted JSON
	writeFileSync(join(BENCH_DIR, "scores-summary.json"), `${JSON.stringify(summary, null, "\t")}\n`, "utf8")
}

// Print summary tables to stdout
const fmt = (v) => (v == null ? "—" : `${v.toFixed(1)}%`)

const fmtM = (v) =>
	v == null ? "—" : v >= METERS_PER_KM ? `${(v / METERS_PER_KM).toFixed(2)} km` : `${Math.round(v)} m`

const out = (line) => process.stdout.write(`${line}\n`)

const shortEngine = (e) =>
	e
		.replace("mailwoman-12.4.0-", "mw-")
		.replace("pelias-planet", "pel-planet")
		.replace("nominatim-osmf-planet", "nom-planet")
		.replace("photon-1.3.0", "pho")

function printCoordTable(title, table, options = {}) {
	out(`\n=== ${title} ===`)

	for (const [k, s] of Object.entries(table)) {
		const cols = [
			k.padEnd(PAD.engine),
			options.show100m === false ? "" : `<=100m=${fmt(s.acc100m).padStart(PAD.pct)}`,
			`<=1km=${fmt(s.acc1km).padStart(PAD.pct)}`,
			`<=5km=${fmt(s.acc5km).padStart(PAD.pct)}`,
			options.show25km === false ? "" : `<=25km=${fmt(s.acc25km).padStart(PAD.pct)}`,
			`empty=${fmt(s.emptyPct).padStart(PAD.empty)}`,
			options.showMed === false ? "" : `med=${fmtM(s.medianM).padStart(PAD.med)}`,
			options.showP90 ? `p90=${fmtM(s.p90M).padStart(PAD.p90)}` : "",
			options.showCountries ? `countries=${s.countriesCovered25km}/${s.countriesTotal}` : "",
		]

		out(cols.filter(Boolean).join(" "))
	}
}

function printPairedTable(title, table, engineList, includeCI) {
	out(`\n=== ${title} ===`)

	for (const p of PERTS) {
		const parts = engineList.map((e) => {
			const x = table[e][p]
			const delta = `${x.deltaPP >= 0 ? "+" : ""}${x.deltaPP.toFixed(1)}pp`

			return `${shortEngine(e)}:${x.pertPct.toFixed(1)}%(${delta}${includeCI ? ` [${x.ciLow.toFixed(1)},${x.ciHigh.toFixed(1)}]` : ""})`
		})

		out(`  ${p.padEnd(PAD.str)} ${parts.join(" | ")}`)
	}
}

function printAbstentionTable(title, table, prefix = "") {
	out(`\n=== ${title} ===`)

	for (const [k, s] of Object.entries(table)) {
		out(
			`${prefix}${k.padEnd(PAD.engine)} abstained=${String(s.abstained).padStart(PAD.c2)}/${s.n} (${fmt(s.abstentionPct).padStart(PAD.empty)}) hallucinated=${String(s.hallucinated).padStart(PAD.c2)}/${s.n}`
		)
	}
}

const COORD_TABLES = [
	["SUITE 1: open-truth-297 (n=297, full planet)", summary.suite1_open_truth_297, { showP90: true }],
	["SUITE 3: pelias-acceptance GLOBAL (n=500, full planet)", summary.suite3_global_500, {}],
	["SUITE 3: pelias-acceptance v12.3 footprint comparison (n=416)", summary.suite3_v12_3_footprint_416, {}],
	[
		"SUITE 5: multilingual-scripts GLOBAL (n=314, all 5 full-planet engines)",
		summary.suite5_multilingual_all_314,
		{ show100m: false, showP90: true },
	],
	[
		"SUITE 6: worldwide-coverage GLOBAL (n=429, 108 countries, 6 continents, all 5 full-planet engines)",
		summary.suite6_worldwide_all,
		{ show100m: false, showCountries: true },
	],
]

for (const [title, table, opts] of COORD_TABLES) {
	printCoordTable(title, table, opts)
}

const PAIRED_TABLES = [
	[
		"SUITE 2: perturbation-ablation PAIRED @ <=1km (300 bases, 4 full-suite engines)",
		summary.suite2_perturbation_paired_1km,
		FULL_LOCAL_ENGINES,
		true,
	],
	[
		"SUITE 2: perturbation-ablation PAIRED @ <=100m (300 bases, 4 full-suite engines)",
		summary.suite2_perturbation_paired_100m,
		FULL_LOCAL_ENGINES,
		false,
	],
	[
		"SUITE 2: perturbation-ablation PAIRED 100-BASE SAMPLE @ <=1km (583 rows, ALL 5 ENGINES)",
		summary.suite2_perturbation_nominatim100_paired_1km,
		ENGINES,
		false,
	],
]

for (const [title, table, engs, ci] of PAIRED_TABLES) {
	printPairedTable(title, table, engs, ci)
}

printAbstentionTable("SUITE 4: abstention-precision (n=90, higher = better abstention)", summary.suite4_abstention_90)
out("\n=== SUITE 7: esoteric-spatial-inputs BY STRATUM (within_tol / empty / wrong) ===")

for (const st of ESOTERIC_COORD_STRATA) {
	const e = summary.suite7_esoteric_by_stratum[st]
	const rec = e["mailwoman-recognizer"]
	const fmtE = (x) => `${x.accTol.toFixed(0)}%(e:${x.empty},w:${x.wrongHits})`

	out(
		`  ${st.padEnd(PAD.eso)} (n=${String(e.n).padStart(PAD.c2)}) mw-perm:${fmtE(e["mailwoman-12.4.0-permissive"])} | mw-osm:${fmtE(e["mailwoman-12.4.0-plus-osm"])} | rec:${rec.detected}/${e.n}(dec:${rec.accTol.toFixed(0)}%) | pel:${fmtE(e["pelias-planet"])} | pho:${fmtE(e["photon-1.3.0"])} | nom:${fmtE(e["nominatim-osmf-planet"])}`
	)
}

printAbstentionTable(
	"SUITE 7: spatial_queries (n=20, expect_abstain: true)",
	summary.suite7_spatial_queries_abstention,
	"  "
)

const sr = summary.suite7_recognizer_summary

out(
	`  mailwoman-recognizer/intent  matched=${sr.spatial_queries_matched}/${sr.spatial_queries_total} (${sr.spatial_queries_pct.toFixed(1)}%)`
)
