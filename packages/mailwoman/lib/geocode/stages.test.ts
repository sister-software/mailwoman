// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressTree } from "@mailwoman/core/decoder"
import { runStage } from "@mailwoman/core/pipeline"
import type { AddressPointLookup, ResolveOpts, Resolver } from "@mailwoman/core/resolver"
import { describe, expect, it } from "vitest"

import { rooftopResolveStage } from "#geocode/stages"

function sampleStreetTree(): AddressTree {
	return {
		raw: "Schmitzweg 109, 13437 Berlin",
		roots: [
			{ tag: "street", value: "Schmitzweg", start: 0, end: 10, confidence: 1, children: [] },
			{ tag: "house_number", value: "109", start: 11, end: 14, confidence: 1, children: [] },
			{ tag: "postcode", value: "13437", start: 16, end: 21, confidence: 1, children: [] },
			{ tag: "locality", value: "Berlin", start: 22, end: 28, confidence: 1, children: [] },
		],
	}
}

describe("rooftopResolveStage whole-country regionDatabases fallback", () => {
	it("consults regionDatabases by ISO 3166-1 country code when regionSubdivision is null", async () => {
		const seenLookups: Array<AddressPointLookup | undefined> = []

		const countryLookup: AddressPointLookup = {
			find: () => ({
				lat: 52.5852,
				lon: 13.33845,
				source: "openstreetmap:de",
				release: "2026-10-26",
				localityNorm: null,
				postcode: "13437",
			}),
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree, opts) => {
				seenLookups.push(opts?.addressPoints)

				return {
					...tree,
					roots: tree.roots.map((node) =>
						node.tag === "locality" ? { ...node, lat: 52.52, lon: 13.4, metadata: { resolver_country: "DE" } } : node
					),
				}
			},
		}

		const opts: ResolveOpts = {}

		const stage = rooftopResolveStage({
			resolver,
			opts,
			preResolveCountry: null,
			regionSubdivision: null,
			regionAddressPoints: null,
			regionDatabases: (key) => (key === "DE" ? { addressPoints: countryLookup } : {}),
			streetHints: [],
		})

		await runStage(stage, sampleStreetTree(), {
			timing: {},
			faults: [],
			trace: null,
			detail: false,
			signal: new AbortController().signal,
		})

		// Pass 1 had no pre-resolve country.
		// Pass 2 resolved DE and picked the whole-country layer.
		expect(seenLookups).toEqual([undefined, countryLookup])
	})
})
