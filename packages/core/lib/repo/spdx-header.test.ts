// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Tests Mailwoman's SPDX header constants and code-generator header helper.
 */

import { describe, expect, test } from "vitest"

import {
	SourceHeaderSyntax,
	SPDX_FILE_COPYRIGHT_TEXT,
	SPDX_HEADER_EXEMPT_PATHS,
	SPDX_HEADER_OPTIONS,
	SPDX_LICENSE_EXPRESSION,
	spdxHeaderText,
} from "#repo/spdx-header"

describe("spdxHeaderText", () => {
	test("formats slash, hash, and CSS headers with a trailing blank line", () => {
		expect(spdxHeaderText(SourceHeaderSyntax.Slash)).toBe(
			`// SPDX-FileCopyrightText: ${SPDX_FILE_COPYRIGHT_TEXT}\n// SPDX-License-Identifier: ${SPDX_LICENSE_EXPRESSION}\n\n`
		)

		expect(spdxHeaderText(SourceHeaderSyntax.Hash)).toBe(
			`# SPDX-FileCopyrightText: ${SPDX_FILE_COPYRIGHT_TEXT}\n# SPDX-License-Identifier: ${SPDX_LICENSE_EXPRESSION}\n\n`
		)

		expect(spdxHeaderText(SourceHeaderSyntax.CSS)).toBe(
			`/* SPDX-FileCopyrightText: ${SPDX_FILE_COPYRIGHT_TEXT} */\n/* SPDX-License-Identifier: ${SPDX_LICENSE_EXPRESSION} */\n\n`
		)
	})

	test("keeps SPDX_HEADER_OPTIONS aligned with the exported constants", () => {
		expect(SPDX_HEADER_OPTIONS).toEqual({
			copyrightText: SPDX_FILE_COPYRIGHT_TEXT,
			spdxLicenseIdentifier: SPDX_LICENSE_EXPRESSION,
		})

		expect(SPDX_HEADER_EXEMPT_PATHS).toContain("config/vale/fixtures/")
	})
})
