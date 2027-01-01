// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	BridgeProvenanceGrade,
	COMPACT_BRIDGE_ZOOM,
	decodeCompactBridgeTile,
	encodeCompactBridgeTile,
} from "#scene/bridges/format"

describe("MWBR1 compact bridge tile format", () => {
	it("round-trips unclipped bridge approach spans with decimeter elevation and 52-bit OSM way IDs", () => {
		const tile = {
			z: COMPACT_BRIDGE_ZOOM,
			x: 4824,
			y: 6161,
			spans: [
				{
					osmWayID: 5_046_177_152,
					layer: 2,
					halfWidthM: 6.5,
					provenanceGrade: BridgeProvenanceGrade.Lidar3DEP,
					points: [
						{ lon: -74.0032, lat: 40.7112, elevationM: 1.5 },
						{ lon: -74.0019, lat: 40.7102, elevationM: 13.8 },
						{ lon: -74.000657, lat: 40.709127, elevationM: 25.5 },
					],
				},
			],
		}

		const encoded = encodeCompactBridgeTile(tile)
		const decoded = decodeCompactBridgeTile(encoded, tile.z, tile.x, tile.y)

		expect(decoded.spans).toHaveLength(1)

		const [span] = decoded.spans
		expect(span?.osmWayID).toBe(5_046_177_152)
		expect(span?.layer).toBe(2)
		expect(span?.halfWidthM).toBeCloseTo(6.5, 1)
		expect(span?.provenanceGrade).toBe(BridgeProvenanceGrade.Lidar3DEP)
		expect(span?.points).toHaveLength(3)
		expect(span?.points[0]?.elevationM).toBeCloseTo(1.5, 1)
		expect(span?.points[1]?.elevationM).toBeCloseTo(13.8, 1)
		expect(span?.points[2]?.elevationM).toBeCloseTo(25.5, 1)
		expect(span?.points[2]?.lon).toBeCloseTo(-74.000657, 4)
		expect(span?.points[2]?.lat).toBeCloseTo(40.709127, 4)
	})

	it("rejects invalid magic bytes and unsupported versions", () => {
		const badMagic = new Uint8Array([0x4d, 0x57, 0x42, 0x32, 1, 0, 0, 0])
		const badVersion = new Uint8Array([0x4d, 0x57, 0x42, 0x52, 9, 0, 0, 0])

		expect(() => decodeCompactBridgeTile(badMagic, 14, 4824, 6161)).toThrow(/invalid magic/)
		expect(() => decodeCompactBridgeTile(badVersion, 14, 4824, 6161)).toThrow(/unsupported version/)
	})
})
