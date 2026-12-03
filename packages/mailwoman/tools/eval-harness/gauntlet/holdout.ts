// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Held-out fresh-draw Gauntlet.
 *
 *   It is the generalization check.
 *   Each run draws a fresh random sample with truth coordinates (BAN for FR).
 *
 *   The candidate and current production model run on the same draw.
 *   A two-proportion z-test compares them.
 *
 *   The candidate ships only when it matches or exceeds production at the locality tolerance.
 *   This paired comparison controls for data drift and coverage gaps.
 *
 *   Run: mailwoman eval gauntlet --layer holdout --candidate ./out/v194-final/model.onnx [--n 300]
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { resolveWeights } from "@mailwoman/neural"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import type { PathBuilder } from "path-ts"
import { TextSpliterator } from "spliterator"

import { buildGauntletDeps, type GauntletDeps, type GauntletResolverPins } from "#tools/eval-harness/gauntlet/harness"

/**
 * Two-sided 95% critical value of the standard normal.
 */
const Z_CRITICAL_95_TWO_SIDED = -1.96

/**
 * Options for {@linkcode runHoldoutLayer}.
 */
export interface HoldoutLayerOptions {
	/**
	 * Candidate ONNX (required, since the layer compares a candidate against production).
	 */
	candidate?: string
	/**
	 * Fresh-draw sample size.
	 *
	 * @defaultValue `300`
	 */
	n?: number
	/**
	 * Truth source: `fr` (BAN) or `us` (fdic).
	 *
	 * @defaultValue `fr`
	 */
	source?: string
	/**
	 * A tokenizer-splice candidate ships a new vocab.
	 *
	 * The grade needs the candidate tokenizer (and card) paired with the candidate model.
	 * Production then also runs through the shipped trio (createScorer on both sides),
	 * so the only variables are the ONNX and the vocab.
	 * Omit for a model-only bump.
	 */
	tokenizer?: string
	/**
	 * Candidate model-card (paired with `tokenizer`).
	 */
	card?: string
	/**
	 * Package-shaped candidate weights dir (see {@link GauntletLayerOptions.weightsCacheRoot}).
	 *
	 * Like a splice candidate it has its own vocab, so production also runs through
	 * the shipped trio to keep the z-test clean.
	 */
	weightsCacheRoot?: string
	/**
	 * Resolver-side pins, applied to both arms.
	 *
	 * A resolver pin is a property of the configuration, so pinning it on one side would
	 * confound the z-test with the very thing the layer holds constant.
	 */
	pins?: GauntletResolverPins
}

/**
 * Rooftop, street and locality tolerances in km.
 */
const TOLS = [0.1, 0.5, 5] as const
/**
 * The z-test runs at the locality bucket, the dominant resolvable tier.
 */
const THRESHOLD_TOL = 5

/**
 * One drawn row, a bare-form query and the truth coordinate it came with.
 */
export interface Sample {
	query: string
	lat: number
	lon: number
}

/**
 * Held-out truth sources, drawn fresh from outside mailwoman's training corpus,
 * so they measure generalization.
 *
 * Each parses a semicolon row of its staging file into a bare-form query
 * (no postcode, the hard case the tail exercises) and a truth coordinate.
 * FR/BAN streams the 5 GB file.
 * The smaller pools (US/fdic, ~77k) are the fast draw.
 *
 * Add a source by dropping a staging file and a parser here.
 */
export interface SourceDef {
	file: PathBuilder
	label: string
	parse(cols: string[]): Sample | null
}

export function holdoutSources(): Record<string, SourceDef> {
	return {
		fr: {
			file: dataRootPath("corpus", "staging", "ban-france.csv"),
			label: "FR/BAN",
			// BAN columns: numero(2) nom_voie(4) nom_commune(7) lon(12) lat(13)
			parse(c) {
				const voie = (c[4] ?? "").trim()
				const numero = (c[2] ?? "").trim()
				const commune = (c[7] ?? "").trim()
				const lat = Number(c[13])
				const lon = Number(c[12])

				if (!voie || !numero || !commune || !voie.includes(" ") || !Number.isFinite(lat) || !Number.isFinite(lon))
					return null

				return { query: `${numero} ${voie}, ${commune}`, lat, lon }
			},
		},
		us: {
			file: dataRootPath("corpus", "staging", "fdic-us.csv"),
			label: "US/FDIC",
			// fdic-us.csv columns: address(0) city(1) state(2) zip(3) lat(4) lon(5)
			parse(c) {
				const address = (c[0] ?? "").trim()
				const city = (c[1] ?? "").trim()
				const state = (c[2] ?? "").trim()
				const lat = Number(c[4])
				const lon = Number(c[5])

				if (!address || !city || !state || !Number.isFinite(lat) || !Number.isFinite(lon)) return null

				return { query: `${address}, ${city}, ${state}`, lat, lon }
			},
		},
	}
}

/**
 * Reservoir-sample N rows with truth coords from the selected source, a fresh draw each run.
 *
 * `random` is injectable so a caller that must re-draw the same sample can seed it.
 * The layer itself never passes one, since an unseeded draw is what makes this
 * the only check the model cannot have memorized.
 *
 * A seeded default would turn the generalization measure into a fixed set.
 *
 * It also returns `drawnFrom`, the count of parseable rows the reservoir saw,
 * since the sample size by itself doesn't identify what it was drawn from.
 */
export async function drawHoldoutSample(
	src: SourceDef,
	n: number,
	random: () => number = Math.random
): Promise<{ sample: Sample[]; drawnFrom: number }> {
	const res: Sample[] = []
	let seen = 0
	let line = 0

	// The staging files are LF, but the final column (the truth coord) would otherwise
	// include a stray \r on a crlf source and fail to parse.
	for await (const raw of TextSpliterator.fromAsync(src.file, { crlf: true })) {
		if (line++ === 0) continue // header
		const s = src.parse(raw.split(";"))

		if (!s) continue

		seen++

		if (res.length < n) {
			res.push(s)
		} else {
			const j = Math.floor(random() * seen)

			if (j < n) {
				res[j] = s
			}
		}
	}

	return { sample: res, drawnFrom: seen }
}

async function score(
	deps: GauntletDeps,
	sample: Sample[],
	caseCountry: string
): Promise<{ hits: number[]; perRowHits: boolean[][]; resolved: number }> {
	const hits = TOLS.map(() => 0)
	const perRowHits = TOLS.map(() => sample.map(() => false))
	let resolved = 0

	for (const [rowIndex, s] of sample.entries()) {
		const g = await deps.geocode(s.query, { caseCountry })

		if (g.lat == null || g.lon == null) continue

		resolved++
		const km = haversine(g.lat, g.lon, s.lat, s.lon)

		TOLS.forEach((t, i) => {
			if (km <= t) {
				hits[i] = (hits[i] ?? 0) + 1
				perRowHits[i]![rowIndex] = true
			}
		})
	}

	return { hits, perRowHits, resolved }
}

/**
 * Paired McNemar z-score over discordant pairs (`candOnly` vs `prodOnly`) on the same draw.
 */
function pairedZStat(
	prodHits: readonly boolean[],
	candHits: readonly boolean[]
): {
	z: number
	candOnly: number
	prodOnly: number
} {
	let candOnly = 0
	let prodOnly = 0

	for (let i = 0; i < prodHits.length; i++) {
		const p = prodHits[i] ?? false
		const c = candHits[i] ?? false

		if (c && !p) {
			candOnly++
		} else if (p && !c) {
			prodOnly++
		}
	}

	const discordant = candOnly + prodOnly
	const z = discordant === 0 ? 0 : (candOnly - prodOnly) / Math.sqrt(discordant)

	return { z, candOnly, prodOnly }
}

/**
 * Run the held-out layer.
 *
 * `exitCode` is 0 for `pass` and 1 when the candidate is worse at the test's significance level.
 * It is 2 for a usage error, such as a missing candidate or unknown source.
 */
export async function runHoldoutLayer(options: HoldoutLayerOptions = {}): Promise<{ pass: boolean; exitCode: number }> {
	const N = options.n ?? 300
	const CANDIDATE = options.candidate || ""
	const CAND_TOKENIZER = options.tokenizer || ""
	const CAND_CARD = options.card || ""
	const CAND_CACHE = options.weightsCacheRoot || ""
	const SOURCE = (options.source || "fr").toLowerCase()

	const sources = holdoutSources()
	const selected = sources[SOURCE]

	if (!selected) {
		console.error(`Unknown --source "${SOURCE}". Known: ${Object.keys(sources).join(", ")}`)

		return { pass: false, exitCode: 2 }
	}

	const src: SourceDef = selected

	if (!CANDIDATE && !CAND_CACHE) {
		console.error("Usage: mailwoman eval gauntlet --layer holdout --candidate <model.onnx> [--n 300]")

		return { pass: false, exitCode: 2 }
	}

	console.error(`[gauntlet/holdout] drawing ${N} fresh ${src.label} addresses…`)

	const { sample } = await drawHoldoutSample(src, N)

	console.error(`[gauntlet/holdout] scoring production vs candidate on the SAME ${sample.length} addresses…`)

	// When only a loose --tokenizer override (without --weights-cache) is given,
	// both sides run through the explicit (model, tokenizer, card) createScorer path.
	// When --weights-cache is supplied, both production and candidate must use the full weights-package
	// session path (overlays + ScriptRoutedClassifier) so the two arms are never confounded.
	const shipped = CAND_TOKENIZER && !CAND_CACHE ? await resolveWeights({ locale: "en-us" }) : null
	const pins = options.pins ? { pins: options.pins } : {}
	const caseCountry = SOURCE.toUpperCase()

	const prodDeps = await buildGauntletDeps(
		shipped
			? {
					modelPath: shipped.modelPath,
					tokenizerPath: shipped.tokenizerPath,
					modelCardPath: shipped.modelCardPath,
					...pins,
				}
			: { ...pins }
	)

	const prod = await score(prodDeps, sample, caseCountry)
	await prodDeps[Symbol.asyncDispose]()

	const candDeps = await buildGauntletDeps(
		CAND_CACHE
			? { weightsCacheRoot: CAND_CACHE, ...pins }
			: CAND_TOKENIZER
				? { modelPath: CANDIDATE, tokenizerPath: CAND_TOKENIZER, modelCardPath: CAND_CARD || undefined, ...pins }
				: { modelPath: CANDIDATE, ...pins }
	)

	const cand = await score(candDeps, sample, caseCountry)
	await candDeps[Symbol.asyncDispose]()

	const n = sample.length
	const checkIdx = TOLS.indexOf(THRESHOLD_TOL as (typeof TOLS)[number])
	const paired = pairedZStat(prod.perRowHits[checkIdx]!, cand.perRowHits[checkIdx]!)

	console.log(`\n=== Gauntlet · held-out fresh draw (${src.label}, n=${n}) ===`)
	console.log(`  tolerance     production   candidate`)

	TOLS.forEach((t, i) => {
		console.log(
			`  ≤${String(t).padEnd(5)}km   ${String(prod.hits[i]).padStart(8)}     ${String(cand.hits[i]).padStart(8)}`
		)
	})

	console.log(`  resolved      ${String(prod.resolved).padStart(8)}     ${String(cand.resolved).padStart(8)}`)
	console.log(
		`\n  paired z (candidate − production) @ ≤${THRESHOLD_TOL}km: ${paired.z.toFixed(2)} ` +
			`(${paired.candOnly} cand-only, ${paired.prodOnly} prod-only)`
	)

	const pass = paired.z >= Z_CRITICAL_95_TWO_SIDED

	console.log(
		`  verdict: ${pass ? "PASS (candidate not significantly worse)" : "FAIL (candidate significantly worse — do not ship)"}`
	)

	return { pass, exitCode: pass ? 0 : 1 }
}
