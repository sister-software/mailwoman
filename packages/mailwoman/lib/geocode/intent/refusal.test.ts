// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { QueryIntentCode } from "@mailwoman/core/pipeline"
import { describe, expect, it } from "vitest"

import { nonAddressRefusalMarkers } from "#geocode/intent/refusal"

describe("nonAddressRefusalMarkers", () => {
	it.each([
		["---", "no_alphanumeric"],
		["???", "no_alphanumeric"],
		["!!!???", "no_alphanumeric"],
		["🏠", "no_alphanumeric"],
		["Suite 400", "unanchored_fragment"],
		["Unit 7", "unanchored_fragment"],
		["Room 204", "unanchored_fragment"],
		["PO Box", "unanchored_fragment"],
		["P.O. Box", "unanchored_fragment"],
		["PO Box 1234", "unanchored_fragment"],
		["Building C", "unanchored_fragment"],
		["Wing B", "unanchored_fragment"],
		["Box 99", "unanchored_fragment"],
		["Flat 4", "unanchored_fragment"],
		["Locker 88", "unanchored_fragment"],
		["Mezzanine East", "unanchored_fragment"],
		["Interno 9 Scala A", "unanchored_fragment"],
		["gate B12", "unanchored_fragment"],
		["terminal 2", "unanchored_fragment"],
		["north gate", "unanchored_fragment"],
		["North Entrance Only", "unanchored_fragment"],
		["entrance", "unanchored_fragment"],
		["Sortie", "unanchored_fragment"],
		["Ausgang", "unanchored_fragment"],
		["Ausfahrt", "unanchored_fragment"],
		["null", "placeholder_sentinel"],
		["undefined", "placeholder_sentinel"],
		["N/A", "placeholder_sentinel"],
		["TBD", "placeholder_sentinel"],
		["none", "placeholder_sentinel"],
		["unknown", "placeholder_sentinel"],
		["sample text", "placeholder_sentinel"],
		["null undefined NaN None nil void", "placeholder_sentinel"],
		["00000", "zero_only_numeric"],
		["-0", "zero_only_numeric"],
		["4111 1111 1111 1111", "non_postal_numeric"],
		["$1,234,567.89", "non_postal_numeric"],
		["$1,499.95 USD", "non_postal_numeric"],
		["http://192.168.1.100:8080/api/v2/health", "bare_url"],
		["https://example.org/docs/guide", "bare_url"],
		["CVE-2026-12345", "structured_identifier"],
		["asdfghjkl 99999", "keyboard_mash"],
		["zxcvbnm qwerty", "keyboard_mash"],
		["bcdfghjklm", "keyboard_mash"],
		[
			"Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore.",
			"prose_sentence",
		],
	] as const)("refuses non-address input %j as %s", (input, reason) => {
		const markers = nonAddressRefusalMarkers(input)

		expect(markers).toHaveLength(1)

		expect(markers![0]).toMatchObject({
			kind: "vague",
			code: QueryIntentCode.NonAddressInput,
			mechanism: `non_address:${reason}`,
			evidence: { reason },
		})
	})

	it.each([
		"",
		"   ",
		"350 5th Ave, New York, NY 10118",
		"Suite 400, 350 5th Ave, New York, NY",
		"PO Box 1234, Austin, TX 78701",
		"Gate B12, Denver International Airport",
		"Terminal 2, Heathrow Airport",
		"Sortie 4, A6, Lyon",
		"Ausgang Ost, Hauptbahnhof Berlin",
		",,,350,,,5th,,,Ave,,,New,,,York,,,",
		"None, Italy",
		"Box, Wiltshire, UK",
		"Flat Rock",
		"Flat Rock, MI",
		"Paris",
		"Springfield",
		"Przemyśl, Poland",
		"東京都渋谷区神南1-19-11",
		"Café de Flore, Paris",
	])("allows real address or place input %j to proceed", (input) => {
		expect(nonAddressRefusalMarkers(input)).toBeNull()
	})
})
