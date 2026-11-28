// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { fileURLToPath } from "@mailwoman/core/module/file-url"
import { spawnProcessSync } from "@mailwoman/core/scripting/process"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

const HOOK = fileURLToPath(import.meta.resolve("#dev-mcp/hooks/antigravity/session-start"))

interface SessionStartOutput {
	injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }>
}

describe("Antigravity SessionStart hook", () => {
	it("injects the workspace orientation listing and chat Vale digest", () => {
		const result = spawnProcessSync(process.execPath, [HOOK], {
			input: stringifyJSON({ hookEventName: "SessionStart", conversationId: "test-session" }),
			encoding: "utf8",
		})

		expect(result.status).toBe(0)
		expect(result.stderr).toBe("")

		const output = parseJSONStrict<SessionStartOutput>(result.stdout)

		expect(output.injectSteps).toHaveLength(2)
		expect(output.injectSteps?.[0]?.systemMessage?.systemMessage).toContain("@mailwoman/core:")
		expect(output.injectSteps?.[1]?.systemMessage?.systemMessage).toContain("JudgmentJargon")
	})
})
