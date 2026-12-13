// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"
import { describe, expect, test } from "vitest"

import { mercatorWorld } from "#scene/mercator-world"
import { BUILDING_VERTEX_BYTES } from "#scene/vector-buildings/packed-mesh"
import type { TileStageBucket } from "#scene/vector-buildings/stage"
import { extrudePackedTileRequest, packBucketForWorker } from "#scene/vector-buildings/worker/protocol"

const BASE_RGB = hexToLinearRGB(GuideMapPalette.building)

describe("worker-protocol", () => {
	test("packs and extrudes a tile bucket with identical 16-byte vertices, Uint16 indices, and z15 prisms", () => {
		const outer: ReadonlyArray<readonly [number, number]> = [
			[-74.01, 40.71],
			[-74.009, 40.71],
			[-74.009, 40.7105],
			[-74.01, 40.7105],
			[-74.01, 40.71],
		]

		const [mx, my] = mercatorWorld(-74.0095, 40.71025)
		const scale = 32_768
		const tx = Math.floor(mx * scale)
		const ty = Math.floor(my * scale)

		const bucket: TileStageBucket = {
			byFeature: new Map([["b1", 0]]),
			pending: [
				{
					rings: [outer],
					tx,
					ty,
					scale,
					minX: 100,
					minY: 100,
					maxX: 500,
					maxY: 400,
					overlapArea: 1,
					baseM: 0,
					topM: 32,
					candidate: {
						minX: 100,
						minY: 100,
						maxX: 500,
						maxY: 400,
						hasExplicitColor: false,
						commercialTint: 1,
						districtTint: null,
						wall: BASE_RGB,
						roof: BASE_RGB,
						featureKey: "b1",
						touchesTileEdge: false,
						isPart: false,
						buildingID: null,
					},
					prism: {
						minX: 0.2944,
						minY: 0.376,
						maxX: 0.2945,
						maxY: 0.3761,
						baseM: 0,
						topM: 32,
						ring: new Float64Array([0.2944, 0.376, 0.2945, 0.376, 0.2945, 0.3761, 0.2944, 0.3761]),
						isPart: false,
					},
				},
			],
		}

		const packed = packBucketForWorker(123, tx, ty, 15, 1, 0.11, bucket)
		expect(packed).not.toBeNull()

		const { response, transfer } = extrudePackedTileRequest(packed!.request)

		expect(response.buildingCount).toBe(1)
		expect(response.indexCount).toBe(30)
		expect(response.usesUint16Indices).toBe(true)
		expect(response.vertices.byteLength % BUILDING_VERTEX_BYTES).toBe(0)
		expect(response.prisms).toHaveLength(1)
		expect(response.prisms[0]!.groupID).toBeGreaterThan(0)
		expect(transfer.length).toBeGreaterThanOrEqual(2)
	})
})
