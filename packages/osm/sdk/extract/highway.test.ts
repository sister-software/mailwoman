// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "vitest"

import {
	buildHighwayLinesSQL,
	hasOSMWeightRestriction,
	OSMHeightTagStatus,
	parseOSMHeight,
	parseOSMHeightMeters,
	toOSMHighwayWay,
} from "#sdk/extract/highway"

test("buildHighwayLinesSQL reads promoted lines columns bare and freight tags via other_tags hstore", () => {
	const sql = buildHighwayLinesSQL()

	expect(sql).toContain("SELECT osm_id, name, highway,")
	expect(sql).toContain("hstore_get_value(other_tags,'maxheight') AS maxheight")
	expect(sql).toContain("hstore_get_value(other_tags,'maxheight:physical') AS maxheight_physical")
	expect(sql).toContain("hstore_get_value(other_tags,'maxweight:hgv') AS maxweight_hgv")
	expect(sql).toContain("hstore_get_value(other_tags,'bridge') AS bridge")
	expect(sql).toContain("FROM lines WHERE highway IS NOT NULL")
	expect(sql).not.toContain("hstore_get_value(other_tags,'highway')")
	expect(sql).not.toContain("hstore_get_value(other_tags,'name')")
})

test("parseOSMHeight normalizes US imperial, metric, centimeter, and sentinel values", () => {
	expect(parseOSMHeight(`13'6"`)).toEqual({ status: OSMHeightTagStatus.Numeric, meters: 4.115 })
	expect(parseOSMHeight(`13' 6"`)).toEqual({ status: OSMHeightTagStatus.Numeric, meters: 4.115 })
	expect(parseOSMHeight(`14 ft`)).toEqual({ status: OSMHeightTagStatus.Numeric, meters: 4.267 })
	expect(parseOSMHeight(`13’6”`)).toEqual({ status: OSMHeightTagStatus.Numeric, meters: 4.115 })
	expect(parseOSMHeight("4.1 m")).toEqual({ status: OSMHeightTagStatus.Numeric, meters: 4.1 })
	expect(parseOSMHeight("4,25")).toEqual({ status: OSMHeightTagStatus.Numeric, meters: 4.25 })
	expect(parseOSMHeight("420 cm")).toEqual({ status: OSMHeightTagStatus.Numeric, meters: 4.2 })
	expect(parseOSMHeight("default")).toEqual({ status: OSMHeightTagStatus.NoneOrDefault, meters: null })
	expect(parseOSMHeight("below_default")).toEqual({ status: OSMHeightTagStatus.NoneOrDefault, meters: null })
	expect(parseOSMHeight("none")).toEqual({ status: OSMHeightTagStatus.NoneOrDefault, meters: null })
	expect(parseOSMHeight("signed")).toEqual({ status: OSMHeightTagStatus.Unparseable, meters: null })
	expect(parseOSMHeight(null)).toEqual({ status: OSMHeightTagStatus.Absent, meters: null })
	expect(parseOSMHeightMeters(`13'6"`)).toBe(4.115)
})

test("hasOSMWeightRestriction recognizes numeric weight tags and ignores sentinels", () => {
	expect(hasOSMWeightRestriction("18 st", null)).toBe(true)
	expect(hasOSMWeightRestriction(null, "40")).toBe(true)
	expect(hasOSMWeightRestriction("none", null)).toBe(false)
	expect(hasOSMWeightRestriction(null, "default")).toBe(false)
	expect(hasOSMWeightRestriction(null, null)).toBe(false)
})

test("toOSMHighwayWay decodes promoted and hstore properties with coordinates", () => {
	const way = toOSMHighwayWay({
		properties: {
			osm_id: "123456",
			name: "NE Sandy Blvd",
			highway: "primary",
			ref: "US 30",
			bridge: "yes",
			layer: "1",
			maxheight: `13'6"`,
			maxheight_physical: "4.2 m",
			maxweight_hgv: "20 st",
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[-122.65, 45.52],
				[-122.64, 45.53],
			],
		},
	})

	expect(way).toEqual({
		osmID: "123456",
		highway: "primary",
		name: "NE Sandy Blvd",
		ref: "US 30",
		bridge: "yes",
		tunnel: null,
		layer: 1,
		oneway: null,
		maxheightRaw: `13'6"`,
		maxheightMeters: 4.115,
		maxheightStatus: OSMHeightTagStatus.Numeric,
		maxheightPhysicalRaw: "4.2 m",
		maxheightPhysicalMeters: 4.2,
		maxweightRaw: null,
		maxweightHGVRaw: "20 st",
		hasWeightRestriction: true,
		hgv: null,
		hazmat: null,
		coordinates: [
			[-122.65, 45.52],
			[-122.64, 45.53],
		],
	})
})

test("toOSMHighwayWay returns null for non-LineString or missing highway", () => {
	expect(
		toOSMHighwayWay({
			properties: { osm_id: "1" },
			geometry: {
				type: "LineString",
				coordinates: [
					[-122, 45],
					[-122.1, 45.1],
				],
			},
		})
	).toBeNull()

	expect(
		toOSMHighwayWay({
			properties: { osm_id: "1", highway: "primary" },
			geometry: { type: "Point", coordinates: [-122, 45] },
		})
	).toBeNull()
})
