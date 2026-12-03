#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Standalone offline scorer for the 2026-08-18 open-truth three-arm
// record (docs/records/evals/competitive-parity/2026-08-18-open-truth-three-arm.md).
//
// Recomputes every per-lane, pooled, and paired-bootstrap table from a committed
// results JSONL file with no network access and no workspace install.
//
// Run fresh Mailwoman or live external comparisons with the monorepo runner instead:
//   node packages/mailwoman/tools/dev-tools/benchmark/open-truth.run.ts --run
//
// Usage:
//   node open-truth-three-arm.mjs node open-truth-three-arm.mjs --results path/to/results.jsonl

// oxlint-disable-next-line typescript/no-restricted-imports -- standalone offline scorer (node builtins only)
import { readFile } from "node:fs/promises"
// oxlint-disable-next-line typescript/no-restricted-imports -- standalone offline scorer (node builtins only)
import { dirname, join } from "node:path"
// oxlint-disable-next-line typescript/no-restricted-imports -- standalone offline scorer (node builtins only)
import { fileURLToPath } from "node:url"
// oxlint-disable-next-line typescript/no-restricted-imports -- standalone offline scorer (node builtins only)
import { parseArgs } from "node:util"

const HERE = dirname(fileURLToPath(import.meta.url))

const { values: flags } = parseArgs({
	options: {
		results: { type: "string", default: join(HERE, "open-truth-results.jsonl") },
	},
})

const THRESHOLDS = [1, 5, 25]
const BOOTSTRAP_SEED = 20_260_807
const BOOTSTRAP_RESAMPLES = 1000
const SEED_STRIDE = 7919
const CI_LOWER_QUANTILE = 0.025
const CI_UPPER_QUANTILE = 0.975

const ARMS = [
	["mailwoman", "mailwoman_km"],
	["pelias", "pelias_km"],
	["photon", "photon_km"],
]

// mulberry32 — matches @mailwoman/core/math/random.
function mulberry32(a) {
	return function () {
		a |= 0
		// oxlint-disable-next-line mailwoman/prefer-home -- standalone offline scorer outside workspace imports
		a = (a + 0x6d_2b_79_f5) | 0
		let t = Math.imul(a ^ (a >>> 15), 1 | a)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t

		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
	}
}

async function readJSONL(path) {
	// oxlint-disable-next-line mailwoman/prefer-spliterator -- standalone offline scorer; committed panel is 297 rows
	const rawLines = (await readFile(path, "utf8")).trim().split("\n")

	// oxlint-disable-next-line no-restricted-properties -- standalone offline scorer; throwing on corrupt JSON is expected
	return rawLines.map((line) => JSON.parse(line))
}

const isHit = (distance, threshold) => typeof distance === "number" && distance <= threshold

async function score() {
	const rows = await readJSONL(flags.results)
	const lanes = [...new Set(rows.map((r) => r.locale))].toSorted()
	const lines = []

	const fmt = (hits, n) => `${hits}/${n} (${((100 * hits) / n).toFixed(1)}%)`

	lines.push("## Per-lane, three arms (n, @1 km, @5 km, @25 km, no result)")
	lines.push("")
	lines.push("| lane | n | arm | @1 km | @5 km | @25 km | no result |")
	lines.push("|---|---|---|---|---|---|---|")

	for (const lane of lanes) {
		const group = rows.filter((r) => r.locale === lane)

		for (const [arm, key] of ARMS) {
			const distances = group.map((r) => r[key])
			const none = distances.filter((x) => typeof x !== "number").length

			lines.push(
				`| ${lane} | ${group.length} | ${arm} | ${fmt(distances.filter((x) => isHit(x, 1)).length, group.length)} | ${fmt(distances.filter((x) => isHit(x, 5)).length, group.length)} | ${fmt(distances.filter((x) => isHit(x, 25)).length, group.length)} | ${none} |`
			)
		}
	}

	lines.push("")
	lines.push("## Pooled over all published rows")
	lines.push("")
	lines.push("| arm | n | @1 km | @5 km | @25 km | no result |")
	lines.push("|---|---|---|---|---|---|")

	for (const [arm, key] of ARMS) {
		const distances = rows.map((r) => r[key])
		const none = distances.filter((x) => typeof x !== "number").length

		lines.push(
			`| ${arm} | ${rows.length} | ${fmt(distances.filter((x) => isHit(x, 1)).length, rows.length)} | ${fmt(distances.filter((x) => isHit(x, 5)).length, rows.length)} | ${fmt(distances.filter((x) => isHit(x, 25)).length, rows.length)} | ${none} |`
		)
	}

	lines.push("")
	lines.push(`## Paired bootstrap, Mailwoman − Pelias (seed ${BOOTSTRAP_SEED}, ${BOOTSTRAP_RESAMPLES} resamples)`)
	lines.push("")
	lines.push("| group | n | threshold | mw | pelias | diff | 95% CI |")
	lines.push("|---|---|---|---|---|---|---|")
	let seedCounter = 0

	for (const [label, group] of [
		["pooled", rows],
		...lanes.map((lane) => [lane, rows.filter((r) => r.locale === lane)]),
	]) {
		for (const threshold of THRESHOLDS) {
			const mw = group.map((r) => isHit(r.mailwoman_km, threshold))
			const pe = group.map((r) => isHit(r.pelias_km, threshold))
			const n = group.length
			const rand = mulberry32(BOOTSTRAP_SEED + seedCounter++ * SEED_STRIDE)
			const diffs = new Float64Array(BOOTSTRAP_RESAMPLES)

			for (let b = 0; b < BOOTSTRAP_RESAMPLES; b++) {
				let mwHit = 0
				let peHit = 0

				for (let i = 0; i < n; i++) {
					const idx = Math.floor(rand() * n)

					if (mw[idx]) {
						mwHit++
					}

					if (pe[idx]) {
						peHit++
					}
				}

				diffs[b] = mwHit / n - peHit / n
			}

			const sorted = diffs.toSorted()
			const mwRate = (100 * mw.filter(Boolean).length) / n
			const peRate = (100 * pe.filter(Boolean).length) / n
			const lo = 100 * sorted[Math.floor(BOOTSTRAP_RESAMPLES * CI_LOWER_QUANTILE)]
			const hi = 100 * sorted[Math.floor(BOOTSTRAP_RESAMPLES * CI_UPPER_QUANTILE)]

			lines.push(
				`| ${label} | ${n} | ${threshold} km | ${mwRate.toFixed(1)}% | ${peRate.toFixed(1)}% | ${(mwRate - peRate).toFixed(1)} pp | [${lo.toFixed(1)}, ${hi.toFixed(1)}] |`
			)
		}
	}

	lines.push("")
	lines.push("## Rows where an arm returned no result (miss at every threshold)")
	lines.push("")

	for (const row of rows) {
		const none = ARMS.filter(([, key]) => typeof row[key] !== "number").map(([arm]) => arm)

		if (none.length) {
			lines.push(`- ${row.id} (${row.country}): ${none.join(", ")} | ${row.input}`)
		}
	}

	process.stdout.write(`${lines.join("\n")}\n`)
}

await score()
