// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/core/fs/temporary"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { rectangleRing, reversedRing } from "@mailwoman/spatial/geometries/polygon"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import { discoverSecondaryCountyAncestors, MIN_SECONDARY_COUNTY_SHARE } from "#candidate/ancestors/county-overlaps"
import type { PlaceAttrs } from "#candidate/place-attrs"
import { normalizeLocalityForKey } from "#labels/street"
import { createPolygonsTable, type PolygonDatabase } from "#schema/polygon"

const COUNTRY_ID = 1
const REGION_ID = 10
const COUNTY_PT = 1
const LOCALITY_PT = 2

let scratch: TemporaryDirectory
let caseIndex = 0

beforeAll(async () => {
	scratch = await temporaryDirectory("mailwoman-county-overlaps-")
})

afterAll(async () => {
	await scratch[Symbol.asyncDispose]()
})

function makePlace(
	ptid: number,
	name: string,
	bbox: [minLon: number, minLat: number, maxLon: number, maxLat: number],
	rid = REGION_ID
): PlaceAttrs {
	const [mnLon, mnLat, mxLon, mxLat] = bbox

	return {
		cid: COUNTRY_ID,
		rid,
		ptid,
		name,
		lat: (mnLat + mxLat) / 2,
		lon: (mnLon + mxLon) / 2,
		mnLat,
		mnLon,
		mxLat,
		mxLon,
		pop: null,
		neg: 0,
		pkey: normalizeLocalityForKey(name),
		imp: null,
	}
}

function rectGeoJSON(minLon: number, minLat: number, maxLon: number, maxLat: number): string {
	return stringifyJSON({
		type: "Polygon",
		coordinates: [rectangleRing(minLon, minLat, maxLon, maxLat)],
	})
}

async function runOverlapCase(input: {
	localityID: number
	localityBBox: [number, number, number, number]
	localityGeoJSON: string
	counties: ReadonlyArray<{
		id: number
		name: string
		bbox: [number, number, number, number]
		geoJSON: string
		recorded?: boolean
	}>
	minShare?: number
}) {
	const dbPath = scratch.path(`polygons-${++caseIndex}.db`)
	using db = new DatabaseClient<PolygonDatabase>(dbPath)
	await createPolygonsTable(db)

	const insert = db.prepare("INSERT INTO polygons (id, geom) VALUES (?, ?)")
	insert.run(input.localityID, input.localityGeoJSON)

	const attrs = new Map<number, PlaceAttrs>([
		[input.localityID, makePlace(LOCALITY_PT, "Locality", input.localityBBox)],
	])

	const recorded = new Set<number>()

	for (const county of input.counties) {
		insert.run(county.id, county.geoJSON)
		attrs.set(county.id, makePlace(COUNTY_PT, county.name, county.bbox))

		if (county.recorded) {
			recorded.add(county.id)
		}
	}

	db.destroy()

	return discoverSecondaryCountyAncestors({
		boundariesPath: dbPath,
		attrs,
		existingCountiesByLocality: new Map([[input.localityID, recorded]]),
		countyPtID: COUNTY_PT,
		localityPtID: LOCALITY_PT,
		...(typeof input.minShare === "number" ? { minShare: input.minShare } : {}),
	})
}

describe("discoverSecondaryCountyAncestors", () => {
	test("reports secondary counties that straddle outside the primary county (White House, TN shape)", async () => {
		// White House spans x in [0, 10], y in [0, 10]: 58% in Robertson [0, 5.8], 42% in Sumner [5.8, 15].
		const result = await runOverlapCase({
			localityID: 101_722_987,
			localityBBox: [0, 0, 10, 10],
			localityGeoJSON: rectGeoJSON(0, 0, 10, 10),
			counties: [
				{
					id: 102_086_381,
					name: "Robertson",
					bbox: [-5, -2, 5.8, 12],
					geoJSON: rectGeoJSON(-5, -2, 5.8, 12),
					recorded: true,
				},
				{
					id: 102_086_357,
					name: "Sumner",
					bbox: [5.8, -2, 15, 12],
					geoJSON: rectGeoJSON(5.8, -2, 15, 12),
				},
			],
		})

		const overlaps = result.byLocality.get(101_722_987) ?? []
		expect(result.secondaryCountyPlaces).toBe(1)
		expect(result.secondaryCountyRows).toBe(1)
		expect(overlaps).toHaveLength(1)
		expect(overlaps[0]!.countyID).toBe(102_086_357)
		expect(overlaps[0]!.exclusiveShare).toBeCloseTo(0.42, 2)
	})

	test("excludes overlapping county-border slivers already covered by the primary county", async () => {
		// Locality lies inside county A [0, 10] while county B overlaps county A on [9, 10].
		// Raw overlap is 10%, and exclusive overlap outside county A is 0%.
		const result = await runOverlapCase({
			localityID: 500,
			localityBBox: [0, 0, 10, 10],
			localityGeoJSON: rectGeoJSON(0, 0, 10, 10),
			counties: [
				{
					id: 1,
					name: "Westmoreland",
					bbox: [-2, -2, 10, 12],
					geoJSON: rectGeoJSON(-2, -2, 10, 12),
					recorded: true,
				},
				{
					id: 2,
					name: "Armstrong",
					bbox: [9, -2, 20, 12],
					geoJSON: rectGeoJSON(9, -2, 20, 12),
				},
			],
		})

		expect(result.secondaryCountyPlaces).toBe(0)
		expect(result.byLocality.get(500)).toBeUndefined()
	})

	test("excludes boundary-only touches and sub-threshold slivers", async () => {
		const counties = [
			{
				id: 1,
				name: "Primary",
				bbox: [-2, -2, 9.95, 12] as [number, number, number, number],
				geoJSON: rectGeoJSON(-2, -2, 9.95, 12),
				recorded: true,
			},
			// Touches only at x = 10 -> 0% overlap.
			{
				id: 10,
				name: "Touching",
				bbox: [10, -2, 20, 12] as [number, number, number, number],
				geoJSON: rectGeoJSON(10, -2, 20, 12),
			},
			// Covers [9.95, 10] -> 0.5% exclusive share, below the default 1% floor.
			{
				id: 11,
				name: "Sliver",
				bbox: [9.95, -2, 20, 12] as [number, number, number, number],
				geoJSON: rectGeoJSON(9.95, -2, 20, 12),
			},
		]

		const atDefault = await runOverlapCase({
			localityID: 600,
			localityBBox: [0, 0, 10, 10],
			localityGeoJSON: rectGeoJSON(0, 0, 10, 10),
			counties,
		})

		expect(atDefault.secondaryCountyPlaces).toBe(0)

		// A lower minShare admits the 0.5% sliver explicitly.
		const admitted = await runOverlapCase({
			localityID: 600,
			localityBBox: [0, 0, 10, 10],
			localityGeoJSON: rectGeoJSON(0, 0, 10, 10),
			counties,
			minShare: 0.004,
		})

		const overlaps = admitted.byLocality.get(600) ?? []
		expect(overlaps).toHaveLength(1)
		expect(overlaps[0]!.countyID).toBe(11)
		expect(overlaps[0]!.exclusiveShare).toBeCloseTo(0.005, 3)
	})

	test("orders multiple secondary counties by descending exclusive share, then ascending id", async () => {
		// Kansas City shape: 49% in Jackson [0, 4.9], 29% in Clay [4.9, 7.8], 22% in Platte [7.8, 10].
		// Platte has a smaller numeric id than Clay to prove area-share ordering precedes id tie-break.
		const result = await runOverlapCase({
			localityID: 700,
			localityBBox: [0, 0, 10, 10],
			localityGeoJSON: rectGeoJSON(0, 0, 10, 10),
			counties: [
				{
					id: 50,
					name: "Jackson",
					bbox: [-2, -2, 4.9, 12],
					geoJSON: rectGeoJSON(-2, -2, 4.9, 12),
					recorded: true,
				},
				{
					id: 100,
					name: "Platte",
					bbox: [7.8, -2, 15, 12],
					geoJSON: rectGeoJSON(7.8, -2, 15, 12),
				},
				{
					id: 200,
					name: "Clay",
					bbox: [4.9, -2, 7.8, 12],
					geoJSON: rectGeoJSON(4.9, -2, 7.8, 12),
				},
			],
		})

		const overlaps = result.byLocality.get(700) ?? []
		expect(overlaps.map((o) => o.countyID)).toEqual([200, 100])
		expect(overlaps[0]!.exclusiveShare).toBeCloseTo(0.29, 2)
		expect(overlaps[1]!.exclusiveShare).toBeCloseTo(0.22, 2)
	})

	test("handles polygons with holes and MultiPolygon geometries", async () => {
		// Locality with a central hole [2, 8] x [2, 8] inside [0, 10] x [0, 10] (area = 64).
		const localityWithHole = stringifyJSON({
			type: "Polygon",
			coordinates: [rectangleRing(0, 0, 10, 10), reversedRing(2, 2, 8, 8)],
		})

		// MultiPolygon secondary county covering [5, 10] x [0, 5] and [5, 10] x [5, 10].
		const multiCounty = stringifyJSON({
			type: "MultiPolygon",
			coordinates: [[rectangleRing(5, 0, 10, 5)], [rectangleRing(5, 5, 10, 10)]],
		})

		const result = await runOverlapCase({
			localityID: 800,
			localityBBox: [0, 0, 10, 10],
			localityGeoJSON: localityWithHole,
			counties: [
				{
					id: 1,
					name: "Primary",
					bbox: [0, 0, 5, 10],
					geoJSON: rectGeoJSON(0, 0, 5, 10),
					recorded: true,
				},
				{
					id: 55,
					name: "Secondary",
					bbox: [5, 0, 10, 10],
					geoJSON: multiCounty,
				},
			],
		})

		const overlaps = result.byLocality.get(800) ?? []
		expect(overlaps).toHaveLength(1)
		expect(overlaps[0]!.countyID).toBe(55)
		expect(overlaps[0]!.exclusiveShare).toBeCloseTo(0.5, 2)
		expect(MIN_SECONDARY_COUNTY_SHARE).toBe(0.01)
	})
})
