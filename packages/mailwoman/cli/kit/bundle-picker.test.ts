// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { formatBundleOptionLabel } from "#cli/kit/bundle-picker"
import { BUNDLES } from "#data/published/bundles"

describe("formatBundleOptionLabel", () => {
	it("includes bundle name, size, coverage, license tag, and installed marker", () => {
		const placesLabel = formatBundleOptionLabel(BUNDLES["places"]!, false)

		expect(placesLabel).toContain("places")
		expect(placesLabel).toContain("worldwide")
		expect(placesLabel).toContain("attribution + share-alike")
		expect(placesLabel).toMatch(/~\d+\.\d GB/u)
		expect(placesLabel).not.toContain("[installed]")

		const installedPlaces = formatBundleOptionLabel(BUNDLES["places"]!, true)

		expect(installedPlaces).toContain("[installed]")

		const usLabel = formatBundleOptionLabel(BUNDLES["us"]!, false)

		expect(usLabel).toContain("us")
		expect(usLabel).toContain("US")
	})
})
