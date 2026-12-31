// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, test, vi } from "vitest"

import { loadUnderseaAsset, loadUnderseaIndex } from "#runtime/undersea"
import type { UnderseaAsset } from "#runtime/undersea/index"

const SAMPLE_ASSET: UnderseaAsset = {
	type: "FeatureCollection",
	attribution: "GEBCO",
	sourceVintage: "2026-11-02",
	features: [
		{
			type: "Feature",
			id: 1,
			geometry: { type: "Point", coordinates: [142.2, 11.3] },
			properties: {
				featureID: 1,
				name: "Mariana",
				displayName: "Mariana Trench",
				genericTerm: "Trench",
				kind: "point",
				depthM: -10_984,
				depthKind: "deepest",
				labelPoint: [142.2, 11.3],
				bbox: [141, 10, 146, 20],
			},
		},
	],
}

describe("undersea single-fetch loader", () => {
	test("fetches and parses undersea-features.geojson once across asset and index consumers", async () => {
		const url = new URL("https://public.example.test/undersea/v2/undersea-features.geojson")
		const fetchStub = vi.fn<typeof fetch>(async () => new Response(stringifyJSON(SAMPLE_ASSET), { status: 200 }))

		const [asset, index] = await Promise.all([loadUnderseaAsset(url, fetchStub), loadUnderseaIndex(url, fetchStub)])

		expect(fetchStub).toHaveBeenCalledTimes(1)
		expect(asset.features).toHaveLength(1)
		expect(index.match("Mariana Trench")[0]?.displayName).toBe("Mariana Trench")
	})
})
