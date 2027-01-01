// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Measure the coarse-placer's handling of the Latin-script off-map residual.
 *
 *   A Latin off-map address is handled when the model routes it to `other` or abstains.
 *   Anything else is a confident mis-placement onto a wrong trained country.
 *
 *   Reports handled-rate overall, by group (indist is held-out rows of trained-other countries,
 *   heldout is countries never trained), and by source country, plus where the misses land.
 *
 *   Run: `mailwoman placer eval latin-offmap --model <dir> [--abstain 0.5]`
 */

import { isOffMapHandled } from "@mailwoman/core/coarse-placer"
import { formatPercent } from "@mailwoman/core/utils"
import { basename, type PathBuilderLike, resolvePath, resolvePathBuilder } from "path-ts"

import { loadCoarsePlacer } from "#tools/coarse-placer/load"
import { defaultDataDir, defaultModelDir, readLatinOffmapRows } from "#tools/coarse-placer/paths"

/**
 * Samples a bucket needs before its off-map rate is reported rather than folded into the tail.
 */
const MIN_REPORTABLE_SAMPLES = 8

interface OffMapRow {
	raw: string
	country: string
	group: string
	srcCountry: string
}

/**
 * Options for {@linkcode evalLatinOffmap}.
 */
export interface EvalLatinOffmapOptions {
	/**
	 * Model artifact dir.
	 *
	 * @defaultValue `$MAILWOMAN_DATA_ROOT/coarse-placer/model`
	 */
	model?: PathBuilderLike
	/**
	 * Abstention threshold.
	 *
	 * @defaultValue `0.5`
	 */
	abstain?: number
	/**
	 * Dataset dir holding the Latin off-map test sets.
	 *
	 * @defaultValue `<repo>/data/coarse-placer`
	 */
	data?: PathBuilderLike
}

/**
 * Result of {@linkcode evalLatinOffmap}.
 */
export interface EvalLatinOffmapResult {
	n: number
	handled: number
}

/**
 * Coarse-placer Latin off-map handling eval.
 * See the module doc.
 *
 * Emits the report to stdout.
 */
export async function evalLatinOffmap(options: EvalLatinOffmapOptions = {}): Promise<EvalLatinOffmapResult> {
	const modelDir = resolvePathBuilder(options.model || defaultModelDir())
	const abstain = options.abstain ?? 0.5
	const dataDir = options.data || defaultDataDir()

	const placer = await loadCoarsePlacer(resolvePath(modelDir), { abstainBelow: abstain })

	const rows = await readLatinOffmapRows<OffMapRow>(dataDir)

	const by: Record<string, { n: number; ok: number }> = {} // key → {n, ok}
	const missTo: Record<string, number> = {} // wrong country → count
	const bump = (k: string): { n: number; ok: number } => (by[k] ??= { n: 0, ok: 0 })
	let n = 0
	let ok = 0
	const samples: string[] = []

	for (const r of rows) {
		const p = placer.predict(r.raw)
		const h = isOffMapHandled(p)

		n++

		if (h) {
			ok++
		}

		bump(`group:${r.group}`).n++

		bump(`cc:${r.srcCountry}`).n++

		if (h) {
			bump(`group:${r.group}`).ok++

			bump(`cc:${r.srcCountry}`).ok++
		} else {
			missTo[p.country!] = (missTo[p.country!] ?? 0) + 1

			if (samples.length < MIN_REPORTABLE_SAMPLES) {
				samples.push(`    ${r.srcCountry} → ${p.country} @${p.confidence.toFixed(2)}  «${r.raw.slice(0, 38)}»`)
			}
		}
	}

	console.log(`Latin off-map handling — model ${basename(modelDir)} (abstain ${abstain}, n=${n})`)
	console.log(`  OVERALL handled (OTHER-or-abstain): ${ok}/${n} (${formatPercent(ok, n)})  ← want ≥90%`)
	console.log(`  by group:`)

	for (const k of Object.keys(by)
		.filter((key) => key.startsWith("group:"))
		.toSorted()) {
		console.log(`    ${k.slice(6).padEnd(8)} ${formatPercent(by[k]!.ok, by[k]!.n)} (n=${by[k]!.n})`)
	}

	console.log(`  by source country:`)

	for (const k of Object.keys(by)
		.filter((key) => key.startsWith("cc:"))
		.toSorted()) {
		console.log(`    ${k.slice(3).padEnd(4)} ${formatPercent(by[k]!.ok, by[k]!.n)} (n=${by[k]!.n})`)
	}

	const misses = Object.entries(missTo).toSorted((a, b) => b[1] - a[1])

	if (misses.length) {
		console.log(`  misses land on: ${misses.map(([c, m]) => `${c}:${m}`).join(", ")}`)
	}

	if (samples.length) {
		console.log(`  sample misplacements:\n${samples.join("\n")}`)
	}

	return { n, handled: ok }
}
