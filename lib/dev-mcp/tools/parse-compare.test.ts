// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The span diff is where a parse comparison can report a wrong result without an error.
 *
 *   Both parsers speak libpostal's label vocabulary.
 *   Mailwoman's route into it maps several tags to one label.
 *
 *   The comparison can mislead in two opposite ways: it can report a disagreement
 *   that's really a case or segmentation difference, or report an agreement that's
 *   really two different tags landing on one label.
 */

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { describe, expect, it } from "vitest"

import {
	diffSpans,
	projectExpectedSpans,
	readLibpostalCache,
	SpanVerdict,
	spansMatchExpected,
	writeLibpostalCache,
	type LabelledSpan,
} from "#dev-mcp/parse/compare"

function span(label: string, value: string, tag: string | null = null): LabelledSpan {
	return { label, value, tag }
}

describe("diffSpans", () => {
	it("folds case, since libpostal lowercases and mailwoman does not", () => {
		const [diff] = diffSpans([span("city", "Bristol", "locality")], [span("city", "bristol")])

		expect(diff).toMatchObject({ verdict: SpanVerdict.Agree })
	})

	it("joins repeated labels before comparing", () => {
		// libpostal emits one span per occurrence.
		// Mailwoman's collapse can emit a different number for the same reading.
		// An occurrence-by-occurrence comparison reports a segmentation difference as a parse disagreement.
		const [diff] = diffSpans(
			[span("road", "Main St", "intersection_a"), span("road", "5th Ave", "intersection_b")],
			[span("road", "main st 5th ave")]
		)

		expect(diff).toMatchObject({ verdict: SpanVerdict.Agree, mailwoman: "Main St 5th Ave" })
	})

	it("marks a label several mailwoman tags collapse onto", () => {
		// `road` represents street, intersection_a and intersection_b, so agreeing
		// on it isn't agreeing on what was asserted.
		// Without the marker a reader takes the label at face value.
		const [diff] = diffSpans([span("road", "Main St", "street")], [span("road", "main st")])

		expect(diff?.collapsed_from).toContain("intersection_a")
		expect(diff?.collapsed_from).toContain("street")
	})

	it("leaves a one-to-one label unmarked", () => {
		const [diff] = diffSpans([span("postcode", "EC3A 8BN", "postcode")], [span("postcode", "ec3a 8bn")])

		expect(diff).toHaveProperty("collapsed_from", null)
	})

	it("names which side produced a label the other did not", () => {
		const diff = diffSpans([span("suburb", "St Mary Axe", "dependent_locality")], [span("house", "st andrew church")])

		expect(diff.find((entry) => entry.label === "suburb")).toMatchObject({
			verdict: SpanVerdict.MailwomanOnly,
			libpostal: null,
		})

		expect(diff.find((entry) => entry.label === "house")).toMatchObject({
			verdict: SpanVerdict.LibpostalOnly,
			mailwoman: null,
		})
	})

	it("reports a real value disagreement as one", () => {
		const [diff] = diffSpans([span("road", "St Andrew Undershaft Church", "street")], [span("road", "st mary axe")])

		expect(diff).toMatchObject({
			verdict: SpanVerdict.ValueDiffers,
			mailwoman: "St Andrew Undershaft Church",
			libpostal: "st mary axe",
		})
	})
})

describe("projectExpectedSpans and spansMatchExpected", () => {
	it("projects both string and string-array expectations into libpostal labels and compares case-folded", () => {
		const expected = projectExpectedSpans({
			house_number: ["350"],
			street: ["5th Ave"],
			locality: "New York",
			region: "NY",
		})

		expect(expected).toEqual([
			{ label: "house_number", value: "350", tag: "house_number" },
			{ label: "road", value: "5th Ave", tag: "street" },
			{ label: "city", value: "New York", tag: "locality" },
			{ label: "state", value: "NY", tag: "region" },
		])

		expect(
			spansMatchExpected(
				[span("house_number", "350"), span("road", "5th ave"), span("city", "new york"), span("state", "ny")],
				expected
			)
		).toBe(true)

		expect(
			spansMatchExpected(
				[span("house_number", "350"), span("road", "5th ave"), span("city", "brooklyn"), span("state", "ny")],
				expected
			)
		).toBe(false)
	})
})

describe("libpostal disk cache", () => {
	it("round-trips cached spans by declared version", async () => {
		await using dir = await temporaryDirectory("mwdev-lp-cache-")
		const version = "pelias/libpostal-service@test"

		expect((await readLibpostalCache(version, dir.path())).size).toBe(0)

		const entries = new Map<string, LabelledSpan[]>([
			["350 5th Ave, New York, NY 10118", [span("house_number", "350"), span("road", "5th ave")]],
		])

		await writeLibpostalCache(version, entries, dir.path())

		const loaded = await readLibpostalCache(version, dir.path())

		expect(loaded.get("350 5th Ave, New York, NY 10118")).toEqual([
			span("house_number", "350"),
			span("road", "5th ave"),
		])
	})
})
