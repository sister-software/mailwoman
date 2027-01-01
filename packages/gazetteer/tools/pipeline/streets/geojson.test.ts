// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, it } from "vitest"

import { streamGeoJSONFeatures, summarizeGeoJSONGeometry } from "#tools/pipeline/streets/geojson"

describe("streamGeoJSONFeatures", () => {
	it("streams LineString and MultiLineString features from a GeoJSON FeatureCollection", async () => {
		await using directory = await temporaryDirectory("geojson-streets-")
		const filePath = directory.path("roads.geojson")

		await writeLocalJSONFile(
			{
				type: "FeatureCollection",
				features: [
					{
						type: "Feature",
						properties: { RD_NAME: "Orchard Road" },
						geometry: {
							type: "LineString",
							coordinates: [
								[103.8318, 1.3048],
								[103.835, 1.303],
								[103.838, 1.301],
							],
						},
					},
					{
						type: "Feature",
						properties: { RD_NAME: "Scotts Road" },
						geometry: {
							type: "MultiLineString",
							coordinates: [
								[
									[103.8318, 1.3048],
									[103.8325, 1.3065],
								],
								[
									[103.8325, 1.3065],
									[103.8332, 1.308],
								],
							],
						},
					},
					{
						type: "Feature",
						properties: { RD_NAME: "Point Marker" },
						geometry: { type: "Point", coordinates: [103.83, 1.3] },
					},
				],
			},
			filePath
		)

		const features = await Array.fromAsync(streamGeoJSONFeatures(filePath))

		expect(features).toHaveLength(3)
		expect(features[0]?.properties["RD_NAME"]).toBe("Orchard Road")
		expect(features[0]?.geometry?.start).toEqual({ lat: 1.3048, lon: 103.8318 })
		expect(features[0]?.geometry?.middle).toEqual({ lat: 1.303, lon: 103.835 })
		expect(features[0]?.geometry?.end).toEqual({ lat: 1.301, lon: 103.838 })
		expect(features[0]?.geometry?.meters).toBeGreaterThan(700)
		expect(features[1]?.properties["RD_NAME"]).toBe("Scotts Road")
		expect(features[1]?.geometry?.start).toEqual({ lat: 1.3048, lon: 103.8318 })
		expect(features[1]?.geometry?.end).toEqual({ lat: 1.308, lon: 103.8332 })
		expect(features[2]?.geometry).toBeNull()
	})

	it("streams RFC 8142 and newline-delimited NDJSON features", async () => {
		await using directory = await temporaryDirectory("ndjson-streets-")
		const filePath = directory.path("nwb.geojsonseq")

		const lines = [
			`\u001E${stringifyJSON({
				type: "Feature",
				properties: { STT_NAAM: "Damrak", JTE_ID_BEG: "10", JTE_ID_END: "20" },
				geometry: {
					type: "LineString",
					coordinates: [
						[4.895, 52.374],
						[4.897, 52.376],
					],
				},
			})}`,
			"",
			stringifyJSON({
				type: "Feature",
				properties: { STT_NAAM: "Rokin", JTE_ID_BEG: "20", JTE_ID_END: "30" },
				geometry: {
					type: "LineString",
					coordinates: [
						[4.897, 52.376],
						[4.893, 52.37],
					],
				},
			}),
		]

		await writeLocalTextFile(`${lines.join("\n")}\n`, filePath)

		const features = await Array.fromAsync(streamGeoJSONFeatures(filePath))

		expect(features.map((feature) => feature.properties["STT_NAAM"])).toEqual(["Damrak", "Rokin"])
		expect(features[0]?.geometry?.meters).toBeGreaterThan(200)
	})

	it("rejects out-of-range WGS84 coordinates", () => {
		expect(
			summarizeGeoJSONGeometry({
				type: "LineString",
				coordinates: [
					[200, 10],
					[201, 11],
				],
			})
		).toBeNull()
	})
})
