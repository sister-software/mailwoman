#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Standalone zero-network offline scorer for the v12.3.0 seven-suite benchmark archive.
 *
 * Reads the seven panel JSONL files and frozen per-engine answer JSONL files in this
 * directory, plus the August 2026 baseline at `../open-truth-results.jsonl`.
 *
 * Usage:
 * - `node docs/static/benchmarks/v12.3.0/score-benchmarks.mjs`
 * - `node docs/static/benchmarks/v12.3.0/score-benchmarks.mjs --write`
 */

/* oxlint-disable typescript/no-restricted-imports -- standalone offline scorer (node builtins only) */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
/* oxlint-enable typescript/no-restricted-imports */

const BENCH_DIR = dirname(fileURLToPath(import.meta.url))
const AUG_2026_RESULTS_PATH = join(BENCH_DIR, "..", "open-truth-results.jsonl")

const { values: flags } = parseArgs({
	options: { write: { type: "boolean", default: false } },
})

const ENGINES = [
	"mailwoman-12.3.0-permissive",
	"mailwoman-12.3.0-plus-osm",
	"pelias",
	"photon-1.3.0",
	"nominatim-4.5-nz",
]

const GLOBAL_ENGINES = ["mailwoman-12.3.0-permissive", "mailwoman-12.3.0-plus-osm", "photon-1.3.0"]
const NON_NOMINATIM_ENGINES = ENGINES.filter((e) => e !== "nominatim-4.5-nz")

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

function readJSONL(filePath) {
	if (!existsSync(filePath)) {
		return []
	}

	// oxlint-disable-next-line mailwoman/prefer-spliterator -- standalone offline scorer outside workspace imports
	const lines = readFileSync(filePath, "utf8")
		.split(/\r?\n/u)
		.filter((line) => line.trim().length > 0)

	// oxlint-disable-next-line no-restricted-properties -- standalone offline scorer; corrupt JSON should throw
	return lines.map((line) => JSON.parse(line))
}

// oxlint-disable-next-line no-restricted-properties -- standalone offline scorer; corrupt JSON should throw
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
	const w100 = dists.filter((d) => d <= THRESHOLD.m100).length
	const w1k = dists.filter((d) => d <= THRESHOLD.km1).length
	const w5k = dists.filter((d) => d <= THRESHOLD.km5).length
	const w25k = dists.filter((d) => d <= THRESHOLD.km25).length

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
		empty,
		emptyPct: pct(empty),
		errors,
		medianM: percentile(sortedDists, PCT.p50),
		p90M: percentile(sortedDists, PCT.p90),
		latP50Ms: percentile(sortedLats, PCT.p50),
		latP95Ms: percentile(sortedLats, PCT.p95),
	}
}

function scoreCoordSlice(rows, ansMap) {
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

function scoreWorldwideSlice(rows, ansMap) {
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
		...scoreCoordSlice(rows, ansMap),
		countriesTotal,
		countriesCovered25km: hitCountries.size,
		countriesCoveredPct: countriesTotal ? (PERCENT_SCALE * hitCountries.size) / countriesTotal : 0,
	}
}

function scoreEsotericCoordSlice(rows, ansMap) {
	const wrongHits = rows.filter((r) => {
		const d = rowDistance(r, ansMap.get(r.id))

		return d != null && d > (r.tolerance_m ?? THRESHOLD.km1)
	}).length

	return {
		...scoreCoordSlice(rows, ansMap),
		wrongHits,
		wrongHitPct: rows.length ? (PERCENT_SCALE * wrongHits) / rows.length : 0,
	}
}

function collectGlobalMissAndWinSamples(rows, mwMap, phoMap, extraFields, includePhotonLabel) {
	const misses = []
	const wins = []
	const toKM = (d) => (d == null ? "EMPTY" : Number((d / METERS_PER_KM).toFixed(DECIMALS.km)))

	for (const r of rows) {
		const mw = mwMap.get(r.id)
		const pho = phoMap.get(r.id)
		const mwD = rowDistance(r, mw)
		const phoD = rowDistance(r, pho)
		const phoLabel = includePhotonLabel ? { photon_label: pho?.label ?? null } : {}
		const base = { id: r.id, ...extraFields(r), input: r.input, mw_km: toKM(mwD), photon_km: toKM(phoD), ...phoLabel }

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

function scoreEngines(engineList, rows, suite, scorer = scoreCoordSlice) {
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

const panels = Object.fromEntries(SUITES.map((s) => [s, readJSONL(join(BENCH_DIR, `${s}.panel.jsonl`))]))
const answers = {}
const ops = {}

for (const e of ENGINES) {
	answers[e] = Object.fromEntries(
		SUITES.map((s) => [
			s,
			new Map(readJSONL(join(BENCH_DIR, "answers", e, `${s}.answers.jsonl`)).map((x) => [x.id, x])),
		])
	)

	ops[e] = {
		core: readJSON(join(BENCH_DIR, "answers", e, "ops.json")),
		extended: readJSON(join(BENCH_DIR, "answers", e, "ops-extended.json")),
	}
}

const recognizerSuite7 = new Map(
	readJSONL(join(BENCH_DIR, "answers", "mailwoman-recognizer", "esoteric-spatial-inputs.answers.jsonl")).map((x) => [
		x.id,
		x,
	])
)

const aug2026Raw = readJSONL(AUG_2026_RESULTS_PATH)

const otRows = panels["open-truth-297"]
const pertRows = panels["perturbation-ablation"]
const pertNZ = pertRows.filter((r) => r.in_nominatim_nz_footprint)
const accRows = panels["pelias-acceptance"]
const absRows = panels["abstention-precision"]
const mlRows = panels["multilingual-scripts"]
const wwRows = panels["worldwide-coverage"]
const esoRows = panels["esoteric-spatial-inputs"]

const summary = {
	suite1_open_truth_297: {
		...scoreEngines(NON_NOMINATIM_ENGINES, otRows, "open-truth-297"),
		...(aug2026Raw.length
			? {
					"mailwoman-aug2026-frozen": scoreFrozenAug2026(aug2026Raw, "mailwoman_km"),
					"pelias-aug2026-frozen": scoreFrozenAug2026(aug2026Raw, "pelias_km"),
					"photon-aug2026-frozen": scoreFrozenAug2026(aug2026Raw, "photon_km"),
				}
			: {}),
	},
	suite1_open_truth_297_by_country: scoreGrouped(otRows, "country", NON_NOMINATIM_ENGINES, "open-truth-297"),
	suite1_open_truth_nz57: scoreEngines(
		ENGINES,
		otRows.filter((r) => r.country === "NZ"),
		"open-truth-297"
	),
	suite2_perturbation_all: scoreEngines(NON_NOMINATIM_ENGINES, pertRows, "perturbation-ablation"),
	suite2_perturbation_paired_100m: buildPairedTable(pertRows, answers, NON_NOMINATIM_ENGINES, THRESHOLD.m100),
	suite2_perturbation_paired_1km: buildPairedTable(pertRows, answers, NON_NOMINATIM_ENGINES, THRESHOLD.km1),
	suite2_perturbation_nz57_paired_1km: buildPairedTable(pertNZ, answers, ENGINES, THRESHOLD.km1),
	suite2_perturbation_nz57_paired_100m: buildPairedTable(pertNZ, answers, ENGINES, THRESHOLD.m100),
	suite3_pelias_footprint_416: scoreEngines(
		NON_NOMINATIM_ENGINES,
		accRows.filter((r) => r.in_pelias_footprint),
		"pelias-acceptance"
	),
	suite3_pelias_footprint_by_stratum: Object.fromEntries(
		[...new Set(accRows.map((r) => r.stratum))].toSorted().map((st) => {
			const subAll = accRows.filter((r) => r.stratum === st)
			const subPel = subAll.filter((r) => r.in_pelias_footprint)

			const entries = NON_NOMINATIM_ENGINES.map((e) => {
				const target = e === "pelias" ? subPel : subAll

				return [e, target.length ? scoreCoordSlice(target, answers[e]["pelias-acceptance"]) : null]
			})

			return [st, { n_all: subAll.length, n_pelias: subPel.length, ...Object.fromEntries(entries) }]
		})
	),
	suite3_global_500: scoreEngines(GLOBAL_ENGINES, accRows, "pelias-acceptance"),
	suite3_outside_pelias_84: scoreEngines(
		GLOBAL_ENGINES,
		accRows.filter((r) => !r.in_pelias_footprint),
		"pelias-acceptance"
	),
	suite3_nz27: scoreEngines(
		ENGINES,
		accRows.filter((r) => r.in_nominatim_nz_footprint),
		"pelias-acceptance"
	),
	suite4_abstention_90: {},
	suite4_abstention_by_stratum: {},
	suite4_hallucination_samples: {},
	suite2_failure_samples: [],
	suite5_multilingual_all_314: scoreEngines(GLOBAL_ENGINES, mlRows, "multilingual-scripts"),
	suite5_multilingual_pelias_footprint: scoreEngines(
		[...GLOBAL_ENGINES, "pelias"],
		mlRows.filter((r) => r.in_pelias_footprint),
		"multilingual-scripts"
	),
	suite5_multilingual_by_stratum: Object.fromEntries(
		[...new Set(mlRows.map((r) => r.stratum))].toSorted().map((st) => {
			const sub = mlRows.filter((r) => r.stratum === st)
			const subPel = sub.filter((r) => r.in_pelias_footprint)
			const pel = subPel.length ? { pelias: scoreCoordSlice(subPel, answers.pelias["multilingual-scripts"]) } : {}

			return [
				st,
				{
					n: sub.length,
					n_pelias: subPel.length,
					...scoreEngines(GLOBAL_ENGINES, sub, "multilingual-scripts"),
					...pel,
				},
			]
		})
	),
	suite5_multilingual_by_script: scoreGrouped(mlRows, "script", GLOBAL_ENGINES, "multilingual-scripts"),
	suite5_failure_samples: collectGlobalMissAndWinSamples(
		mlRows,
		answers["mailwoman-12.3.0-plus-osm"]["multilingual-scripts"],
		answers["photon-1.3.0"]["multilingual-scripts"],
		(r) => ({ stratum: r.stratum, script: r.script, country: r.country }),
		true
	),
	suite6_worldwide_all: scoreEngines(GLOBAL_ENGINES, wwRows, "worldwide-coverage", scoreWorldwideSlice),
	suite6_worldwide_by_continent: Object.fromEntries(
		CONTINENTS.map((cont) => {
			const sub = wwRows.filter((r) => r.continent === cont)
			const countries = new Set(sub.map((r) => r.country)).size

			return [
				cont,
				{ n: sub.length, countries, ...scoreEngines(GLOBAL_ENGINES, sub, "worldwide-coverage", scoreWorldwideSlice) },
			]
		})
	),
	suite6_worldwide_by_truth_type: scoreGrouped(wwRows, "truth_type", GLOBAL_ENGINES, "worldwide-coverage"),
	suite6_failure_samples: collectGlobalMissAndWinSamples(
		wwRows,
		answers["mailwoman-12.3.0-plus-osm"]["worldwide-coverage"],
		answers["photon-1.3.0"]["worldwide-coverage"],
		(r) => ({ continent: r.continent, country: r.country, truth_type: r.truth_type }),
		false
	),
	suite7_esoteric_by_stratum: Object.fromEntries(
		ESOTERIC_COORD_STRATA.map((st) => {
			const subAll = esoRows.filter((r) => r.stratum === st)
			const subPel = subAll.filter((r) => r.in_pelias_footprint)
			const subNZ = subAll.filter((r) => r.in_nominatim_nz_footprint)
			const recDetected = subAll.filter((r) => recognizerSuite7.get(r.id)?.detected).length

			return [
				st,
				{
					n: subAll.length,
					n_pelias: subPel.length,
					n_nz: subNZ.length,
					...scoreEngines(ENGINES, subAll, "esoteric-spatial-inputs", scoreEsotericCoordSlice),
					pelias_footprint_only: scoreEsotericCoordSlice(subPel, answers.pelias["esoteric-spatial-inputs"]),
					nominatim_nz_only: scoreEsotericCoordSlice(subNZ, answers["nominatim-4.5-nz"]["esoteric-spatial-inputs"]),
					"mailwoman-recognizer": {
						...scoreEsotericCoordSlice(subAll, recognizerSuite7),
						detected: recDetected,
						detectedPct: subAll.length ? (PERCENT_SCALE * recDetected) / subAll.length : 0,
					},
				},
			]
		})
	),
	suite7_esoteric_pelias_footprint: {},
	suite7_esoteric_nz_footprint: {},
	suite7_recognizer_summary: {},
	suite7_spatial_queries_abstention: {},
	suite7_defect_samples: [],
	ops_by_engine: {},
}

for (const p of ["plus_unknown_venue", "plus_secondary_unit", "no_commas_abbreviated"]) {
	for (const r of pertRows.filter((row) => row.perturbation === p)) {
		const mwD = rowDistance(r, answers["mailwoman-12.3.0-permissive"]["perturbation-ablation"].get(r.id))
		const pel = answers.pelias["perturbation-ablation"].get(r.id)
		const pho = answers["photon-1.3.0"]["perturbation-ablation"].get(r.id)
		const pelD = rowDistance(r, pel)
		const phoD = rowDistance(r, pho)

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
const sqNZ = sqRows.filter((r) => r.in_nominatim_nz_footprint)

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

const nzSq = scoreAbstention(sqNZ, answers["nominatim-4.5-nz"]["esoteric-spatial-inputs"], 0, false)

summary.suite7_spatial_queries_abstention["nominatim-4.5-nz-footprint"] = {
	n: nzSq.n,
	abstained: nzSq.abstained,
	hallucinated: nzSq.hallucinated,
	abstentionPct: nzSq.abstentionPct,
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
		const mw = answers["mailwoman-12.3.0-plus-osm"]["esoteric-spatial-inputs"].get(r.id)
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
			photon: dist(answers["photon-1.3.0"]["esoteric-spatial-inputs"].get(r.id)),
			pelias: dist(answers.pelias["esoteric-spatial-inputs"].get(r.id)),
			nominatim_nz: dist(answers["nominatim-4.5-nz"]["esoteric-spatial-inputs"].get(r.id)),
		})
	}
}

for (const e of ENGINES) {
	const suiteLat = Object.fromEntries(
		SUITES.map((s) => {
			const list = [...answers[e][s].values()]
				.map((a) => a.latency_ms)
				.filter((x) => typeof x === "number")
				.toSorted((a, b) => a - b)

			return [
				s,
				{
					n: list.length,
					p50: percentile(list, PCT.p50),
					p95: percentile(list, PCT.p95),
					p99: percentile(list, PCT.p99),
				},
			]
		})
	)

	const statsPath = join(BENCH_DIR, "answers", e, "container-stats.txt")

	summary.ops_by_engine[e] = {
		ops: ops[e],
		per_suite_latency_ms: suiteLat,
		container_stats: existsSync(statsPath) ? readFileSync(statsPath, "utf8").trim() : null,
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

const out = (line) => {
	process.stdout.write(`${line}\n`)
}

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
		].filter(Boolean)

		out(cols.join(" "))
	}
}

function printPairedTable(title, table, engineList, pertList, includeCI) {
	out(`\n=== ${title} ===`)

	for (const p of pertList) {
		const parts = engineList.map((e) => {
			const x = table[e][p]
			const label = e.replace("mailwoman-12.3.0-", "mw-").replace("-4.5-nz", "")
			const delta = `${x.deltaPP >= 0 ? "+" : ""}${x.deltaPP.toFixed(1)}pp`
			const ci = includeCI ? ` [${x.ciLow.toFixed(1)},${x.ciHigh.toFixed(1)}]` : ""

			return `${label}:${x.pertPct.toFixed(1)}%(${delta}${ci})`
		})

		out(`  ${p.padEnd(PAD.str)} ${parts.join(" | ")}`)
	}
}

printCoordTable("SUITE 1: open-truth-297 (n=297, 11 countries / 9 US states)", summary.suite1_open_truth_297, {
	showP90: true,
})

printCoordTable("SUITE 1: open-truth-297 NZ-ONLY (n=57)", summary.suite1_open_truth_nz57, { show25km: false })

printPairedTable(
	"SUITE 2: perturbation-ablation PAIRED @ <=1km (300 bases, 12c/9s)",
	summary.suite2_perturbation_paired_1km,
	NON_NOMINATIM_ENGINES,
	PERTS,
	true
)

printPairedTable(
	"SUITE 2: perturbation-ablation PAIRED @ <=100m (300 bases, 12c/9s)",
	summary.suite2_perturbation_paired_100m,
	NON_NOMINATIM_ENGINES,
	PERTS,
	false
)

printPairedTable(
	"SUITE 2: perturbation-ablation NZ-ONLY PAIRED @ <=1km (57 bases)",
	summary.suite2_perturbation_nz57_paired_1km,
	ENGINES,
	PERTS.filter((x) => x !== "drop_postcode"),
	false
)

printCoordTable("SUITE 3: pelias-acceptance (Pelias footprint n=416)", summary.suite3_pelias_footprint_416)
out("\n=== SUITE 3: pelias-acceptance GLOBAL (n=500) & OUTSIDE-PELIAS (n=84) ===")

for (const [k, s] of Object.entries(summary.suite3_global_500)) {
	const outside = summary.suite3_outside_pelias_84[k]

	out(
		`${k.padEnd(PAD.engine)} ALL500: <=1km=${fmt(s.acc1km).padStart(PAD.pct)} <=5km=${fmt(s.acc5km).padStart(PAD.pct)} <=25km=${fmt(s.acc25km).padStart(PAD.pct)} | OUT84: <=1km=${fmt(outside.acc1km).padStart(PAD.pct)} <=5km=${fmt(outside.acc5km).padStart(PAD.pct)} <=25km=${fmt(outside.acc25km).padStart(PAD.pct)}`
	)
}

const shortEngine = (e) => e.replace("mailwoman-12.3.0-", "mw-")

function printAbstentionTable(title, table, prefix = "") {
	out(`\n=== ${title} ===`)

	for (const [k, s] of Object.entries(table)) {
		out(
			`${prefix}${k.padEnd(PAD.engine)} abstained=${String(s.abstained).padStart(PAD.c2)}/${s.n} (${fmt(s.abstentionPct).padStart(PAD.empty)}) hallucinated=${String(s.hallucinated).padStart(PAD.c2)}/${s.n}`
		)
	}
}

printCoordTable("SUITE 3: pelias-acceptance NZ-ONLY (n=27)", summary.suite3_nz27, { show25km: false, showMed: false })
printAbstentionTable("SUITE 4: abstention-precision (n=90, higher = better abstention)", summary.suite4_abstention_90)

printCoordTable("SUITE 5: multilingual-scripts GLOBAL (n=314)", summary.suite5_multilingual_all_314, {
	show100m: false,
	showP90: true,
})

printCoordTable("SUITE 5: multilingual-scripts PELIAS FOOTPRINT (n=54)", summary.suite5_multilingual_pelias_footprint, {
	show100m: false,
})

out("\n=== SUITE 5: multilingual-scripts BY STRATUM (<=5km / <=25km) ===")

for (const [st, e] of Object.entries(summary.suite5_multilingual_by_stratum)) {
	const parts = GLOBAL_ENGINES.map(
		(eng) => `${shortEngine(eng)}:${e[eng].acc5km.toFixed(1)}%/${e[eng].acc25km.toFixed(1)}%`
	)

	if (e.pelias) {
		parts.push(`pelias(n=${e.n_pelias}):${e.pelias.acc5km.toFixed(1)}%/${e.pelias.acc25km.toFixed(1)}%`)
	}

	out(`  ${st.padEnd(PAD.str)} (n=${String(e.n).padStart(PAD.c2)}) ${parts.join(" | ")}`)
}

printCoordTable(
	"SUITE 6: worldwide-coverage GLOBAL (n=429, 108 countries, 6 continents)",
	summary.suite6_worldwide_all,
	{ show100m: false, showCountries: true }
)

out("\n=== SUITE 6: worldwide-coverage BY CONTINENT (<=5km / <=25km / countries) ===")

for (const [cont, e] of Object.entries(summary.suite6_worldwide_by_continent)) {
	const parts = GLOBAL_ENGINES.map(
		(eng) =>
			`${shortEngine(eng)}:${e[eng].acc5km.toFixed(1)}%/${e[eng].acc25km.toFixed(1)}%(${e[eng].countriesCovered25km}/${e.countries})`
	)

	out(
		`  ${cont.padEnd(PAD.cont)} (n=${String(e.n).padStart(PAD.c3)}, c=${String(e.countries).padStart(PAD.c2)}) ${parts.join(" | ")}`
	)
}

out("\n=== SUITE 7: esoteric-spatial-inputs BY STRATUM (within_tol / empty / wrong) ===")

for (const st of ESOTERIC_COORD_STRATA) {
	const e = summary.suite7_esoteric_by_stratum[st]
	const rec = e["mailwoman-recognizer"]
	const fmtE = (x) => `${x.accTol.toFixed(0)}%(e:${x.empty},w:${x.wrongHits})`

	out(
		`  ${st.padEnd(PAD.eso)} (n=${String(e.n).padStart(PAD.c2)}) mw-perm:${fmtE(e["mailwoman-12.3.0-permissive"])} | mw-osm:${fmtE(e["mailwoman-12.3.0-plus-osm"])} | rec:${rec.detected}/${e.n}(dec:${rec.accTol.toFixed(0)}%) | pho:${fmtE(e["photon-1.3.0"])} | pel:${fmtE(e.pelias)} | nomNZ(n=${e.n_nz}):${fmtE(e.nominatim_nz_only)}`
	)
}

printAbstentionTable(
	"SUITE 7: spatial_queries (n=20, expect_abstain: true + recognizer intent)",
	summary.suite7_spatial_queries_abstention,
	"  "
)

const recSq = summary.suite7_recognizer_summary

out(
	`  mailwoman-recognizer/intent  matched=${recSq.spatial_queries_matched}/${recSq.spatial_queries_total} (${recSq.spatial_queries_pct.toFixed(1)}%)`
)
