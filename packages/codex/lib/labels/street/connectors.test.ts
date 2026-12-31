// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { leadingStreetConnectorLength, stripLeadingStreetConnector } from "#labels/street/connectors"

describe("stripLeadingStreetConnector", () => {
	it("strips Romance multi-word and single-word post-type connectors", () => {
		expect(stripLeadingStreetConnector(["de", "los", "cabestreros"])).toEqual(["cabestreros"])
		expect(stripLeadingStreetConnector(["de", "la", "paix"])).toEqual(["paix"])
		expect(stripLeadingStreetConnector(["de", "las", "flores"])).toEqual(["flores"])
		expect(stripLeadingStreetConnector(["de", "les", "corts"])).toEqual(["corts"])
		expect(stripLeadingStreetConnector(["del", "amparo"])).toEqual(["amparo"])
		expect(stripLeadingStreetConnector(["dels", "angels"])).toEqual(["angels"])
		expect(stripLeadingStreetConnector(["de", "barcelona"])).toEqual(["barcelona"])
		expect(stripLeadingStreetConnector(["du", "faubourg"])).toEqual(["faubourg"])
		expect(stripLeadingStreetConnector(["des", "lyonnais"])).toEqual(["lyonnais"])
		expect(stripLeadingStreetConnector(["della", "pace"])).toEqual(["pace"])
		expect(stripLeadingStreetConnector(["degli", "uffizi"])).toEqual(["uffizi"])
		expect(stripLeadingStreetConnector(["das", "flores"])).toEqual(["flores"])
	})

	it("strips apostrophe-spaced elisions such as d' and de l'", () => {
		expect(stripLeadingStreetConnector(["d", "enric", "granados"])).toEqual(["enric", "granados"])
		expect(stripLeadingStreetConnector(["de", "l", "eglise"])).toEqual(["eglise"])
		expect(stripLeadingStreetConnector(["dell", "orso"])).toEqual(["orso"])
	})

	it("keeps tokens intact when stripping a connector would leave no proper-name token", () => {
		expect(leadingStreetConnectorLength(["de"])).toBe(0)
		expect(stripLeadingStreetConnector(["de"])).toEqual(["de"])
		expect(leadingStreetConnectorLength(["de", "los"])).toBe(0)
		expect(stripLeadingStreetConnector(["de", "los"])).toEqual(["de", "los"])
		expect(stripLeadingStreetConnector([])).toEqual([])
	})

	it("leaves non-connector tokens untouched", () => {
		expect(stripLeadingStreetConnector(["mayor"])).toEqual(["mayor"])
		expect(stripLeadingStreetConnector(["cabestreros"])).toEqual(["cabestreros"])
	})
})
