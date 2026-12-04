// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, describe, expect, test, vi } from "vitest"

import type { OverlaySpec } from "#map/types"

vi.mock("react-map-gl/maplibre", () => ({
	Source: ({ id }: { id: string }) => createElement("div", { "data-source": id }),
	Layer: ({ id, layout }: { id: string; layout?: { visibility?: string } }) =>
		createElement("div", { "data-layer": id, "data-visibility": layout?.visibility ?? "" }),
}))

vi.resetModules()
afterAll(() => vi.resetModules())

const { OverlayLayers } = await import("@mailwoman/react/map/overlays/OverlayLayers")

describe("OverlayLayers lazy mounting", () => {
	test("omits Source and Layer nodes for overlays with visible set to false", () => {
		const overlays: OverlaySpec[] = [
			{
				id: "coverage",
				source: { type: "vector", url: "https://tiles.example.test/coverage.json" },
				layers: [{ id: "coverage-opt-fog", type: "fill", source: "coverage", "source-layer": "coverage" }],
				visible: false,
			},
			{
				id: "jurisdictions",
				source: { type: "vector", url: "https://tiles.example.test/jurisdictions.json" },
				layers: [
					{
						id: "jurisdictions-draws",
						type: "fill",
						source: "jurisdictions",
						"source-layer": "jurisdictions",
						layout: { visibility: "visible" },
					},
					{
						id: "jurisdictions-sources",
						type: "fill",
						source: "jurisdictions",
						"source-layer": "jurisdictions",
						layout: { visibility: "none" },
					},
				],
				visible: true,
			},
		]

		const html = renderToStaticMarkup(createElement(OverlayLayers, { overlays }))

		expect(html).not.toContain('data-source="coverage"')
		expect(html).not.toContain('data-layer="coverage-opt-fog"')
		expect(html).toContain('data-source="jurisdictions"')
		expect(html).toContain('data-layer="jurisdictions-draws" data-visibility="visible"')
		expect(html).toContain('data-layer="jurisdictions-sources" data-visibility="none"')
	})
})
