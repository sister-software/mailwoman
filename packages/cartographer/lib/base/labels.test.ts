// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import { createOverlayLabelLayers, createPavementLabelLayers } from "#base/labels"
import { createPOILabelLayers } from "#base/poi-labels"

describe("localized cartographer label layers", () => {
	test("parameterizes language across pavement, overlay, and POI label layers", () => {
		const dePavement = stringifyJSON(createPavementLabelLayers("de"))
		const deOverlay = stringifyJSON(createOverlayLabelLayers("de"))
		const jaPOI = stringifyJSON(createPOILabelLayers("ja"))

		expect(dePavement).toContain("name:de")
		expect(deOverlay).toContain("name:de")
		expect(deOverlay).toContain("ref:de")
		expect(jaPOI).toContain("name:ja")
	})
})
