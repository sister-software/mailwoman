// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { PLATFORM_NODE_RUNTIME } from "#index"

describe("@mailwoman/platform-node", () => {
	it("identifies the Node runtime target", () => {
		expect(PLATFORM_NODE_RUNTIME).toBe("node")
	})
})
