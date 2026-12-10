// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The autocomplete ladder over two arms — parse→resolve and FST. Every rung runs under the row's country. The runner refuses a row with no country.
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { percentile } from "@mailwoman/core/math/stats"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { autocomplete, deserializeFST, type FSTMatcher } from "@mailwoman/resolver-wof-sqlite/fst"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"

import { NodeAutocompleteEngine } from "#autocomplete/engine"
import { loadRegressionCases } from "#tools/eval-harness/gauntlet/cases/load"
import type { SeedCase } from "#tools/eval-harness/gauntlet/cases/seed-case"
import { DEFAULT_TOL_M } from "#tools/eval-harness/gauntlet/check-case"
import {
	buildGauntletDeps,
	type GauntletDepsOptions,
	type GauntletGeocodeOpts,
} from "#tools/eval-harness/gauntlet/harness"
import { routeCountry } from "#tools/eval-harness/gauntlet/routing"

/**
 * The three arms graded on the ladder.
 *
 * `parse_resolve` runs the neural pipeline, `unified` runs the worldwide router,
 * and `fst` is the legacy baseline.
 */
export const LADDER_ARMS = ["parse_resolve", "unified", "fst"] as const

export type LadderArm = (typeof LADDER_ARMS)[number]

/**
 * Worldwide multi-entity and multi-script evaluation cases spanning places, streets,
 * intersections, house numbers, postcodes, landmarks, and non-Latin scripts
 * (Japanese, Arabic, Cyrillic, Vietnamese) beyond the 9-country FST subset.
 */
export const WORLDWIDE_AUTOCOMPLETE_CASES: ReadonlyArray<
	Pick<SeedCase, "id" | "input" | "country" | "status" | "expectLat" | "expectLon" | "expectToleranceM"> & {
		category: "place" | "street" | "intersection" | "address" | "postcode" | "landmark" | "non-latin"
		near?: { lat: number; lon: number }
		zoom?: number
	}
> = [
	{
		id: "ww-place-san-francisco",
		input: "San Francisco",
		country: "US",
		status: "pass",
		expectLat: 37.7749,
		expectLon: -122.4194,
		expectToleranceM: 20_000,
		category: "place",
	},
	{
		id: "ww-place-paris",
		input: "Paris",
		country: "FR",
		status: "pass",
		expectLat: 48.8566,
		expectLon: 2.3522,
		expectToleranceM: 20_000,
		category: "place",
	},
	{
		id: "ww-place-lake-grove",
		input: "Lake Grove",
		country: "US",
		status: "pass",
		expectLat: 40.8582,
		expectLon: -73.1173,
		expectToleranceM: 10_000,
		category: "place",
	},
	{
		id: "ww-place-santiago",
		input: "Santiago",
		country: "CL",
		status: "pass",
		expectLat: -33.4489,
		expectLon: -70.6693,
		expectToleranceM: 20_000,
		category: "place",
	},
	{
		id: "ww-nonlatin-tokyo",
		input: "東京",
		country: "JP",
		status: "pass",
		expectLat: 35.6762,
		expectLon: 139.6503,
		expectToleranceM: 25_000,
		category: "non-latin",
	},
	{
		id: "ww-nonlatin-cairo",
		input: "القاهرة",
		country: "EG",
		status: "pass",
		expectLat: 30.0444,
		expectLon: 31.2357,
		expectToleranceM: 25_000,
		category: "non-latin",
	},
	{
		id: "ww-nonlatin-moscow",
		input: "Москва",
		country: "RU",
		status: "pass",
		expectLat: 55.7558,
		expectLon: 37.6173,
		expectToleranceM: 25_000,
		category: "non-latin",
	},
	{
		id: "ww-nonlatin-hanoi",
		input: "Hà Nội",
		country: "VN",
		status: "pass",
		expectLat: 21.0278,
		expectLon: 105.8342,
		expectToleranceM: 25_000,
		category: "non-latin",
	},
	{
		id: "ww-landmark-eiffel",
		input: "Eiffel Tower",
		country: "FR",
		status: "pass",
		expectLat: 48.8583,
		expectLon: 2.2945,
		expectToleranceM: 2000,
		category: "landmark",
	},
	{
		id: "ww-postcode-11755",
		input: "11755",
		country: "US",
		status: "pass",
		expectLat: 40.8582,
		expectLon: -73.1173,
		expectToleranceM: 10_000,
		category: "postcode",
		near: { lat: 40.86, lon: -73.12 },
		zoom: 11,
	},
	{
		id: "ww-postcode-sw1a",
		input: "SW1A",
		country: "GB",
		status: "pass",
		expectLat: 51.501,
		expectLon: -0.1416,
		expectToleranceM: 10_000,
		category: "postcode",
		near: { lat: 51.5, lon: -0.13 },
		zoom: 11,
	},
	{
		id: "ww-street-astor",
		input: "Astor Ct, Lake Grove",
		country: "US",
		status: "pass",
		expectLat: 40.858,
		expectLon: -73.118,
		expectToleranceM: 5000,
		category: "street",
		near: { lat: 40.86, lon: -73.12 },
		zoom: 13,
	},
	{
		id: "ww-crossing-astor-dietz",
		input: "Astor Ct & Dietz Ave, Lake Grove",
		country: "US",
		status: "pass",
		expectLat: 40.8585,
		expectLon: -73.1185,
		expectToleranceM: 2000,
		category: "intersection",
		near: { lat: 40.86, lon: -73.12 },
		zoom: 13,
	},
	{
		id: "ww-address-1600-penn",
		input: "1600 Pennsylvania Ave, Washington",
		country: "US",
		status: "pass",
		expectLat: 38.8977,
		expectLon: -77.0365,
		expectToleranceM: 5000,
		category: "address",
		near: { lat: 38.9, lon: -77.04 },
		zoom: 13,
	},
]

/**
 * Photon's default `limit`, and the menu depth a hit is graded against on the `fst` arm.
 */
export const LADDER_TOP_K = 5

/**
 * Rung-length bands the latency percentiles are reported over, in characters.
 */
export const LADDER_LENGTH_BANDS: ReadonlyArray<readonly [label: string, min: number, max: number]> = [
	["1-2", 1, 2],
	["3-5", 3, 5],
	["6-12", 6, 12],
	["13+", 13, Number.POSITIVE_INFINITY],
]

/**
 * A rung this short expects no confident answer: one or two characters name no place.
 */
export const ABSTAIN_EXPECTED_MAX_CHARS = 2

/**
 * A row whose truth tolerance exceeds this is ladder-eligible but stratified out of the
 * headline: a region centroid sits inside the top-5 of almost any prefix.
 */
export const HEADLINE_MAX_TOLERANCE_M = 25_000

/**
 * Which per-locale FST the `fst` arm reads for a row's country.
 *
 * Unlike the weights-overlay routing it never falls back to en-US, so a country with
 * no FST is counted out of the denominator rather than graded a miss.
 */
export const FST_LOCALE_BY_COUNTRY: Readonly<Record<string, string>> = {
	US: "en-us",
	GB: "en-gb",
	FR: "fr-fr",
	DE: "de-de",
	ES: "es-es",
	IT: "it-it",
	JP: "ja-jp",
	KR: "ko-kr",
	CN: "zh-cn",
}

/**
 * The number of single-character rungs that open the ladder before token boundaries take over,
 * past which a per-character rung adds latency samples without adding a decision.
 */
export const FIRST_KEYSTROKE_RUNGS = 3

/**
 * The prefixes of one input, shortest first, ending with the full string, with a rung
 * opening at each token boundary and trailing separators trimmed.
 */
export function ladderRungs(input: string): string[] {
	const rungs: string[] = []
	const seen = new Set<string>()

	const push = (prefix: string) => {
		const trimmed = prefix.replace(/[\s,]+$/u, "")

		if (!trimmed || seen.has(trimmed)) return

		seen.add(trimmed)
		rungs.push(trimmed)
	}

	for (let n = 1; n <= FIRST_KEYSTROKE_RUNGS && n <= input.length; n++) {
		push(input.slice(0, n))
	}

	for (let i = 1; i < input.length; i++) {
		if (/[\s,]/u.test(input[i]!) && !/[\s,]/u.test(input[i - 1]!)) {
			push(input.slice(0, i))
		}
	}

	push(input)

	return rungs
}

/**
 * One rung's measurement on one arm.
 */
export interface RungReading {
	prefix: string
	chars: number
	answers: Array<{ lat: number; lon: number }>
	hit: boolean
	latencyMs: number
}

/**
 * One row on one arm, read off its rungs.
 */
export interface RowArmReading {
	rungs: RungReading[]
	/**
	 * Characters typed before the truth first entered the answers, or `null` when it never did.
	 */
	firstHitChars: number | null
	/**
	 * `firstHitChars` over the full input length, so rows of different lengths compare.
	 */
	firstHitFraction: number | null
	/**
	 * After the first hit, the number of later rungs that lost the truth again.
	 *
	 * `0` is a stable row; `null` when it never hit.
	 */
	churn: number | null
	/**
	 * Rungs of at most {@link ABSTAIN_EXPECTED_MAX_CHARS} characters that answered anything at all.
	 */
	shortRungsAnswered: number
	shortRungs: number
	/**
	 * Whether the full-string rung hit — the ordinary board grade for the row on this arm.
	 */
	fullStringHit: boolean
}

/**
 * Folds rungs into the per-row readings.
 * Pure, so the arithmetic is testable without an engine.
 */
export function readRow(rungs: readonly RungReading[], inputLength: number): RowArmReading {
	const firstIndex = rungs.findIndex((rung) => rung.hit)
	const first = firstIndex === -1 ? null : rungs[firstIndex]!
	const churn = first ? rungs.slice(firstIndex + 1).filter((rung) => !rung.hit).length : null
	const shortOnes = rungs.filter((rung) => rung.chars <= ABSTAIN_EXPECTED_MAX_CHARS)

	return {
		rungs: [...rungs],
		firstHitChars: first?.chars ?? null,
		firstHitFraction: first ? first.chars / inputLength : null,
		churn,
		shortRungsAnswered: shortOnes.filter((rung) => rung.answers.length).length,
		shortRungs: shortOnes.length,
		fullStringHit: rungs.at(-1)?.hit ?? false,
	}
}

export interface LadderRow {
	id: string
	input: string
	country: string
	status: SeedCase["status"]
	toleranceM: number
	/**
	 * Whether the row counts toward the headline (tolerance at or under {@link HEADLINE_MAX_TOLERANCE_M}).
	 */
	headline: boolean
	/**
	 * The FST locale the `fst` arm read, or `null` when the row's country has none,
	 * leaving the row outside that arm's denominators.
	 */
	fstLocale: string | null
	arms: Record<LadderArm, RowArmReading>
}

export interface LatencyBand {
	band: string
	n: number
	p50Ms: number | null
	p95Ms: number | null
}

export interface ArmSummary {
	arm: LadderArm
	/**
	 * Headline rows the arm could answer, for `fst`, those whose country has an FST.
	 */
	rows: number
	/**
	 * Headline rows left out of this arm's denominators because it had no artifact for them.
	 */
	rowsWithoutArtifact: number
	/**
	 * Rows whose truth entered the answers at some rung.
	 */
	rowsHit: number
	/**
	 * Median of `firstHitFraction` over the rows that hit.
	 */
	medianFirstHitFraction: number | null
	/**
	 * Rows that hit and then lost the truth on a later rung, over the rows that hit.
	 */
	churnRows: number
	shortRungsAnswered: number
	shortRungs: number
	fullStringHits: number
	latency: LatencyBand[]
}

export interface AutocompleteLadderReport {
	generatedAt: string
	country: string | null
	topK: number
	rows: LadderRow[]
	/**
	 * Rows read but left out of every summary, each with the reason.
	 */
	excluded: Array<{ id: string; reason: string }>
	summaries: ArmSummary[]
	/**
	 * Headline rows where the arms first hit at different rungs, or one never did.
	 */
	disagreements: Array<{
		id: string
		input: string
		parse_resolve: number | null
		unified: number | null
		fst: number | null
	}>
}

export interface AutocompleteLadderOptions extends GauntletDepsOptions {
	country?: string
	limit?: number
	/**
	 * Directory of per-locale FST binaries (`fst-<locale>.bin`).
	 *
	 * @defaultValue `$MAILWOMAN_DATA_ROOT/db/wof/fst-per-locale`
	 */
	fstDir?: string
	/**
	 * The WOF admin database the `fst` arm reads suggestion coordinates from.
	 */
	adminDB?: string
	/**
	 * When true (default), appends {@link WORLDWIDE_AUTOCOMPLETE_CASES}.
	 *
	 * Those cases span worldwide places, streets, intersections, addresses,
	 * postcodes, landmarks, and non-Latin scripts.
	 */
	includeWorldwide?: boolean
	quiet?: boolean
}

function fstFileName(locale: string): string {
	return `fst-${locale}.bin`
}

/**
 * Runs the ladder over the board.
 */
export async function runAutocompleteLadder(
	options: AutocompleteLadderOptions = {}
): Promise<AutocompleteLadderReport> {
	const country = options.country?.toUpperCase()
	const regression = await loadRegressionCases()

	const worldwideSeedCases: Array<SeedCase & { _near?: { lat: number; lon: number }; _zoom?: number }> =
		options.includeWorldwide === false
			? []
			: WORLDWIDE_AUTOCOMPLETE_CASES.map((entry) => ({
					id: entry.id,
					input: entry.input,
					source: "worldwide-autocomplete",
					addressKind: "postal",
					country: entry.country,
					status: entry.status,
					addedAt: "2026-12-10",
					...(entry.expectLat != null ? { expectLat: entry.expectLat } : {}),
					...(entry.expectLon != null ? { expectLon: entry.expectLon } : {}),
					...(entry.expectToleranceM != null ? { expectToleranceM: entry.expectToleranceM } : {}),
					...(entry.near ? { _near: entry.near } : {}),
					...(typeof entry.zoom === "number" ? { _zoom: entry.zoom } : {}),
				}))

	const all: Array<SeedCase & { _near?: { lat: number; lon: number }; _zoom?: number }> = [
		...regression,
		...worldwideSeedCases,
	]

	const excluded: AutocompleteLadderReport["excluded"] = []

	const eligible = all.filter((row) => {
		if (country && row.country.toUpperCase() !== country) return false

		if (typeof row.expectLat !== "number" || typeof row.expectLon !== "number") {
			excluded.push({ id: row.id, reason: "no truth coordinate" })

			return false
		}

		if (!routeCountry(row)) {
			excluded.push({ id: row.id, reason: "no locale hint — a rung graded without one measures the population prior" })

			return false
		}

		return true
	})

	const selected = options.limit ? eligible.slice(0, options.limit) : eligible
	const fstDir = options.fstDir ?? wofDatabasePath("fst-per-locale")
	const adminDB = options.adminDB ?? wofDatabasePath("admin-global-priority.db")

	await using deps = await buildGauntletDeps(options)
	using admin = new DatabaseClient<WOFDatabase>(adminDB, { readOnly: true })
	using unifiedEngine = await NodeAutocompleteEngine.open()

	const matchers = new Map<string, FSTMatcher | null>()

	const matcherFor = async (locale: string): Promise<FSTMatcher | null> => {
		const cached = matchers.get(locale)

		if (cached) return cached

		const path = `${fstDir}/${fstFileName(locale)}`
		const matcher = (await pathExists(path)) ? deserializeFST(await readLocalBuffer(path)) : null

		if (!matcher && !options.quiet) {
			console.error(`[autocomplete-ladder] no FST at ${path} — the fst arm answers nothing for ${locale}`)
		}

		matchers.set(locale, matcher)

		return matcher
	}

	const coordinatesFor = async (wofIDs: readonly number[]): Promise<Map<number, { lat: number; lon: number }>> => {
		const out = new Map<number, { lat: number; lon: number }>()

		if (!wofIDs.length) return out

		const rows = await admin
			.selectFrom("spr")
			.select(["id", "latitude", "longitude"])
			.where("id", "in", [...wofIDs])
			.execute()

		for (const row of rows) {
			// `0,0` is the gazetteer's unlocated sentinel rather than a place in the Gulf of Guinea.
			if (row.latitude === 0 && row.longitude === 0) continue

			out.set(row.id, { lat: row.latitude, lon: row.longitude })
		}

		return out
	}

	const rows: LadderRow[] = []
	let warmed = false

	for (const row of selected) {
		const overlayCountry = routeCountry(row)!
		const toleranceM = row.expectToleranceM ?? DEFAULT_TOL_M
		const tolKm = toleranceM / 1000

		const within = (lat: number, lon: number) => haversine(lat, lon, row.expectLat!, row.expectLon!) <= tolKm

		const geoOpts: GauntletGeocodeOpts = {
			caseCountry: overlayCountry,
			defaultCountry: row.defaultCountry ?? row.country,
			fuzzyCountryScope: row.country,
		}

		const fstLocale = FST_LOCALE_BY_COUNTRY[row.country.toUpperCase()] ?? null
		const matcher = fstLocale ? await matcherFor(fstLocale) : null
		const rungs = ladderRungs(row.input)

		// The first request of a process pays engine construction.
		// That time isn't a rung's latency.
		if (!warmed) {
			await deps.geocode(rungs.at(-1)!, geoOpts)
			warmed = true
		}

		const parseReadings: RungReading[] = []
		const unifiedReadings: RungReading[] = []
		const fstReadings: RungReading[] = []

		for (const prefix of rungs) {
			const startedParse = performance.now()
			const geocoded = await deps.geocode(prefix, geoOpts)
			const parseMs = performance.now() - startedParse

			const parseAnswers =
				geocoded.lat != null && geocoded.lon != null ? [{ lat: geocoded.lat, lon: geocoded.lon }] : []

			parseReadings.push({
				prefix,
				chars: prefix.length,
				answers: parseAnswers,
				hit: parseAnswers.some((answer) => within(answer.lat, answer.lon)),
				latencyMs: parseMs,
			})

			const startedUnified = performance.now()

			const unifiedResult = await unifiedEngine.suggest(prefix, {
				limit: LADDER_TOP_K,
				country: row.country,
				...(row._near ? { near: row._near } : {}),
				...(typeof row._zoom === "number" ? { zoom: row._zoom } : {}),
			})

			const unifiedMs = performance.now() - startedUnified

			const unifiedAnswers = unifiedResult.suggestions.map((suggestion) => ({
				lat: suggestion.lat,
				lon: suggestion.lon,
			}))

			unifiedReadings.push({
				prefix,
				chars: prefix.length,
				answers: unifiedAnswers,
				hit: unifiedAnswers.some((answer) => within(answer.lat, answer.lon)),
				latencyMs: unifiedMs,
			})

			const startedFST = performance.now()
			const suggestions = matcher ? autocomplete(matcher, prefix, { maxSuggestions: LADDER_TOP_K }).suggestions : []
			const coordinates = await coordinatesFor(suggestions.map((suggestion) => suggestion.wofID))
			const fstMs = performance.now() - startedFST

			const fstAnswers = suggestions.flatMap((suggestion) => {
				const found = coordinates.get(suggestion.wofID)

				return found ? [found] : []
			})

			fstReadings.push({
				prefix,
				chars: prefix.length,
				answers: fstAnswers,
				hit: fstAnswers.some((answer) => within(answer.lat, answer.lon)),
				latencyMs: fstMs,
			})
		}

		rows.push({
			id: row.id,
			input: row.input,
			country: row.country,
			status: row.status,
			toleranceM,
			headline: toleranceM <= HEADLINE_MAX_TOLERANCE_M,
			fstLocale: matcher ? fstLocale : null,
			arms: {
				parse_resolve: readRow(parseReadings, row.input.length),
				unified: readRow(unifiedReadings, row.input.length),
				fst: readRow(fstReadings, row.input.length),
			},
		})
	}

	return {
		generatedAt: new Date().toISOString(),
		country: country ?? null,
		topK: LADDER_TOP_K,
		rows,
		excluded,
		summaries: LADDER_ARMS.map((arm) => summarizeArm(arm, rows)),
		disagreements: rows
			.filter(
				(row) =>
					row.headline &&
					(row.arms.parse_resolve.firstHitChars !== row.arms.unified.firstHitChars ||
						(row.fstLocale !== null && row.arms.unified.firstHitChars !== row.arms.fst.firstHitChars))
			)
			.map((row) => ({
				id: row.id,
				input: row.input,
				parse_resolve: row.arms.parse_resolve.firstHitChars,
				unified: row.arms.unified.firstHitChars,
				fst: row.arms.fst.firstHitChars,
			})),
	}
}

/**
 * The per-arm summary over the headline rows.
 * Pure.
 */
export function summarizeArm(arm: LadderArm, rows: readonly LadderRow[]): ArmSummary {
	const allHeadline = rows.filter((row) => row.headline)
	const headline = arm === "fst" ? allHeadline.filter((row) => row.fstLocale !== null) : allHeadline
	const readings = headline.map((row) => row.arms[arm])
	const hits = readings.filter((reading) => reading.firstHitFraction !== null)
	const latencies = headline.flatMap((row) => row.arms[arm].rungs)

	return {
		arm,
		rows: headline.length,
		rowsWithoutArtifact: allHeadline.length - headline.length,
		rowsHit: hits.length,
		medianFirstHitFraction: percentile(
			hits.map((reading) => reading.firstHitFraction!),
			50
		),
		churnRows: hits.filter((reading) => (reading.churn ?? 0) > 0).length,
		shortRungsAnswered: readings.reduce((n, reading) => n + reading.shortRungsAnswered, 0),
		shortRungs: readings.reduce((n, reading) => n + reading.shortRungs, 0),
		fullStringHits: readings.filter((reading) => reading.fullStringHit).length,
		latency: LADDER_LENGTH_BANDS.map(([band, min, max]) => {
			const inBand = latencies.filter((rung) => rung.chars >= min && rung.chars <= max).map((rung) => rung.latencyMs)

			return { band, n: inBand.length, p50Ms: percentile(inBand, 50), p95Ms: percentile(inBand, 95) }
		}),
	}
}

/**
 * The human-readable report.
 */
export function printAutocompleteLadder(report: AutocompleteLadderReport): void {
	const headline = report.rows.filter((row) => row.headline).length

	console.log(
		`\nautocomplete ladder${report.country ? ` · ${report.country}` : ""} — ${report.rows.length} rows ` +
			`(${headline} headline, ${report.rows.length - headline} stratified out above ${HEADLINE_MAX_TOLERANCE_M / 1000} km), ` +
			`${report.excluded.length} excluded, top-${report.topK}`
	)

	console.log("\n  arm            rows  hit   median first-hit  churn  short rungs answered  full-string hits")

	for (const summary of report.summaries) {
		const fraction =
			summary.medianFirstHitFraction === null
				? "   —"
				: `${(summary.medianFirstHitFraction * 100).toFixed(0).padStart(3)}%`

		const without = summary.rowsWithoutArtifact
			? `  (${summary.rowsWithoutArtifact} rows without an FST for their country)`
			: ""

		console.log(
			`  ${summary.arm.padEnd(14)} ${String(summary.rows).padStart(4)}  ${String(summary.rowsHit).padStart(3)}   ${fraction} of chars      ` +
				`${String(summary.churnRows).padStart(5)}  ${String(summary.shortRungsAnswered).padStart(6)} of ${String(summary.shortRungs).padEnd(6)}   ${summary.fullStringHits}${without}`
		)
	}

	console.log("\n  latency (ms)   " + LADDER_LENGTH_BANDS.map(([band]) => band.padStart(14)).join(""))

	for (const summary of report.summaries) {
		console.log(
			`  ${summary.arm.padEnd(14)} ` +
				summary.latency
					.map((band) =>
						band.n === 0 ? "—".padStart(14) : `p50 ${band.p50Ms!.toFixed(0)} p95 ${band.p95Ms!.toFixed(0)}`.padStart(14)
					)
					.join("")
		)
	}

	if (report.disagreements.length) {
		console.log(`\n  arms disagree on the first-hit rung (${report.disagreements.length} rows):`)

		for (const row of report.disagreements.slice(0, 20)) {
			console.log(
				`    ${row.id.padEnd(44)} ${stringifyJSON(row.input)}  parse→resolve ${row.parse_resolve ?? "never"} · unified ${row.unified ?? "never"} · fst ${row.fst ?? "never"}`
			)
		}
	}

	console.log("")
}
