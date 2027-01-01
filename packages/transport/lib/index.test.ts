// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { MAILWOMAN_TRANSPORT_USER_AGENT_PREFIX } from "#index"

describe("@mailwoman/transport", () => {
	it("exposes the default user-agent product prefix", () => {
		expect(MAILWOMAN_TRANSPORT_USER_AGENT_PREFIX).toBe("mailwoman-transport")
	})
})
