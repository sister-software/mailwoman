// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The field is tri-state.
 *
 *   The absent states are the interface.
 *   A missing sidecar or a place-less entry must stay ungraded, because `false`
 *   is a measured contradiction and never a default.
 */

import { describe, expect, it } from "vitest"

import * as HIERARCHY_LINEAGE from "#geocode/result/hierarchy-lineage"
import {
	annotateHierarchyLineage,
	assembleHierarchy,
	type HierarchyLineageEntry,
	type HierarchySourceNode,
} from "#geocode/result/hierarchy-lineage"

function entry(placeID?: string): HierarchyLineageEntry {
	return { placeID: placeID ?? null, in_winner_lineage: null }
}

function sourceNode(
	node: Pick<HierarchySourceNode, "tag" | "value"> & Partial<HierarchySourceNode>
): HierarchySourceNode {
	return { lat: null, lon: null, placeID: null, metadata: null, ...node }
}

describe("annotateHierarchyLineage (#1731)", () => {
	it("marks the recorded Astoria chimera: the out-of-lineage region grades false, the winner true", () => {
		const locality = entry("wof:101715747")
		const region = entry("wof:85688543")

		annotateHierarchyLineage([locality, region], {
			placeID: "wof:101715747",
			metadata: { ancestors: [{ id: 102_087_589 }, { id: 85_688_513 }, { id: 85_633_793 }] },
		})

		expect(locality.in_winner_lineage).toBe(true)
		expect(region.in_winner_lineage).toBe(false)
	})

	it("vouches for an entry the winner's chain contains", () => {
		const locality = entry("wof:85803821")
		const region = entry("wof:85688543")

		annotateHierarchyLineage([locality, region], {
			placeID: "wof:85803821",
			metadata: { ancestors: [{ id: 85_688_543 }, { id: 85_633_793 }] },
		})

		expect(locality.in_winner_lineage).toBe(true)
		expect(region.in_winner_lineage).toBe(true)
	})

	it("without a sidecar, grades only the winner's own entry and leaves the rest ABSENT", () => {
		const locality = entry("wof:85803821")
		const region = entry("wof:85688543")

		annotateHierarchyLineage([locality, region], { placeID: "wof:85803821", metadata: {} })

		expect(locality.in_winner_lineage).toBe(true)
		expect(region.in_winner_lineage).toBeNull()
	})

	it("leaves everything ABSENT with no anchor or a place-less anchor", () => {
		const a = entry("wof:1")
		const b = entry("wof:2")

		annotateHierarchyLineage([a, b], null)
		annotateHierarchyLineage([a, b], { placeID: null, metadata: { ancestors: [{ id: 1 }] } })

		expect(a.in_winner_lineage).toBeNull()
		expect(b.in_winner_lineage).toBeNull()
	})

	it("anchors at the DEEPEST resolved admin node — a descendant is never flagged by its ancestor's chain", () => {
		const { lineageAnchorNode } = HIERARCHY_LINEAGE
		// Tree order resolves the region first (the 1600-Pennsylvania shape), so the locality must anchor.
		const region = sourceNode({ tag: "region", value: "DC", placeID: "wof:85688741" })
		const locality = sourceNode({ tag: "locality", value: "Washington", placeID: "wof:85931779" })

		expect(lineageAnchorNode([region, locality])?.placeID).toBe("wof:85931779")

		const entries = [
			{ placeID: "wof:85931779" } as HierarchyLineageEntry,
			{ placeID: "wof:85688741" } as HierarchyLineageEntry,
		]

		annotateHierarchyLineage(entries, {
			placeID: "wof:85931779",
			metadata: { ancestors: [{ id: 85_688_741 }, { id: 85_633_793 }] },
		})

		expect(entries[0]!.in_winner_lineage).toBe(true)
		expect(entries[1]!.in_winner_lineage).toBe(true)
	})

	it("anchors on a contained dependent_locality ahead of locality on street-backed results", () => {
		const { lineageAnchorNode } = HIERARCHY_LINEAGE
		const bengaluru = sourceNode({ tag: "locality", value: "Bengaluru", placeID: "wof:102030819" })

		const byatarayanapura = sourceNode({
			tag: "dependent_locality",
			value: "Byatarayanapura",
			placeID: "wof:85927611",
			metadata: {
				contained_by_parent: true,
				ancestors: [{ id: 102_030_819 }, { id: 85_672_165 }, { id: 85_632_469 }],
			},
		})

		const indraNagar = sourceNode({ tag: "dependent_locality", value: "Indra Nagar", placeID: "wof:1813780451" })

		const anchor = lineageAnchorNode([bengaluru, byatarayanapura, indraNagar])

		expect(anchor?.placeID).toBe("wof:85927611")

		const hierarchy = assembleHierarchy([bengaluru, byatarayanapura, indraNagar], null, anchor)

		expect(hierarchy.map((h) => [h.value, h.in_winner_lineage])).toEqual([
			["Bengaluru", true],
			["Byatarayanapura", true],
			["Indra Nagar", false],
		])
	})

	it("vouches for both primary and secondary counties of a multi-county locality (#2128)", () => {
		const whiteHouse = entry("wof:101722987")
		const sumner = entry("wof:102086357")
		const tennessee = entry("wof:85688701")

		annotateHierarchyLineage([whiteHouse, sumner, tennessee], {
			placeID: "wof:101722987",
			metadata: {
				ancestors: [
					{ id: 102_086_381, placetype: "county", name: "Robertson", isPrimary: true },
					{ id: 102_086_357, placetype: "county", name: "Sumner", isPrimary: false },
					{ id: 85_688_701, placetype: "region", name: "Tennessee" },
					{ id: 85_633_793, placetype: "country", name: "United States" },
				],
			},
		})

		expect(whiteHouse.in_winner_lineage).toBe(true)
		expect(sumner.in_winner_lineage).toBe(true)
		expect(tennessee.in_winner_lineage).toBe(true)
	})

	it("never grades a place-less entry (the street-register locality unshift)", () => {
		const registerLocality = entry()
		const region = entry("wof:85688543")

		annotateHierarchyLineage([registerLocality, region], {
			placeID: "wof:85803821",
			metadata: { ancestors: [{ id: 85_688_543 }] },
		})

		expect(registerLocality.in_winner_lineage).toBeNull()
		expect(region.in_winner_lineage).toBe(true)
	})
})

describe("assembleHierarchy — the JP tiers", () => {
	it("lists a resolved prefecture, municipality and district most specific first, municipality above district", () => {
		const nodes: HierarchySourceNode[] = [
			{
				tag: "prefecture",
				value: "宮崎県",
				lat: 31.9,
				lon: 131.4,
				placeID: "wof:85672707",
				metadata: { resolver_name: "Miyazaki" },
			},
			sourceNode({ tag: "district", value: "下長飯町", lat: 31.7, lon: 131.1, placeID: "wof:1" }),
			{
				tag: "municipality",
				value: "都城市",
				lat: 31.73,
				lon: 131.08,
				placeID: "wof:102031529",
				metadata: { resolver_name: "Miyakonojō" },
			},
			sourceNode({ tag: "house_number", value: "1867-2" }),
		]

		const hierarchy = assembleHierarchy(nodes, null, null)

		expect(hierarchy.map((h) => [h.tag, h.name])).toEqual([
			["municipality", "Miyakonojō"],
			["district", "下長飯町"],
			["prefecture", "Miyazaki"],
		])
	})
})
