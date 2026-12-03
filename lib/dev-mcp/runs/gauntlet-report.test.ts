// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { parseGauntletReport, summarizeGauntletReport } from "#dev-mcp/runs/gauntlet-report"

// The Who's On First placetype GB towns are typed as, spelled as the gazetteer spells it.
const TOWN_PLACETYPE = "neighbourhood"

const STDOUT = `
=== Gauntlet · regression (352/354 counted cases pass, 203 tracked) ===
  ✗ es-op3-southeast-portopetro "Southeast, Carrer Passeig d'es Port, 15, 07691 Portopetro": coord 2.02km off
  ✗ gb-op2-st-margarets-hope "St Margaret's Hope, Orkney KW17 2QG": locality "null" ≠ "St Margaret's Hope"

tracked (known_fail / improvement_target, non-blocking):
  ~ ad-cs-andorra-la-vella [improvement_target]: coord 235.83km off (tol 25000m)

unreachable by data (1): coordinate failures whose expected admin component the candidate table holds only outside the band its tag selects
  ◦ gb-vob-little-britain-lake [improvement_target] "Little Britain Lake, Uxbridge": expected locality "Uxbridge" UNREACHABLE in band [locality, borough, localadmin]: GB holds it as ${TOWN_PLACETYPE} ×1

postcode-country coherence fired on 110/558 cases:
  · venue-nooyork-gravilliers-range "NooYork, 46/48 Rue des Gravilliers, 75003 Paris" → country scoped to FR

⚠ tracked cases that now PASS — promote to status=pass:
  + ni-ws-antiguo-cine-gonzalez-pluscode [improvement_target] now PASSES — promote to status=pass

verdict: FAIL
`

const STDERR = `[gauntlet] gazetteerPrior=ON postcodeCountryCoherence=default\n`

describe("parseGauntletReport", () => {
	it("reads the counted header, which is the verdict's denominator", () => {
		const report = parseGauntletReport(STDOUT, STDERR)

		expect(report.layers).toEqual([{ layer: "regression", counted_pass: 352, counted_total: 354, tracked: 203 }])
	})

	it("reads the verdict", () => {
		expect(parseGauntletReport(STDOUT, STDERR).verdict).toBe("FAIL")
	})

	it("carries the pins line, so two logs differing by a flag say which flag", () => {
		expect(parseGauntletReport(STDOUT, STDERR).pins).toContain("gazetteerPrior=ON")
	})

	it("reads the firing count separately from the verdict", () => {
		// An unchanged verdict from a mechanism that never ran proves no fact.
		expect(parseGauntletReport(STDOUT, STDERR).postcode_country_coherence_fired_on).toEqual({ n: 110, of: 558 })
	})

	it("collects counted failures and promote candidates", () => {
		const report = parseGauntletReport(STDOUT, STDERR)

		expect(report.counted_failures).toHaveLength(2)
		expect(report.counted_failures[0]).toContain("es-op3-southeast-portopetro")
		expect(report.now_passing).toEqual(["ni-ws-antiguo-cine-gonzalez-pluscode [improvement_target]"])
	})

	it("does not count a tracked non-blocking row as a counted failure", () => {
		// The `~` rows are non-blocking.
		// Their inclusion would inflate the failure count behind the verdict.
		expect(parseGauntletReport(STDOUT, STDERR).counted_failures.every((f) => !f.includes("andorra"))).toBe(true)
	})

	it("reports an absent verdict as absent, never as FAIL", () => {
		// A killed or crashed run and a graded failure are different facts.
		const report = parseGauntletReport("=== Gauntlet · regression (10/10 counted cases pass) ===\n", "")

		expect(report.verdict).toBeNull()
		expect(report.unparsed.join(" ")).toContain("did not reach a verdict")
	})

	it("says when there is no counted header rather than implying a clean run", () => {
		const report = parseGauntletReport("some unrelated output\n", "")

		expect(report.layers).toHaveLength(0)
		expect(report.unparsed.join(" ")).toContain("Do not read the absence of failures as a clean run")
	})

	it("says a missing firing line is not evidence about the pinned pin", () => {
		const report = parseGauntletReport("verdict: PASS\n", "")

		expect(report.postcode_country_coherence_fired_on).toBeNull()
		expect(report.unparsed.join(" ")).toContain("no other pin prints a firing count")
	})

	it("handles a multi-layer run", () => {
		const report = parseGauntletReport(
			"=== Gauntlet · regression (352/354 counted cases pass, 203 tracked) ===\n" +
				"=== Gauntlet · metamorphic (48/50 counted cases pass) ===\nverdict: PASS\n",
			""
		)

		expect(report.layers.map((l) => l.layer)).toEqual(["regression", "metamorphic"])
		expect(report.layers[1]!.tracked).toBe(0)
	})

	it("preserves an earlier FAIL verdict when a later layer passes and reads combined uppercase verdicts", () => {
		const report = parseGauntletReport(
			"=== Gauntlet · regression (352/354 counted cases pass) ===\nverdict: FAIL\n" +
				"=== Gauntlet · metamorphic (48/50 checks pass) ===\nverdict: PASS\n" +
				"VERDICT: FAIL — do not ship\n",
			""
		)

		expect(report.verdict).toBe("FAIL")
	})

	it("reads indented holdout verdicts and non-regression headers without false unparsed header errors", () => {
		const report = parseGauntletReport("=== Gauntlet · holdout (fr, n=300) ===\n  verdict: PASS\n", "")

		expect(report.verdict).toBe("PASS")
		expect(report.unparsed.join(" ")).not.toContain("Do not read the absence of failures")
	})
})

describe("the unreachable-by-data section", () => {
	it("reads the listed rows verbatim and keeps them out of the counted failures", () => {
		const report = parseGauntletReport(STDOUT, STDERR)

		expect(report.unreachable_by_data).toEqual([
			`gb-vob-little-britain-lake [improvement_target] "Little Britain Lake, Uxbridge": expected locality "Uxbridge" UNREACHABLE in band [locality, borough, localadmin]: GB holds it as ${TOWN_PLACETYPE} ×1`,
		])

		expect(report.unreachable_by_data_unread).toBeNull()
		expect(report.counted_failures.every((f) => !f.includes("little-britain-lake"))).toBe(true)
	})

	it("keeps a read that found no row apart from a section that is absent", () => {
		const read = parseGauntletReport(
			"unreachable by data (0): coordinate failures whose expected admin component …\n",
			""
		)

		const absent = parseGauntletReport("=== Gauntlet · regression (10/10 counted cases pass) ===\n", "")

		expect(read.unreachable_by_data).toEqual([])
		expect(absent.unreachable_by_data).toBeNull()
		expect(absent.unparsed.some((note) => note.includes("unreachable by data"))).toBe(true)
	})

	it("records the layer's statement that the table was not read", () => {
		const report = parseGauntletReport(
			"unreachable by data: NOT READ (no candidate table resolved, so reachability is unknown for every row)\n",
			""
		)

		expect(report.unreachable_by_data).toBeNull()
		expect(report.unreachable_by_data_unread).toContain("NOT READ")

		expect(
			summarizeGauntletReport({
				...report,
				layers: [{ layer: "regression", counted_pass: 1, counted_total: 1, tracked: 0 }],
			})
		).toContain("Reachability was not read")
	})
})

describe("summarizeGauntletReport", () => {
	it("leads with the counted fraction, not the verdict word", () => {
		const summary = summarizeGauntletReport(parseGauntletReport(STDOUT, STDERR))

		expect(summary.startsWith("regression 352/354 counted")).toBe(true)
		expect(summary).toContain("Verdict FAIL")
		expect(summary).toContain("2 counted failures")
		expect(summary).toContain("1 coordinate failure sit")
		expect(summary).toContain("fired on 110/558")
	})

	it("refuses to summarize a run with no header", () => {
		expect(summarizeGauntletReport(parseGauntletReport("nothing\n", ""))).toContain("no pass count to report")
	})
})
