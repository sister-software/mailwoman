// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type OSMHighwayWay, OSMHeightTagStatus } from "@mailwoman/osm/sdk/extract/highway"
import { expect, test } from "vitest"

import {
	analyzeCorridorWays,
	estimateValhallaTileBytes,
	I5_PNW_FREIGHT_CORRIDOR,
	valhallaTileID,
	valhallaTileLevel,
	WORKER_FEASIBILITY_THRESHOLDS,
} from "#tools/dev-tools/logistics/edge-spike/corridor"

function makeWay(
	overrides: Partial<OSMHighwayWay> & Pick<OSMHighwayWay, "osmID" | "highway" | "coordinates">
): OSMHighwayWay {
	return {
		name: null,
		ref: null,
		bridge: null,
		tunnel: null,
		layer: null,
		oneway: null,
		maxheightRaw: null,
		maxheightMeters: null,
		maxheightStatus: OSMHeightTagStatus.Absent,
		maxheightPhysicalRaw: null,
		maxheightPhysicalMeters: null,
		maxweightRaw: null,
		maxweightHGVRaw: null,
		hasWeightRestriction: false,
		hgv: null,
		hazmat: null,
		...overrides,
	}
}

test("valhallaTileLevel maps OSM road classes to Levels 0, 1, 2 and excludes footways", () => {
	expect(valhallaTileLevel("motorway")).toBe(0)
	expect(valhallaTileLevel("primary")).toBe(0)
	expect(valhallaTileLevel("secondary")).toBe(1)
	expect(valhallaTileLevel("tertiary")).toBe(1)
	expect(valhallaTileLevel("residential")).toBe(2)
	expect(valhallaTileLevel("service")).toBe(2)
	expect(valhallaTileLevel("footway")).toBeNull()
})

test("valhallaTileID computes deterministic equirectangular grid coordinates", () => {
	// Seattle (47.58N) and Olympia (47.04N) share Level 0 row 34 (46N..50N).
	expect(valhallaTileID(0, 47.58, -122.35)).toBe(valhallaTileID(0, 47.04, -122.9))
	// Portland (45.51N) sits in adjacent Level 0 row 33 (42N..46N), 90 columns below.
	expect(valhallaTileID(0, 47.58, -122.35) - valhallaTileID(0, 45.51, -122.67)).toBe(90)
	expect(valhallaTileID(1, 47.58, -122.35)).not.toBe(valhallaTileID(1, 45.51, -122.67))
	expect(valhallaTileID(2, 47.58, -122.35)).not.toBe(valhallaTileID(2, 47.2, -122.35))
})

test("analyzeCorridorWays partitions I-5 ways into hierarchy levels and reports R2 subrequest counts", async () => {
	const ways: OSMHighwayWay[] = [
		makeWay({
			osmID: "1",
			highway: "motorway",
			ref: "I 5",
			oneway: "yes",
			coordinates: [
				[-122.33, 47.58],
				[-122.33, 47.59],
			],
		}),
		makeWay({
			osmID: "2",
			highway: "secondary",
			name: "Spokane St",
			maxheightMeters: 4.1,
			maxheightStatus: OSMHeightTagStatus.Numeric,
			coordinates: [
				[-122.35, 47.57],
				[-122.34, 47.57],
			],
		}),
		makeWay({
			osmID: "3",
			highway: "residential",
			name: "Harbor Ave SW",
			coordinates: [
				[-122.36, 47.58],
				[-122.36, 47.585],
			],
		}),
		makeWay({
			osmID: "4",
			highway: "footway",
			coordinates: [
				[-122.36, 47.58],
				[-122.36, 47.581],
			],
		}),
	]

	const report = await analyzeCorridorWays(ways, I5_PNW_FREIGHT_CORRIDOR, ["synthetic.osm.pbf"])

	expect(report.totalWaysScanned).toBe(4)
	expect(report.drivableWays).toBe(3)
	expect(report.skippedNonDrivableWays).toBe(1)
	expect(report.corridorTileCount).toBe(3)
	expect(report.corridorR2Subrequests).toBe(4)

	const minTileBytes = estimateValhallaTileBytes({
		nodeCount: 2,
		directedEdgeCount: 1,
		accessRestrictionCount: 0,
		edgeInfoBytes: 24,
	})

	expect(report.corridorRawBytes).toBeGreaterThan(minTileBytes)
	expect(WORKER_FEASIBILITY_THRESHOLDS.maxUncompressedWasmMiB).toBe(32)
	expect(WORKER_FEASIBILITY_THRESHOLDS.maxPeakWorkerRamMiB).toBe(96)
})
