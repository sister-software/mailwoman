// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	buildOverheadPowerNetwork,
	buildPowerLineSegmentIndex,
	createOverheadPowerLineLayer,
	inferPoleHeadingFromPowerLines,
} from "#scene/power-lines"

describe("overhead power-line network", () => {
	test("stitches overlapping tile-clipped stubs into one continuous pole-to-pole catenary span", () => {
		const poleWest: readonly [number, number] = [-81.2775, 24.65995]
		const poleEast: readonly [number, number] = [-81.276464, 24.660074]

		// Adjacent z15 tiles clip the same transmission span inside their overlapping buffers.
		const network = buildOverheadPowerNetwork(
			[
				{
					geometry: {
						type: "LineString",
						coordinates: [poleWest, [-81.276686, 24.660048]],
					},
					properties: { kind: "power", kind_detail: "line" },
				},
				{
					geometry: {
						type: "LineString",
						coordinates: [[-81.277027, 24.660007], poleEast],
					},
					properties: { kind: "power", kind_detail: "line" },
				},
			],
			[poleWest, poleEast]
		)

		// One merged 3-conductor transmission span instead of six overlapping stub wires.
		expect(network.spans).toHaveLength(3)

		for (const span of network.spans) {
			const startZ = span.path[0]![2]
			const midZ = span.path[Math.floor(span.path.length / 2)]![2]
			const endZ = span.path.at(-1)![2]

			expect(startZ).toBeCloseTo(10.85, 3)
			expect(endZ).toBeCloseTo(10.85, 3)
			expect(midZ).toBeLessThan(startZ - 0.3)
		}
	})

	test("joins multi-conductor transmission spans at shared mitered crossarm points on 90-degree corners", () => {
		const poleSouth: readonly [number, number] = [-81.2685, 24.662]
		const poleCorner: readonly [number, number] = [-81.2685, 24.6625]
		const poleEast: readonly [number, number] = [-81.268, 24.6625]

		const network = buildOverheadPowerNetwork(
			[
				{
					geometry: {
						type: "LineString",
						coordinates: [poleSouth, poleCorner, poleEast],
					},
					properties: { kind: "power", kind_detail: "line" },
				},
			],
			[poleSouth, poleCorner, poleEast]
		)

		expect(network.spans).toHaveLength(6)

		const firstSpanEnds = network.spans
			.slice(0, 3)
			.map((span) => `${span.path.at(-1)![0].toFixed(6)},${span.path.at(-1)![1].toFixed(6)}`)
			.toSorted()

		const secondSpanStarts = network.spans
			.slice(3, 6)
			.map((span) => `${span.path[0]![0].toFixed(6)},${span.path[0]![1].toFixed(6)}`)
			.toSorted()

		expect(firstSpanEnds).toEqual(secondSpanStarts)
	})

	test("aligns fallback pole headings and scales wire heights smoothly from ground", () => {
		const index = buildPowerLineSegmentIndex([
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[-81.276464, 24.660074],
						[-81.275396, 24.660074],
					],
				},
				properties: { kind: "power", kind_detail: "line" },
			},
		])

		const heading = inferPoleHeadingFromPowerLines(-81.276, 24.660074, index)
		expect(heading).not.toBeNull()
		expect(Math.abs(heading! - 90)).toBeLessThan(2)
		expect(inferPoleHeadingFromPowerLines(-81.276, 24.665, index)).toBeNull()

		const span = {
			key: "test-span",
			position: [-81.2755, 24.66] as [number, number],
			path: [
				[-81.276, 24.66, 10.85],
				[-81.275, 24.66, 9.5],
			] as ReadonlyArray<readonly [number, number, number]>,
			isTransmission: true,
		}

		const [layer] = createOverheadPowerLineLayer([span], 0.5, undefined)
		const getPath = layer!.props.getPath as (d: typeof span) => Array<[number, number, number]>
		const scaled = getPath(span)

		expect(scaled[0]![2]).toBeCloseTo(10.85 * 0.5, 4)
		expect(scaled[1]![2]).toBeCloseTo(4.75, 4)
	})
})
