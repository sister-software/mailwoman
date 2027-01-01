// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Compiled CLI end-to-end verification for `mailwoman data build os-addressbase`
 *   and `mailwoman data build custom-address-points` over 100% synthetic CSV fixtures.
 *
 *   Requires zero network access and zero external binaries.
 *   Run `yarn compile` before this suite.
 */

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"

import { DEFAULT_OS_ADDRESSBASE_LICENSE, OS_ADDRESSBASE_CORE_HEADERS } from "#data/build/os-addressbase"
import { mailwomanCLIPath } from "#package/metadata"
import { withCLISpawnLockAsync } from "#test-kit/cli-spawn-lock"

const CLI_SPAWN_TIMEOUT_MS = 120_000

vi.setConfig({ testTimeout: 180_000 })

const cliBin = await mailwomanCLIPath()
let root: TemporaryDirectory
let csvPath: string

beforeAll(async () => {
	root = await temporaryDirectory("mw-cli-byod-root-")
	csvPath = root.path("synthetic-addressbase.csv").toString()

	const header = OS_ADDRESSBASE_CORE_HEADERS.join(",")

	const row = [
		"100099900002",
		"",
		"",
		"99000421",
		"osgb1000009990002",
		"RD06",
		"530002",
		"180002",
		"51.50122",
		"-0.14122",
		"1",
		"2026-12-01",
		'"BLUE HERON CLINIC, FLAT 2, 42 FICTIONAL WAY, TESTMINSTER, SW1A 9ZZ"',
		"",
		"Blue Heron Clinic",
		"Flat 2",
		"",
		"42",
		"Fictional Way",
		"",
		"Testminster",
		"TESTMINSTER",
		"",
		"SW1A 9ZZ",
		"1B",
		"E09000999",
		"I",
	].join(",")

	await writeLocalTextFile(`${header}\n${row}\n`, csvPath)
})

afterAll(async () => {
	await root[Symbol.asyncDispose]()
})

async function cli(...args: string[]): Promise<{ status: number; stdout: string; stderr: string }> {
	return withCLISpawnLockAsync(() =>
		runFile(process.execPath, [cliBin, ...args], {
			env: childEnv({ NODE_NO_WARNINGS: "1", MAILWOMAN_DATA_ROOT: root.path("data-root").toString() }),
			maxBuffer: 16 * 1024 * 1024,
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

describe("mailwoman data build os-addressbase CLI", () => {
	test("plans dry-run, builds and activates local synthetic CSV with --json, and reuses on repeat run", async () => {
		const dry = await cli("data", "build", "os-addressbase", "--input", csvPath, "--dry-run", "--json")

		expect(dry.status, dry.stderr).toBe(0)

		const dryReport = parseJSONStrict<{
			ok: boolean
			problems: unknown[]
			outputs: Array<{ country: string; fileName: string }>
		}>(dry.stdout)

		expect(dryReport.ok).toBe(true)
		expect(dryReport.problems).toEqual([])
		expect(dryReport.outputs).toEqual([expect.objectContaining({ country: "GB", fileName: "lookup.db" })])

		const built = await cli("data", "build", "os-addressbase", "--input", csvPath, "--activate", "--json")

		expect(built.status, built.stderr).toBe(0)

		const buildReport = parseJSONStrict<{
			ok: boolean
			result: {
				activatedGeneration: number
				outputs: Array<{
					reused: boolean
					manifest: { recipe: string; license: string; derivation: { counts: Record<string, number> } }
				}>
			}
		}>(built.stdout)

		expect(buildReport.ok).toBe(true)
		expect(buildReport.result.activatedGeneration).toBe(1)
		expect(buildReport.result.outputs[0]?.reused).toBe(false)

		expect(buildReport.result.outputs[0]?.manifest).toMatchObject({
			recipe: "os-addressbase",
			license: DEFAULT_OS_ADDRESSBASE_LICENSE,
			derivation: { counts: { total: 1, written: 1, badCoord: 0, missingAddress: 0 } },
		})

		const repeat = await cli("data", "build", "os-addressbase", "--input", csvPath, "--activate", "--json")

		expect(repeat.status, repeat.stderr).toBe(0)

		const repeatReport = parseJSONStrict<{
			ok: boolean
			result: { outputs: Array<{ reused: boolean }> }
		}>(repeat.stdout)

		expect(repeatReport.ok).toBe(true)
		expect(repeatReport.result.outputs[0]?.reused).toBe(true)
	})
})
