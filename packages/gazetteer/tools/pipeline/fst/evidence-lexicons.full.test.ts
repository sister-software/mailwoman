// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The full-scale locality-surface build against the live WOF admin DB.
 *
 *   not on the PR path by default.
 *   Measured 2026-08-02 this pair of tests was 236.9s of a 253s CI leg
 *   (172s after the scan memoization), and it grows with the gazetteer.
 *
 *   It runs in three places, each catching something the others cannot:
 *
 *   - `test.yml` job `lexicon-full`, path-conditional — a PR that changes the builder or its inputs.
 *   - `lexicon-nightly.yml` — data drift.
 *     The gazetteer is rebuilt outside any PR, so no path filter can see it.
 *     This is the only layer that catches that and the control for the fixture layer:
 *     if the fixture stops representing the real data, this check reports it.
 *   - `publish.yml` prepare — the release eval.
 *
 *   The every-PR law coverage lives in `evidence-lexicons.fixture.test.ts`, which asserts
 *   the same four laws against a seeded DB and is invariant to gazetteer size.
 *   What stays here is the coverage-scale claims — `entries > 10_000` and the nonzero skip
 *   counters — because those are claims about the gazetteer rather than about the laws.
 */

import { tempRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { describe, expect, it } from "vitest"

const ADMIN_DB = wofDatabasePath("admin-global-priority.db")

describe.skipIf(!(await pathExists(ADMIN_DB)))("locality-surface build — integration (admin DB)", () => {
	it("applies all three laws end to end", async () => {
		const { buildLocalitySurfaceLexicon } = await import("#tools/pipeline/fst/evidence-lexicons")
		const tmp = tempRootPath(`locality-surface-lexicon-test.json`)

		// v3-parity placetypes for run-to-run comparability with the probe chain's numbers.
		const built = await buildLocalitySurfaceLexicon({
			countries: ["FR"],
			placetypes: ["locality", "localadmin"],
			output: tmp,
		})

		expect(built.entries).toBeGreaterThan(10_000)
		expect(built.skippedDegenerate).toBeGreaterThan(0)
		expect(built.skippedProminence).toBeGreaterThan(0)

		const j = await readLocalJSONFile<{ entries: Record<string, number> }>(tmp)

		expect(j.entries.paris).toBe(3) // metro clears the person-name tier, homograph-flagged
		expect(j.entries.joseph).toBeUndefined() // law 3
		expect(j.entries["12"]).toBeUndefined() // letters-required
		expect(j.entries["de la"]).toBeUndefined() // law 1 compositional
	}, 600_000)

	it("v5: the census flip families are out, the legitimate entries stay", async () => {
		const { buildLocalitySurfaceLexicon } = await import("#tools/pipeline/fst/evidence-lexicons")
		const tmp = tempRootPath(`locality-surface-lexicon-v5-us-test.json`)

		const built = await buildLocalitySurfaceLexicon({
			countries: ["US"],
			placetypes: ["locality", "localadmin", "neighbourhood"],
			output: tmp,
		})

		expect(built.skippedRegionVocabulary).toBeGreaterThan(0)
		expect(built.skippedSubPhrase).toBeGreaterThan(0)

		const j = await readLocalJSONFile<{ entries: Record<string, number> }>(tmp)

		// Family F2b — directionals (neighborhoods that literally bear these names. law-1 closure):
		for (const s of ["east", "west", "north", "south", "northeast", "southwest"]) {
			expect(j.entries[s], s).toBeUndefined()
		}

		// Family F2 — region vocabulary (the evidence→region rotation rows):
		for (const s of ["washington", "wyoming", "vermont", "missouri", "north dakota"]) {
			expect(j.entries[s], s).toBeUndefined()
		}

		// WOF data-noise carriers with census receipts (the evidence supplemental-degenerate set):
		expect(j.entries.school).toBeUndefined()
		expect(j.entries.state).toBeUndefined()

		// The lexicon still contains the ordinary locality surfaces the census rows need.
		// (Not casper/ powell: Casper WY is a given-name homograph at 0.42 < the 0.45 law-3 tier,
		// Powell WY is below the law-2 floor. Both were absent from v4 too. Their census
		// flips were family-F1 street-code evidence, fixed in the street lexicon.)
		for (const s of ["fargo", "minot", "rutland", "plainfield", "cheyenne"]) {
			expect(j.entries[s], s).toBeDefined()
		}

		// Multi-token entries with a directional/state inside survive (only whole-surface exclusion):
		expect(j.entries["east nashville"]).toBeDefined()
	}, 600_000)
})
