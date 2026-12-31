// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { spec } from "./serve.tsx"

describe("mailwoman serve CLI spec", () => {
	it("declares --reload-token so POST /reload stays disabled unless an operator configures a secret", () => {
		expect(spec.options["reload-token"]).toMatchObject({
			type: "string",
			hint: "token",
		})
	})
})
