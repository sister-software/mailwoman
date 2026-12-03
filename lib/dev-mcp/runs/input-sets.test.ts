// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { dataRootPath } from "@mailwoman/core/data-root"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { describe, expect, it } from "vitest"

import type { InputSetRef } from "#dev-mcp/runs/input-sets"
import { resolveInputSet } from "#dev-mcp/runs/input-sets"

/**
 * Whether the panel artifact is present.
 *
 * The panel and golden sets live under `$MAILWOMAN_DATA_ROOT` and are absent in CI,
 * so their suites are presence-conditional and a skipped suite isn't a passing one.
 */
const havePanel = await pathExists(dataRootPath("pelias-rig", "panel", "panel-v2.jsonl"))
const havePanel21 = await pathExists(dataRootPath("pelias-rig", "panel", "panel-v2.1.jsonl"))
const haveGolden = await pathExists(dataRootPath("eval", "golden", "v0.1.3", "dev", "us.jsonl"))
/**
 * The `us` holdout source only, because `fr` is a 5.06 GB CSV that a reservoir draw
 * reads end to end — 45.5 s against `us`'s 113 ms — and exercising it in a unit
 * suite would cost more than every other test here combined.
 */
const haveHoldoutUS = await pathExists(dataRootPath("corpus", "staging", "fdic-us.csv"))

describe("resolveInputSet — board", () => {
	it("defaults to the whole board and reports its live corpus hash", async () => {
		const set = await resolveInputSet({ kind: "board" })

		expect(set.selection).toBe("full")
		expect(set.n).toBeGreaterThan(500)
		expect(set.populationN).toBeNull()
		// Recomputed per resolve, never cached.
		expect(set.corpusHash).toMatch(/^[0-9a-f]{64}$/)
	})

	it("reports what a subset EXCLUDED, not only what it kept", async () => {
		const set = await resolveInputSet({ kind: "board", country: "GB" })

		expect(set.selection).toBe("subset")
		expect(set.n).toBeGreaterThan(0)
		expect(set.populationN).toBeGreaterThan(set.n)
		expect(set.notCovered.some((line) => line.startsWith("countries excluded:"))).toBe(true)
	})

	it("carries a truth census, so a set with no coordinate truth says so before the run", async () => {
		const set = await resolveInputSet({ kind: "board" })
		const { components, coordinates, tier, none } = set.hasTruth

		expect(components + coordinates + tier + none).toBeGreaterThan(0)
	})

	it("carries the runtime route separately from truth country", async () => {
		const set = await resolveInputSet({ kind: "board" })
		const localeRow = set.inputs.find((row) => row.seed?.locale && row.seed.country !== row.seed.locale.split("-")[1])

		expect(localeRow).toBeDefined()
		expect(localeRow?.routeCountry).toBe(localeRow?.seed?.locale?.split("-")[1])
		expect(localeRow?.country).toBe(localeRow?.seed?.country)
	})
})

describe("resolveInputSet — literal", () => {
	it("requires a reason, because a hand-picked panel is a claim", async () => {
		await expect(resolveInputSet({ kind: "literal", inputs: ["Paris"], why: "" })).rejects.toThrow(/requires `why`/)
	})

	it("echoes the reason so it travels with every number the set produces", async () => {
		const set = await resolveInputSet({ kind: "literal", inputs: ["Paris", "Lyon"], why: "two FR controls" })

		expect(set.why).toBe("two FR controls")
		expect(set.selection).toBe("hand-picked")
	})

	it("reports that hand-picked inputs carry no truth and so cannot be graded", async () => {
		const set = await resolveInputSet({ kind: "literal", inputs: ["Paris"], why: "control" })

		expect(set.hasTruth.none).toBe(1)
		expect(set.notes.join(" ")).toContain("observed but not graded")
		expect(set.inputs[0]).toHaveProperty("routeCountry", null)
	})

	it("rejects an empty set rather than measuring nothing", async () => {
		await expect(resolveInputSet({ kind: "literal", inputs: [], why: "x" })).rejects.toThrow(/at least one input/)
	})

	it("carries a literal input's expected components as truth and folds them into the set ID", async () => {
		const row = { input: "Little Britain Lake, Uxbridge", lat: 51.5195735, lon: -0.4897194 }
		const components = { venue: "Little Britain Lake", locality: "Uxbridge" }

		const withComponents = await resolveInputSet({
			kind: "literal",
			inputs: [{ ...row, country: "gb", components }],
			why: "band",
		})

		const coordinateOnly = await resolveInputSet({ kind: "literal", inputs: [row], why: "band" })

		expect(withComponents.inputs[0]).toHaveProperty("expectComponents", components)
		expect(withComponents.inputs[0]).toHaveProperty("country", "GB")
		expect(coordinateOnly.inputs[0]).toHaveProperty("country", null)
		expect(withComponents.hasTruth).toMatchObject({ components: 1, coordinates: 1, none: 0 })
		expect(withComponents.notes.join(" ")).toContain("Every row also states expected components")
		expect(coordinateOnly.inputs[0]).toHaveProperty("expectComponents", null)
		expect(coordinateOnly.hasTruth.components).toBe(0)
		expect(withComponents.setID).not.toBe(coordinateOnly.setID)
	})
})

describe.skipIf(!havePanel)("resolveInputSet — panel", () => {
	it("resolves the pre-registered v2 panel with a coordinate on every row", async () => {
		const set = await resolveInputSet({ kind: "panel", version: "v2" })

		expect(set.n).toBe(420)
		expect(set.hasTruth.coordinates).toBe(420)
		expect(set.hasTruth.none).toBe(0)
	})

	it("carries truth_type per row rather than blending it away", async () => {
		// The benchmark plan's own rule: a headline @1km lives or dies on truth_type.
		// A caller that cannot see it reports a number about its own row mix.
		const set = await resolveInputSet({ kind: "panel", version: "v2" })

		expect(set.inputs.some((row) => row.truthType === "rooftop")).toBe(true)
		expect(set.notes.join(" ")).toContain("truth_type")
	})

	it("reports what a truth_type subset excluded", async () => {
		const set = await resolveInputSet({ kind: "panel", version: "v2", truth_type: "rooftop" })

		expect(set.selection).toBe("subset")
		expect(set.populationN).toBe(420)
		expect(set.notCovered.join(" ")).toContain("truth types excluded")
	})
})

describe.skipIf(!havePanel21)("resolveInputSet — panel v2.1", () => {
	it("resolves the re-sourced v2.1 panel with a coordinate on every row", async () => {
		const set = await resolveInputSet({ kind: "panel", version: "v2.1" })

		expect(set.n).toBe(420)
		expect(set.hasTruth.coordinates).toBe(420)
		expect(set.hasTruth.none).toBe(0)
	})
})

describe.skipIf(!haveGolden)("resolveInputSet — golden", () => {
	it("counts component expectations rather than reporting them as nothing", async () => {
		const set = await resolveInputSet({ kind: "golden" })

		expect(set.hasTruth.components).toBe(set.n)
		expect(set.hasTruth.none).toBe(0)
	})

	it("names the dev split as the tuning half", async () => {
		const set = await resolveInputSet({ kind: "golden", split: "dev" })

		expect(set.notes.join(" ")).toContain("TUNING half")
	})
})

describe("resolveInputSet — parity", () => {
	it("skips tombstones, matching the harness's own live count", async () => {
		// The parity fixtures contain 376 rows, including tombstones without expected parses.
		// into the denominator, so `parity-corpus.ts` filters `!dropped && expect`.
		const set = await resolveInputSet({ kind: "parity" })

		expect(set.inputs.every((row) => row.expectComponents != null)).toBe(true)
		expect(set.notes.join(" ")).toContain("tombstones skipped")
	})

	it("reports zero coordinate truth, so a distance claim cannot be built on it", async () => {
		const set = await resolveInputSet({ kind: "parity" })

		expect(set.hasTruth.coordinates).toBe(0)
		expect(set.notes.join(" ")).toContain("NO coordinates")
	})
})

describe("resolveInputSet — open-truth", () => {
	it("loads the committed 297-row open-truth rooftop panel and supports lane filtering", async () => {
		const full = await resolveInputSet({ kind: "open-truth" })

		expect(full.setID).toBe("open-truth")
		expect(full.n).toBe(297)
		expect(full.hasTruth.coordinates).toBe(297)
		expect(full.hasTruth.none).toBe(0)

		const de = await resolveInputSet({ kind: "open-truth", lane: "de-de" })

		expect(de.setID).toBe("open-truth:de-de")
		expect(de.n).toBe(49)
		expect(de.selection).toBe("subset")
		expect(de.populationN).toBe(297)
		expect(de.inputs.every((row) => row.routeCountry === "DE")).toBe(true)
	})
})

describe.skipIf(!haveGolden)("a corpus that cannot be read", () => {
	it("refuses rather than resolving to an empty set", async () => {
		// An empty set measures zero differences.
		// That reads as "no effect" instead of "no run occurred".
		await expect(resolveInputSet({ kind: "golden", version: "v9.9.9-nonexistent" })).rejects.toThrow(
			/resolved no rows|not found/
		)
	})
})

describe.skipIf(!haveHoldoutUS)("resolveInputSet — holdout", () => {
	it("draws the requested size and reports what it drew from", async () => {
		const set = await resolveInputSet({ kind: "holdout", source: "us", n: 25, seed: 7 })

		expect(set.n).toBe(25)
		expect(set.populationN).toBeGreaterThan(70_000)
		expect(set.selection).toBe("random-draw")
	})

	it("is a random draw, not a declared subset — the two support opposite claims", async () => {
		// A declared subset generalizes to no population beyond its predicate,
		// while this is the one set in this file whose rate estimates the population's,
		// so the sentence a caller relays has to say so.
		const set = await resolveInputSet({ kind: "holdout", source: "us", n: 25, seed: 7 })

		expect(set.selection).not.toBe("subset")
		expect(set.hasTruth.coordinates).toBe(25)
	})

	it("reproduces the same rows for the same seed", async () => {
		const [first, second] = await Promise.all([
			resolveInputSet({ kind: "holdout", source: "us", n: 25, seed: 7 }),
			resolveInputSet({ kind: "holdout", source: "us", n: 25, seed: 7 }),
		])

		expect(second.sha256).toBe(first.sha256)
	})

	it("draws different rows for a different seed", async () => {
		const [a, b] = await Promise.all([
			resolveInputSet({ kind: "holdout", source: "us", n: 25, seed: 7 }),
			resolveInputSet({ kind: "holdout", source: "us", n: 25, seed: 8 }),
		])

		expect(b.sha256).not.toBe(a.sha256)
	})

	it("says in the result whether the draw was seeded, because that decides what it may be used for", async () => {
		const seeded = await resolveInputSet({ kind: "holdout", source: "us", n: 10, seed: 1 })
		const fresh = await resolveInputSet({ kind: "holdout", source: "us", n: 10 })

		expect(seeded.notes.join(" ")).toContain("Seeded with 1")
		expect(fresh.notes.join(" ")).toContain("UNSEEDED")
	})

	it("refuses an unknown source rather than resolving to an empty set", async () => {
		// `source` arrives from an MCP tool call as untrusted JSON, so the refusal is
		// a runtime check on a value the signature forbids.
		// `Reflect.set` puts it in the field without asserting "de" is a HoldoutSource.
		const unknownSource: Extract<InputSetRef, { kind: "holdout" }> = { kind: "holdout" }

		Reflect.set(unknownSource, "source", "de")

		await expect(resolveInputSet(unknownSource)).rejects.toThrow(/unknown holdout source/)
	})
})

describe("resolveInputSet — ladder", () => {
	it("expands every truth-containing board row into prefix rungs that carry the row's truth and locale hint", async () => {
		const board = await resolveInputSet({ kind: "board", country: "GB" })
		const ladder = await resolveInputSet({ kind: "ladder", country: "GB" })
		const truthRows = board.inputs.filter((row) => typeof row.truthLat === "number")

		expect(ladder.setID).toBe("ladder:GB")
		expect(ladder.n).toBe(ladder.inputs.length)
		expect(ladder.n).toBeGreaterThan(truthRows.length)

		const first = truthRows[0]!
		const rungs = ladder.inputs.filter((row) => row.id.startsWith(`${first.id}@`))

		// The full string is a rung, so the row's ordinary grade is reproducible inside the ladder.
		expect(rungs.at(-1)?.input).toBe(first.input)
		expect(rungs.at(-1)?.id).toBe(`${first.id}@${first.input.length}`)

		for (const rung of rungs) {
			expect(rung.seed).toBeNull()
			expect(rung.expectComponents).toBeNull()
			expect(rung.truthLat).toBe(first.truthLat)
			expect(rung.toleranceM).toBe(first.toleranceM)
			expect(rung.routeCountry).toBe("GB")
			expect(rung.fuzzyCountryScope).toBe("GB")
			expect(rung.defaultCountry).toBe("GB")
		}

		expect(ladder.hasTruth.coordinates).toBe(ladder.n)
	})
})

describe("resolveInputSet — clarity and parity normalization", () => {
	it("expands truth-coordinate board rows into clarity levels with routeCountry and level tags", async () => {
		const clarity = await resolveInputSet({ kind: "clarity", country: "US", limit: 5 })

		expect(clarity.setID).toBe("clarity:US")
		expect(clarity.n).toBeGreaterThan(5)
		expect(clarity.inputs.every((row) => row.seed === null && typeof row.level === "string")).toBe(true)
		expect(clarity.inputs.some((row) => row.level === "full")).toBe(true)
		expect(clarity.inputs.every((row) => row.defaultCountry === null && row.fuzzyCountryScope === null)).toBe(true)
	})

	it("normalizes parity expect arrays to plain strings so downstream graders do not crash", async () => {
		const parity = await resolveInputSet({ kind: "parity", country: "US" })

		expect(parity.n).toBeGreaterThan(0)

		for (const row of parity.inputs) {
			expect(row.expectComponents).not.toBeNull()

			for (const value of Object.values(row.expectComponents!)) {
				expect(typeof value).toBe("string")
			}
		}
	})
})
