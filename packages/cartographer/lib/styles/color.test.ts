// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { hexToByteRGB, hexToLinearRGB } from "#styles/color"

describe("hex color parsing", () => {
	test("parses #rrggbb strings into normalized [0, 1] and byte [0, 255] triples", () => {
		expect(hexToByteRGB("#f2551d")).toEqual([242, 85, 29])
		expect(hexToLinearRGB("#ff8000")).toEqual([1, 128 / 255, 0])
	})
})
