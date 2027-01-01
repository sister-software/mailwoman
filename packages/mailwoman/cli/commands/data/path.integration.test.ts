// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file `mailwoman data path` prints the resolved data root directory followed by one newline
 *   so callers can pass `$(mailwoman data path)` directly to Docker volume mounts.
 *   Run `yarn compile` before this suite.
 */

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"

import { mailwomanCLIPath } from "#package/metadata"
import { withCLISpawnLockAsync } from "#test-kit/cli-spawn-lock"

const CLI_SPAWN_TIMEOUT_MS = 120_000

vi.setConfig({ testTimeout: 300_000 })

const cliBin = await mailwomanCLIPath()

let root: TemporaryDirectory

beforeAll(async () => {
	root = await temporaryDirectory("mw-cli-data-path-")
})

afterAll(async () => {
	await root[Symbol.asyncDispose]()
})

async function runDataPath(env: Record<string, string>): Promise<{ status: number; stdout: string; stderr: string }> {
	return withCLISpawnLockAsync(() =>
		runFile(process.execPath, [cliBin, "data", "path"], {
			env: childEnv({ NODE_NO_WARNINGS: "1", ...env }),
			maxBuffer: 1024 * 1024,
			timeout: CLI_SPAWN_TIMEOUT_MS,
		}).then(
			({ stdout, stderr }) => ({ status: 0, stdout, stderr }),
			(error: { code?: number; stdout?: string; stderr?: string }) => ({
				status: typeof error.code === "number" ? error.code : 1,
				stdout: error.stdout ?? "",
				stderr: error.stderr ?? "",
			})
		)
	)
}

describe("mailwoman data path", () => {
	test("prints the resolved MAILWOMAN_DATA_ROOT followed by a single newline on a fresh config root", async () => {
		const expected = root.path.toString()

		const result = await runDataPath({
			MAILWOMAN_DATA_ROOT: expected,
			MAILWOMAN_CONFIG_ROOT: root.path("fresh-config").toString(),
		})

		expect(result.status).toBe(0)
		// The first-run AGPL notice may appear on stderr.
		// Stdout must stay exact for `$(mailwoman data path)`.
		expect(result.stdout).toBe(`${expected}\n`)
		expect(result.stderr).not.toContain(expected)
	})
})
