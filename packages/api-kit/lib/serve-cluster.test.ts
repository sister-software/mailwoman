// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This test runs `serveNode` under a cluster worker, the shape `mailwoman serve` runs in.
 *
 *   The in-process test in `index.test.ts` never exercises Node's cluster child.
 *   That child calls `server.address()` on the listening server.
 *
 *   This test forks the fixture as a real process and reads what the primary reports.
 */

import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { isProcessError, runFile } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import { expect, test } from "vitest"

const fixture = resolvePackagePath("@mailwoman/api-kit", "test", "fixtures", "cluster-serve.ts")

test("serveNode: a cluster worker reaches listening and reports its port", async () => {
	// A non-zero exit is the failure under test, so its output is the evidence rather than a thrown error.
	const { stdout, stderr } = await runFile(process.execPath, [fixture], {
		env: childEnv({ NODE_NO_WARNINGS: "1" }),
	}).catch((error: unknown) => {
		if (isProcessError(error)) return error

		throw error
	})

	expect(stderr, stderr).not.toContain("TypeError")
	expect(stdout).toMatch(/^LISTENING \d+\n$/u)
})
