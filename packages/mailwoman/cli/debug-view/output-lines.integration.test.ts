// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The output pane's line list: section order and which sections disappear
 *   when their source has no content.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { outputLines } from "#cli/debug-view/output-lines"
import type { GeocodeTrace } from "#geocode"

const TREE = {
	raw: "3215 SE Clinton St, Portland OR",
	roots: [
		{
			tag: "locality",
			value: "Portland",
			start: 20,
			end: 28,
			confidence: 0.97,
			children: [{ tag: "street", value: "SE Clinton St", start: 5, end: 18, confidence: 0.98, children: [] }],
		},
	],
} as AddressTree

const RESULT = {
	input: TREE.raw,
	lat: 45.50380788700005,
	lon: -122.6322,
	resolution_tier: "address_point",
	epistemic_status: "observed",
	uncertainty_m: 1,
	countryCode: "US",
	components: {},
	locality: null,
	region: null,
	postcode: null,
	house_number: null,
	street: null,
	venue: null,
	dependent_locality: null,
	unit: null,
	postcode_country_scope: null,
	hierarchy: [
		{
			tag: "locality",
			value: "Portland",
			name: "Portland",
			placeID: "wof:101715829",
			lat: 45.537178,
			lon: -122.65,
			in_winner_lineage: null,
		},
	],
	candidates: [
		{
			name: "Portland",
			tag: "locality",
			value: "Portland",
			placetype: "locality",
			lat: 45.5,
			lon: -122.6,
			countryCode: "US",
			placeID: "wof:101715829",
			score: 6.2,
		},
		{
			name: "Portland",
			tag: "locality",
			value: "Portland",
			placetype: "locality",
			lat: 43.66,
			lon: -70.25,
			countryCode: "US",
			placeID: "wof:101715745",
			score: 5.9,
		},
	],
	rooftop: null,
	coordinate_source: null,
	capital_promotion: null,
	dropped_components: null,
	unfollowed_components: null,
	derivation: null,
	entity: null,
	variant_alias_exemption: "not_applied",
	admin_coherence: null,
	authoritative: null,
	intent_markers: [],
} as GeocodeResult

const TRACE = {
	kind: {
		kind: "structured_address",
		confidence: 0.9,
		alternatives: [{ kind: "vague", confidence: 0.3 }],
		intentMarkers: null,
	},
} satisfies Pick<GeocodeTrace, "kind">

function labels(lines: ReturnType<typeof outputLines>): string[] {
	return lines.filter((line) => line.kind === "heading").map((line) => line.label)
}

describe("outputLines", () => {
	it("runs the demo's sections in the demo's order", () => {
		const lines = outputLines({ result: RESULT, tree: TREE, trace: TRACE, timing: { parse: 3.2, total: 9.5 } })

		expect(labels(lines)).toEqual(["components", "kind", "timing", "resolved", "hierarchy", "candidates"])
	})

	it("adds a rewrites section only when a pass after the decode changed the tree", () => {
		const unchanged = outputLines({ result: RESULT, tree: TREE, trace: { ...TRACE, stages: [] } })

		expect(unchanged).toEqual(outputLines({ result: RESULT, tree: TREE, trace: TRACE }))

		const rewritten = outputLines({
			result: RESULT,
			tree: TREE,
			trace: {
				...TRACE,
				stages: [
					{
						kind: "tree-rewrite",
						stage: "bare-postcode",
						removed: ['street [0, 8): "SW1A 1AA"'],
						added: ['postcode [0, 8): "SW1A 1AA" {"bare_postcode_retag":true}'],
					},
				],
			},
		})

		expect(labels(rewritten)).toEqual(["components", "kind", "resolved", "hierarchy", "candidates", "rewrites"])

		// Every line above the section is the line an input with zero rewrites has.
		expect(rewritten.slice(0, unchanged.length)).toEqual(unchanged)

		expect(rewritten.find((line) => line.label === "  bare-postcode")?.value).toBe(
			'street [0, 8): "SW1A 1AA" → postcode [0, 8): "SW1A 1AA" {"bare_postcode_retag":true}'
		)
	})

	it("indents nested components and carries each node's own confidence", () => {
		const lines = outputLines({ result: RESULT, tree: TREE })
		const components = lines.slice(1, 3)

		expect(components[0]).toMatchObject({ label: "locality", value: "Portland", confidence: 0.97, tag: "locality" })
		expect(components[1]).toMatchObject({ label: "  street", value: "SE Clinton St", confidence: 0.98 })
	})

	it("omits the sections whose source produced nothing", () => {
		// Omitted rather than rendered empty, because an empty `kind` section would read
		// as the classifier having no opinion rather than because no query ran.
		const lines = outputLines({ result: { ...RESULT, hierarchy: [], candidates: [] }, tree: TREE })

		expect(labels(lines)).toEqual(["components", "resolved"])
	})

	it("badges the tier and the kind, and colors an admin fallback differently", () => {
		const resolved = outputLines({ result: RESULT, tree: TREE, trace: TRACE }).find((line) => line.label === "  tier")

		expect(resolved).toMatchObject({ badge: "address_point", badgeColor: "green" })

		const admin = outputLines({ result: { ...RESULT, resolution_tier: "admin" }, tree: TREE }).find(
			(line) => line.label === "  tier"
		)

		expect(admin).toMatchObject({ badge: "admin", badgeColor: "yellow" })

		const kind = outputLines({ result: RESULT, tree: TREE, trace: TRACE }).find((line) => line.label === "  verdict")

		expect(kind).toMatchObject({ badge: "structured_address", confidence: 0.9 })
	})

	it("reads the resolved place off the DEEPEST hierarchy entry, not the candidate head", () => {
		// On a rooftop tier the candidate head is the resolver's primary node.
		// That node can be the region.
		// The resolved place sits deeper in the hierarchy.
		const result = {
			...RESULT,
			candidates: [
				{
					name: "Oregon",
					tag: "region",
					lat: 43.9,
					lon: -120.6,
					countryCode: "US",
					placeID: "wof:85688513",
					score: null,
				},
			],
		} as GeocodeResult

		const place = outputLines({ result, tree: TREE }).find((line) => line.label === "  place")

		expect(place).toMatchObject({ value: "Portland", detail: "wof:101715829 US" })
	})

	it("rounds coordinates to a readable precision", () => {
		const coordinate = outputLines({ result: RESULT, tree: TREE }).find((line) => line.label === "  coordinate")

		expect(coordinate?.value).toBe("45.503808, -122.6322")
	})

	it("lists the runner-up candidates only", () => {
		const lines = outputLines({ result: RESULT, tree: TREE })
		const candidates = lines.slice(lines.findIndex((line) => line.label === "candidates") + 1)

		expect(candidates).toHaveLength(1)
		expect(candidates[0]).toMatchObject({ value: "Portland", detail: "US 43.66, -70.25" })
	})

	it("puts a failed re-run's message first, as an error line", () => {
		const lines = outputLines({ result: RESULT, tree: TREE, errorNote: "resolver exploded" })

		expect(lines[0]).toEqual({ kind: "error", label: "resolver exploded" })
	})
})
