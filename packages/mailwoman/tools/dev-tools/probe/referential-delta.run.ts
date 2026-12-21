// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This tool measures the D-rule prediction for ROAD_TO_V9 §2 R1's resolver half.
 *
 *   §2 R1 predicts a resolver delta of zero.
 *   Today's resolver already ranks namesakes by population.
 *
 *   The split only names that key `referential`, and `referentialFromPopulation` is
 *   a monotone transform of population — so the order cannot move.
 *   The prediction hasn't been measured.
 *
 *   This probe measures it, on the live gazetteer, in the one regime where the prediction could fail.
 *
 *   This is the regime where the prediction could fail, so the probe measures it directly.
 *
 *   `referentialFromPopulation` is `min(1, log2(1 + pop/1000) / 14)`: strictly increasing
 *   up to `REFERENTIAL_SATURATION_POPULATION` (16,383,000) and clamped to 1.0 above it.
 *   Two places that both clear that line score identically on referential
 *   while population would still separate them.
 *
 *   A comparator keyed on referential by itself would therefore reorder the world's
 *   largest cities — so `compareReferential` includes a raw population tiebreak.
 *   This probe checks whether the tiebreak makes the orderings agree.
 *
 *   It measures how much of the live gazetteer sits in the regime where the tiebreak matters.
 *   A claim about the saturated tail is exactly the kind of claim AGENTS.md directs
 *   us to spend one command on rather than reason about.
 *
 *   The probe performs two measurements:
 *
 *   1. **Gazetteer census** — every place at or above saturation plus every
 *      name-colliding pair where both bearers clear it.
 *      The second number is the population of cases where the tiebreak is required.
 *      If a zero count makes the tiebreak precautionary.
 *      A nonzero count means it prevents a real ordering change.
 *   2. **Live query replay** — every board query plus the namesake families,
 *      run through the real `findPlace`, with the returned candidate list re-sorted
 *      under both the pre-split key and `compareReferential`.
 *      Any row whose id sequence differs is a real resolver delta and is printed.
 *
 *   Usage: node packages/mailwoman/tools/dev-tools/probe/referential-delta.run.ts [--board <path>]
 */

import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { compareReferential, REFERENTIAL_SATURATION_POPULATION } from "@mailwoman/core/resolver"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { allRows, getRow } from "@mailwoman/core/utils"
import type { PlaceCandidate } from "@mailwoman/resolver-wof-sqlite"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"

import { resolveCandidateDBPath } from "#engine/resolver-backend"
import { loadHardCaseBoard } from "#tools/eval-harness/board/hard-case"

const { values } = parseArguments({ options: { board: { type: "string" } } })

// #region 1 — Gazetteer census of the saturated tail

const adminPath = wofDatabasePath("admin-global-priority.db")

console.log(`## Referential/population ordering — D-rule measurement\n`)
console.log(`Saturation population: ${REFERENTIAL_SATURATION_POPULATION.toLocaleString()}\n`)
console.log(`### 1. Live gazetteer census (\`${adminPath}\`)\n`)

if (!(await pathExists(adminPath))) {
	console.log(`- admin DB absent — census skipped\n`)
} else {
	using db = new DatabaseClient<WOFDatabase>(adminPath, { open: true })

	// `!` because the outer count(*) has no group BY, so SQLite always returns exactly one row.
	const saturated = getRow<{ c: number }>(
		db.prepare("SELECT count(*) AS c FROM place_population WHERE population >= ?"),
		REFERENTIAL_SATURATION_POPULATION
	)!.c

	// The configuration where the tiebreak is required: two current places sharing a name,
	// both clamped to referential 1.0.
	// No smaller value can produce a differing order.
	// Same one-row guarantee: the group BY is inside the subquery, the outer count(*) has none.
	const collidingPairs = getRow<{ c: number }>(
		db.prepare(
			`SELECT count(*) AS c FROM (
					SELECT s.name FROM spr s JOIN place_population p ON p.id = s.id
					WHERE s.is_current = 1 AND p.population >= ?
					GROUP BY s.name HAVING count(*) > 1
				)`
		),
		REFERENTIAL_SATURATION_POPULATION
	)!.c

	console.log(`- places at or above saturation: **${saturated.toLocaleString()}**`)
	console.log(`- names carrying MORE THAN ONE saturated place: **${collidingPairs.toLocaleString()}**`)

	const top = allRows<{ name: string; country: string; population: number }>(
		db.prepare(
			`SELECT s.name AS name, s.country AS country, p.population AS population
			 FROM spr s JOIN place_population p ON p.id = s.id
			 WHERE s.is_current = 1 AND p.population >= ? ORDER BY p.population DESC LIMIT 10`
		),
		REFERENTIAL_SATURATION_POPULATION
	)

	for (const r of top) {
		console.log(`  - ${r.name} (${r.country}) — ${r.population.toLocaleString()}`)
	}

	console.log("")
}

// #endregion

// #region 2 — Live query replay

/**
 * The pre-split within-tier key, verbatim from `lookup.ts` before the split:
 * raw population desc, weighted score as the tiebreak.
 *
 * Kept here so the comparison is against the code that shipped rather than against a paraphrase of it.
 */
const preSplitKey = (a: PlaceCandidate, b: PlaceCandidate): number =>
	(b.population ?? 0) - (a.population ?? 0) || b.score - a.score

/**
 * The post-split key from the same site.
 */
const postSplitKey = (a: PlaceCandidate, b: PlaceCandidate): number => compareReferential(a, b) || b.score - a.score

const candidatePath = await resolveCandidateDBPath()

console.log(`### 2. Live query replay\n`)

if (!candidatePath) {
	console.log(`- no candidate.db found — replay skipped\n`)
} else {
	const { WOFCandidateTableLookup } = await import("@mailwoman/resolver-wof-sqlite")
	using lookup = new WOFCandidateTableLookup({ databasePath: candidatePath })
	const board = await loadHardCaseBoard(values.board)

	// Board inputs and their probe surfaces: the input is what a user types,
	// the surface is the token whose namesakes are in contention.
	// Both go through the ranking.
	const queries = [...new Set([...board.map((c) => c.input), ...board.map((c) => c.probeSurface)])].toSorted()

	let differing = 0
	let saturatedCandidates = 0
	let compared = 0

	for (const text of queries) {
		let results: PlaceCandidate[]

		try {
			results = await lookup.findPlace({ text, limit: 20 })
		} catch (error) {
			console.log(`- \`${text}\` threw: ${(error as Error).message}`)

			continue
		}

		if (results.length < 2) continue

		compared++

		saturatedCandidates += results.filter((r) => (r.population ?? 0) >= REFERENTIAL_SATURATION_POPULATION).length

		const before = results.toSorted(preSplitKey).map((r) => r.id)
		const after = results.toSorted(postSplitKey).map((r) => r.id)

		if (before.join(",") !== after.join(",")) {
			differing++

			console.log(`- **DIFFERS** \`${text}\`: before=[${before.join(", ")}] after=[${after.join(", ")}]`)
		}
	}

	console.log(`- queries compared (≥2 candidates): **${compared}** of ${queries.length}`)
	console.log(`- candidates at or above saturation across all result sets: **${saturatedCandidates}**`)
	console.log(`- result sets whose ORDER differs pre-split vs post-split: **${differing}**\n`)
}

// #endregion
