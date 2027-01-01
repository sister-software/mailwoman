// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stripANSI } from "@mailwoman/core/strings/terminal"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import type { PathBuilderLike } from "path-ts"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import { $public } from "#env"
import { mailwomanCLIPath } from "#package/metadata"

const cliBin = await mailwomanCLIPath()

const ABSENT_LOCALE = "pt-BR"
const ABSENT_PACKAGE = "@mailwoman/neural-weights-pt-br"

let homeStub: TemporaryDirectory

let stubDir: TemporaryDirectory

beforeAll(async () => {
	homeStub = await temporaryDirectory("mailwoman-nohome-")
	stubDir = await temporaryDirectory("mailwoman-stub-weights-")

	await writeLocalTextFile("not a real onnx graph", stubDir.path("model.onnx"))
})

afterAll(async () => {
	await homeStub[Symbol.asyncDispose]()
	await stubDir[Symbol.asyncDispose]()
})

function absentEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
	return childEnv({ HOME: homeStub.path.toString(), NODE_NO_WARNINGS: "1", ...extra })
}

async function runCLI(
	args: readonly PathBuilderLike[],
	env: NodeJS.ProcessEnv
): Promise<{ stdout: string; stderr: string; code: number }> {
	try {
		const { stdout, stderr } = await runFile("node", [cliBin, ...args], { env, maxBuffer: 8 * 1024 * 1024 })

		return { stdout, stderr, code: 0 }
	} catch (error) {
		const e = error as { stdout?: string; stderr?: string; code?: number }

		return { stdout: e.stdout ?? "", stderr: e.stderr ?? "", code: typeof e.code === "number" ? e.code : 1 }
	}
}

function parseStdoutJSON(stdout: string): unknown {
	const cleaned = stripANSI(stdout).trim()
	const start = cleaned.search(/[{[]/u)

	if (start < 0) throw new Error(`No JSON payload in stdout:\n${stdout}`)
	const opener = cleaned[start]
	const closer = opener === "{" ? "}" : "]"

	return parseJSONStrict(cleaned.slice(start, cleaned.lastIndexOf(closer) + 1))
}

const ADDRESS = "350 5th Ave, New York, NY 10118"

let absentPlainParse: Promise<{ stdout: string; stderr: string; code: number }> | null = null

/**
 * The plain `parse --locale pt-BR` run under the stub home.
 *
 * Two tests assert on the same invocation, and each reads the captured strings
 * without changing them, so one spawn serves both.
 */
function runAbsentPlainParse(): Promise<{ stdout: string; stderr: string; code: number }> {
	absentPlainParse ??= runCLI(["parse", "--locale", ABSENT_LOCALE, ADDRESS], absentEnv())

	return absentPlainParse
}

describe("Loud weights fallback — weights ABSENT (non-interactive / piped stdin)", () => {
	test("plain parse: warns on stderr, still emits parseable JSON on stdout, exit 0", async () => {
		const { stdout, stderr, code } = await runAbsentPlainParse()

		expect(code).toBe(0)
		expect(stderr).toContain("neural weights not found")
		expect(stderr).toContain(ABSENT_PACKAGE)

		const parsed = parseStdoutJSON(stdout) as Record<string, unknown>
		expect(parsed).toBeTypeOf("object")
		expect(parsed["postcode"]).toBe("10118")
	}, 30_000)

	test("--debug: the previously-SILENT resolve/debug path now warns on stderr, PipelineResult on stdout, exit 0", async () => {
		const { stdout, stderr, code } = await runCLI(["parse", "--locale", ABSENT_LOCALE, "--debug", ADDRESS], absentEnv())

		expect(code).toBe(0)
		expect(stderr).toContain("neural weights not found")

		const result = parseStdoutJSON(stdout) as Record<string, unknown>
		expect(result).toHaveProperty("input")
		expect(result).toHaveProperty("path")
		expect(result).toHaveProperty("tree")
		expect(result["input"]).toBe(ADDRESS)
	}, 30_000)

	test("--resolve (no candidate DB): the previously-SILENT path emits the weights warning to stderr", async () => {
		const { stderr } = await runCLI(
			["parse", "--locale", ABSENT_LOCALE, "--resolve", ADDRESS],
			absentEnv({ MAILWOMAN_WOF_DB: "", MAILWOMAN_CANDIDATE_DB: "none" })
		)

		expect(stderr).toContain("neural weights not found")
	}, 30_000)

	test("stdout carries the machine payload ONLY — the notice never leaks off stderr", async () => {
		const { stdout, stderr } = await runAbsentPlainParse()

		expect(stdout).not.toContain("⚠")
		expect(stdout).not.toMatch(/neural weights/u)
		expect(stderr).toContain("⚠")

		const parsed = parseStdoutJSON(stdout) as Record<string, unknown>
		expect(parsed).not.toHaveProperty("roots")
		expect(parsed).not.toHaveProperty("raw")
	}, 30_000)
})

describe("Loud weights fallback — weights LOAD error surfaced, not swallowed", () => {
	test("bad explicit --model/--tokenizer: the underlying load error is surfaced (distinct from 'not found'), exit 0", async () => {
		const modelPath = stubDir.path("model.onnx")
		const tokenizerPath = stubDir.path("does-not-exist-tokenizer.model")

		const { stdout, stderr, code } = await runCLI(
			["parse", "--model", modelPath, "--tokenizer", tokenizerPath, ADDRESS],
			absentEnv()
		)

		expect(code).toBe(0)

		expect(stderr).toContain("neural weights failed to load")
		expect(stderr).toContain(tokenizerPath)
		expect(stderr).not.toContain("neural weights not found")

		const parsed = parseStdoutJSON(stdout) as Record<string, unknown>
		expect(parsed["postcode"]).toBe("10118")
	}, 30_000)
})

describe("— the interactive/declined degraded banner is unchanged (check)", () => {
	test("--degraded: the generic degraded banner still fires on stderr with output on stdout, exit 0", async () => {
		const { stdout, stderr, code } = await runCLI(["parse", "--degraded", ADDRESS], absentEnv())

		expect(code).toBe(0)
		expect(stderr).toContain("degraded parse: the neural encoder is not loaded")
		const parsed = parseStdoutJSON(stdout) as Record<string, unknown>
		expect(parsed["postcode"]).toBe("10118")
	}, 30_000)

	test("--degraded with an explicit --model skips the encoder load", async () => {
		const { stdout, stderr, code } = await runCLI(
			["parse", "--degraded", "--model", stubDir.path("model.onnx"), ADDRESS],
			absentEnv()
		)

		expect(code).toBe(0)
		expect(stderr).toContain("degraded parse: the neural encoder is not loaded")
		expect(stderr).not.toContain("neural weights failed to load")
		const parsed = parseStdoutJSON(stdout) as Record<string, unknown>
		expect(parsed["postcode"]).toBe("10118")
	}, 30_000)

	test("--degraded with --neural is rejected", async () => {
		const { stdout, stderr, code } = await runCLI(["parse", "--degraded", "--neural", ADDRESS], absentEnv())

		expect(code).not.toBe(0)

		// Ink wraps the error to the terminal width, so the check ignores line breaks.
		// Chalk closes and reopens its color at the wrap, leaving an escape sequence between two words.
		// The sequences therefore come out before the whitespace collapse.
		expect(stripANSI(`${stdout}${stderr}`).replaceAll(/\s+/g, " ")).toContain(
			"cannot be combined with --policy or --neural"
		)
	}, 30_000)
})

const candidatePath = $public.MAILWOMAN_CANDIDATE_DB || wofDatabasePath("candidate.db").toString()
const hasCandidateDB = await pathExists(candidatePath)

describe.skipIf(!hasCandidateDB)("Loud weights fallback — --resolve degraded end-to-end (candidate DB present)", () => {
	test("missing weights + --resolve: warns on stderr, resolver-decorated output on stdout, exit 0", async () => {
		const { stdout, stderr, code } = await runCLI(
			["parse", "--locale", ABSENT_LOCALE, "--resolve", "--candidate-db", candidatePath, ADDRESS],
			absentEnv({ MAILWOMAN_CANDIDATE_DB: candidatePath })
		)

		expect(code).toBe(0)
		expect(stderr).toContain("neural weights not found")
		expect(stdout.trim().length).toBeGreaterThan(0)
	}, 60_000)
})
