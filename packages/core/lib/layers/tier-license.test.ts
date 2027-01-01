// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LayerTier } from "@mailwoman/license/publication"
import { describe, expect, it } from "vitest"

import { polygonLayerManifest } from "#layers"

describe("polygonLayerManifest tier and license check", () => {
	it("runs assertTierMatchesLicense inside polygonLayerManifest", () => {
		const stamp = {
			sourceVintage: "2026-01-01",
			buildCmd: "vitest",
			buildSHA: "fixture",
			createdAt: "2026-01-01T00:00:00.000Z",
			indexResolution: 9,
		}

		const product = {
			name: "fixture",
			schemaVersion: 1,
			attribution: "fixture",
			source: "fixture",
			cellColumn: "h3_cell",
		}

		expect(() => polygonLayerManifest(stamp, { ...product, license: "ODbL-1.0" })).toThrow(/fixture manifest/u)

		expect(() =>
			polygonLayerManifest(stamp, { ...product, license: "LicenseRef-KR-Juso-Coordinates-Domestic-Only" })
		).toThrow(/fixture manifest.*data-residency/u)

		expect(polygonLayerManifest(stamp, { ...product, license: "OGL-UK-3.0" }).tier).toBe(LayerTier.Shipped)
	})
})
