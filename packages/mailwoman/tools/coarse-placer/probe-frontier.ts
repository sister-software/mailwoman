// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Placer-frontier probe.
 *
 *   For the placer-recoverable countries (a country hint resolves them, so growing the placer is
 *   what would recover them), measure whether the deployed coarse placer can emit that country.
 *   Per query (`<City>, <Country>` from cities15000):
 *
 *   - `in_class_set` - is the true country even in the placer's class set?
 *     A class the model
 *                       cannot represent cannot be recovered by changing a threshold. This is a
 *                       data gap.
 *   - `top1_correct` - did the placer's argmax land on the true country?
 *   - `prob_1` - the calibrated top-class confidence (vs `HARD_PLACE_COUNTRY_MIN_CONF` = 0.9)
 *
 *   Branch: `in_class_set` false above 5% is a data gap, so defer to a class-set-widening retrain.
 *   In-set and top1 above 80% with median prob_1 below 0.9 is under-confident signal.
 *
 *   In-set and top1 below 80% is low-quality signal, so defer.
 *   The probe is a linear model, so it is heat-safe.
 *
 *   Run: `mailwoman placer probe-frontier [--model <dir>] [--n 2000] [--out <md>]`
 */

import type { CoarsePlacerMeta } from "@mailwoman/core/coarse-placer"
import { formatPercent, median } from "@mailwoman/core/utils"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { PathBuilder } from "path-ts"
import { TSVSpliterator } from "spliterator"

import { loadCoarsePlacer } from "#tools/coarse-placer/load"
import { shippedModelDir } from "#tools/coarse-placer/paths"

/**
 * False-positive rate above which the in-class frontier is judged to have degraded.
 */
const MAX_IN_CLASS_FALSE_RATE = 0.05

/**
 * Top-1 accuracy below which the in-class frontier is judged to have degraded.
 */
const MIN_IN_CLASS_TOP1 = 0.8

/**
 * Options for {@linkcode probeFrontier}.
 */
export interface ProbeFrontierOptions {
	/**
	 * Model artifact dir.
	 *
	 * @defaultValue the deployed placer the `mailwoman` package ships (`mailwoman/data/coarse-placer`),
	 * not the `$MAILWOMAN_DATA_ROOT` training output — match the runtime.
	 */
	model?: string
	/**
	 * Queries sampled (shortest first).
	 *
	 * @defaultValue `2000`
	 */
	n?: number
	/**
	 * Also write the markdown report here.
	 */
	out?: string
}

/**
 * Result of {@linkcode probeFrontier}.
 */
export interface ProbeFrontierResult {
	/**
	 * The Phase-2 branch verdict line.
	 */
	branch: string
	n: number
	markdown: string
}

/**
 * Mirrors core/pipeline/runtime-pipeline.ts.
 */
const HARD_PLACE_COUNTRY_MIN_CONF = 0.9

/**
 * The placer-recoverable countries, where a country hint resolves them.
 */
const RECOVERABLE = [
	"AO",
	"AR",
	"BO",
	"CN",
	"EC",
	"BH",
	"LK",
	"MY",
	"RS",
	"SK",
	"TH",
	"UA",
	"AU",
	"BY",
	"CA",
	"CR",
	"EG",
	"IE",
	"MA",
	"RU",
	"SG",
	"ZA",
	"AE",
	"BD",
	"BG",
	"CI",
	"CO",
	"CU",
	"DO",
	"DZ",
	"LV",
	"NZ",
	"SA",
	"TR",
	"UY",
	"VE",
]

/**
 * Coarse-placer frontier probe.
 * See the module doc.
 *
 * Emits the report head to stdout.
 */
export async function probeFrontier(
	options: ProbeFrontierOptions = {},
	report?: (line: string) => void
): Promise<ProbeFrontierResult> {
	// Deliberately the shipped bundle rather than defaultModelDir(): the probe grades what the runtime loads.
	const modelDir = PathBuilder.from(options.model ?? shippedModelDir())
	const maxN = options.n ?? 2000

	// `@mailwoman/codex` is a devDependency of core (operator tooling) — lazy-imported inside the fn.
	const { ISO2_TO_NAME } = await import("@mailwoman/codex/country")

	const meta = await readLocalJSONFile<CoarsePlacerMeta>(modelDir("meta.json"))
	// The deployed bundle is int8-per-row quantized — loadCoarsePlacer dequantizes via meta.scales.
	const placer = await loadCoarsePlacer(modelDir, { abstainBelow: 0 })
	const classSet = new Set(meta.classes)

	const CITIES = dataRootPath("geonames", "cities15000.txt")
	const want = new Set(RECOVERABLE)

	interface Q {
		q: string
		cc: string
	}

	const all: Q[] = []

	// `header: false` — cities15000 is headerless, so row 1 is a city.
	for await (const f of TSVSpliterator.fromAsync(CITIES, { header: false })) {
		const name = f[1]
		const cc = f[8]

		if (!name || !cc || !want.has(cc)) continue
		const country = ISO2_TO_NAME.get(cc)

		if (!country) continue
		all.push({ q: `${name}, ${country}`, cc })
	}

	all.sort((a, b) => a.q.length - b.q.length)
	const queries = all.slice(0, maxN)

	interface Stat {
		cc: string
		n: number
		inClass: number
		top1Correct: number
		probs: number[]
	}

	const per = new Map<string, Stat>()

	for (const { q, cc } of queries) {
		const p = placer.predict(q)
		const s = per.get(cc) ?? { cc, n: 0, inClass: 0, top1Correct: 0, probs: [] }

		s.n++

		if (classSet.has(cc)) {
			s.inClass++
		}

		if (p.country === cc) {
			s.top1Correct++
			s.probs.push(p.confidence)
		}

		per.set(cc, s)
	}

	const rows = [...per.values()].toSorted((a, b) => a.cc.localeCompare(b.cc))
	const N = queries.length
	const inClass = rows.reduce((t, r) => t + r.inClass, 0)
	const top1 = rows.reduce((t, r) => t + r.top1Correct, 0)
	const inClassCorrectProbs = rows.flatMap((r) => r.probs)
	const inClassFalseRate = 1 - inClass / N
	const top1OfInClass = rows.reduce((t, r) => t + (classSet.has(r.cc) ? r.top1Correct : 0), 0)
	const inClassN = rows.reduce((t, r) => t + r.inClass, 0)

	const branch =
		inClassFalseRate > MAX_IN_CLASS_FALSE_RATE
			? "DATA GAP — class set does not cover the recoverable tranche; defer to a class-set-widening retrain."
			: top1OfInClass / Math.max(1, inClassN) < MIN_IN_CLASS_TOP1
				? "LOW-QUALITY SIGNAL — in-set top1 < 80%; lowering the threshold would hard-filter wrong guesses. Defer."
				: (median(inClassCorrectProbs) ?? 0) < HARD_PLACE_COUNTRY_MIN_CONF
					? "UNDER-CONFIDENT — in-set + top1 ≥ 80% but median prob_1 < 0.9; the M2 mass rule is the CPU fix (default-off)."
					: "NO CHANGE — in-set, confident, correct; the recoverable countries already clear the bar."

	const L: string[] = [
		"# #822 placer-frontier probe — can the deployed placer emit the recoverable tranche?",
		"",
		`_Model: \`${modelDir}\` (${meta.classes.length} classes). ${N} \`City, Country\` queries (shortest`,
		`first) across ${RECOVERABLE.length} placer-recoverable countries. prob_1 vs HARD_PLACE_COUNTRY_MIN_CONF = 0.9._`,
		"",
		`- in_class_set: **${formatPercent(inClass, N, 1, { zero: "clamp" })}** (${inClass}/${N}) — false rate **${(100 * inClassFalseRate).toFixed(1)}%**`,
		`- top1_correct (all): **${formatPercent(top1, N, 1, { zero: "clamp" })}** (${top1}/${N})`,
		`- top1_correct (in-set only): **${formatPercent(top1OfInClass, inClassN, 1, { zero: "clamp" })}** (${top1OfInClass}/${inClassN})`,
		`- median prob_1 (in-set correct): **${(median(inClassCorrectProbs) ?? 0).toFixed(3)}**`,
		"",
		`## Branch: ${branch}`,
		"",
		`Classes (${meta.classes.length}): \`${meta.classes.join(" ")}\``,
		"",
		"| Country | ISO2 | in-class | n | top1-correct | median prob_1 |",
		"| --- | --- | :---: | ---: | ---: | ---: |",
	]

	for (const r of rows) {
		L.push(
			`| ${ISO2_TO_NAME.get(r.cc) ?? r.cc} | ${r.cc} | ${classSet.has(r.cc) ? "✓" : "—"} | ${r.n} | ${formatPercent(r.top1Correct, r.n, 1, { zero: "clamp" })} | ${(median(r.probs) ?? 0).toFixed(2)} |`
		)
	}

	const md = L.join("\n")

	// oxlint-disable-next-line mailwoman/prefer-spliterator -- Re-splitting a string joined two lines above.
	console.log(md.split("\n").slice(0, 12).join("\n"))
	console.log("…")

	if (options.out) {
		await writeLocalTextFile(`${md}\n`, options.out)
		report?.(`[probe] wrote ${options.out}`)
	}

	return { branch, n: N, markdown: md }
}
