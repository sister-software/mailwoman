// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { describe, expect, it } from "vitest"

import { ROUTE_FEATURE_DIM, routeChannel } from "#channels/route-features"
import { inferRequiredChannelsFromInputs, packSoftChannelFeeds } from "#onnx/feeds"

interface ParityCase {
	text: string
	spans: Array<[number, number]>
	features: number[][]
	confidence: number[]
}

const { cases } = await readLocalJSONFile<{ cases: ParityCase[] }>(
	repoRootPath("test", "fixtures", "route-parity.json")
)

describe("routeChannel", () => {
	it.each(cases.map((parity) => [parity.text, parity] as const))(
		"reproduces the parity fixture for %s",
		(_, parity) => {
			const channel = routeChannel(parity.text, parity.spans)

			expect(channel.confidence).toEqual(parity.confidence)
			expect(channel.features).toEqual(parity.features)
		}
	)

	it("gives every overlapping piece of a multi-piece route span the same features", () => {
		const text = "26042 Highway 54 East"

		const channel = routeChannel(text, [
			[0, 5],
			[6, 10],
			[10, 13],
			[14, 16],
			[17, 21],
		])

		expect(channel.confidence).toEqual([0, 1, 1, 1, 0])

		expect(channel.features).toEqual([
			[0, 0],
			[1, 0],
			[1, 0],
			[1, 0],
			[0, 0],
		])
	})
})

describe("packSoftChannelFeeds with the route channel", () => {
	const channel = routeChannel("SP49a 2232, ROMA", [
		[0, 5],
		[6, 10],
		[12, 16],
	])

	it("feeds the route channel to a graph that declares route_features", () => {
		const fed = packSoftChannelFeeds(["route_features", "route_confidence"], 4, 3, null, null, null, {
			route: channel,
		})

		expect(fed.map(([name]) => name)).toEqual(["route_features", "route_confidence"])
		expect(fed[0]![1].dims).toEqual([1, 4, ROUTE_FEATURE_DIM])
	})

	it("feeds nothing to a graph without route_features", () => {
		expect(
			packSoftChannelFeeds(["anchor_features"], 4, 3, null, null, null, { route: channel }).map(([n]) => n)
		).toEqual(["anchor_features", "anchor_confidence"])
	})

	it("infers requires.route when route_features is in the graph inputs and omits it otherwise", () => {
		expect(inferRequiredChannelsFromInputs(["byte_ids", "route_features", "route_confidence"])).toEqual({
			route: { required: true },
		})

		expect(inferRequiredChannelsFromInputs(["byte_ids", "code_unit_features"])).toEqual({
			code_unit: { required: true },
		})
	})
})
