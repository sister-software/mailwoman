// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   CLI integration test for `parse --debug` in the runtime-pipeline default mode.
 *
 *   When `--debug` runs against the pipeline path, the CLI emits a serialized `PipelineResult` —
 *   normalized + queryShape + locale + kind + path + timing + tree.
 *   This is the new operator-facing surface for diagnosing which stage produced which output.
 *
 *   The test exercises the JSON shape without requiring a real model file
 *   (the pipeline falls back to the rule-only path when neural weights are absent + emits a tree from that).
 */

import { stripANSI } from "@mailwoman/core/strings/terminal"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { describe, expect, test } from "vitest"

import { mailwomanCLIPath } from "#package/metadata"

const cliBin = await mailwomanCLIPath()

/**
 * Strip ansi escapes + ink spinner frames.
 * Isolate the JSON payload.
 */
function extractJSON(stdout: string): unknown {
	const cleaned = stripANSI(stdout).trim()
	// Find the outermost JSON object (debug mode emits an object — non-debug emits an array).
	const objStart = cleaned.indexOf("{")
	const objEnd = cleaned.lastIndexOf("}")

	if (objStart === -1 || objEnd < objStart) {
		throw new Error(`No JSON object in stdout:\n${stdout}`)
	}

	return parseJSONStrict(cleaned.slice(objStart, objEnd + 1))
}

const debugOutputs = new Map<string, Promise<string>>()

/**
 * The stdout of `parse --debug <input>`.
 *
 * One spawn serves every test that parses the same input, because each test
 * reads the captured text into its own object.
 */
function parseDebug(input: string): Promise<string> {
	let output = debugOutputs.get(input)

	if (!output) {
		output = runFile(process.execPath, [cliBin, "parse", "--debug", input], {
			env: childEnv({ NODE_NO_WARNINGS: "1" }),
			maxBuffer: 4 * 1024 * 1024,
		}).then(({ stdout }) => stdout)

		debugOutputs.set(input, output)
	}

	return output
}

describe("parse --debug (runtime pipeline)", () => {
	test("US ZIP+4 fast-path emits PipelineResult with path='fast-path' + timing + tree", async () => {
		// Bare US ZIP+4 hits the fast-path (postcode_only kind, unambiguous us_zip4 hit).
		// Doesn't require neural weights.
		// The fast-path tree is built from QueryShape.
		const stdout = await parseDebug("10118-1234")

		const result = extractJSON(stdout) as Record<string, unknown>

		// Shape: every PipelineResult key is present.
		expect(result).toHaveProperty("input")
		expect(result).toHaveProperty("normalized")
		expect(result).toHaveProperty("queryShape")
		expect(result).toHaveProperty("locale")
		expect(result).toHaveProperty("kind")
		expect(result).toHaveProperty("path")
		expect(result).toHaveProperty("timing")
		expect(result).toHaveProperty("tree")

		// Specific assertions.
		expect(result["input"]).toBe("10118-1234")
		expect(result["path"]).toBe("fast-path")

		const kind = result["kind"] as Record<string, unknown>
		expect(kind["kind"]).toBe("postcode_only")

		const timing = result["timing"] as Record<string, number>
		expect(timing["normalize"]).toBeGreaterThanOrEqual(0)
		expect(timing["query-shape"]).toBeGreaterThanOrEqual(0)
		expect(timing["kind-classifier"]).toBeGreaterThanOrEqual(0)
		// Fast-path skips token-classify.
		expect(timing["token-classify"]).toBeUndefined()
	}, 40_000)

	test("locality_only fast-path identifies single-word inputs", async () => {
		const stdout = await parseDebug("Paris")

		const result = extractJSON(stdout) as Record<string, unknown>
		const kind = result["kind"] as Record<string, unknown>
		expect(kind["kind"]).toBe("locality_only")
	}, 40_000)

	test("queryShape carries the detected known-format hit for postcode inputs", async () => {
		const stdout = await parseDebug("10118-1234")

		const result = extractJSON(stdout) as Record<string, unknown>
		const shape = result["queryShape"] as Record<string, unknown>
		const formats = shape["knownFormats"] as Array<Record<string, unknown>>
		expect(formats.some((f) => f["format"] === "postcode" && f["locale"] === "en-US")).toBe(true)
	}, 40_000)

	test("normalize records the offsetMap so consumers can map spans back to raw", async () => {
		const stdout = await parseDebug("  Paris  ")

		const result = extractJSON(stdout) as Record<string, unknown>
		const normalized = result["normalized"] as Record<string, unknown>
		expect(normalized["normalized"]).toBe("Paris")
		expect(normalized["raw"]).toBe("  Paris  ")
		// offsetMap[0] should point at 'P' in raw — index 2 (after the leading two spaces).
		const offsetMap = normalized["offsetMap"] as number[]
		expect(offsetMap[0]).toBe(2)
	}, 40_000)

	test("parse joins multiple unquoted positional args and accepts --input-mode on the pipeline path", async () => {
		const { stdout } = await runFile(
			process.execPath,
			[cliBin, "parse", "--debug", "--degraded", "--input-mode", "formatted", "1600", "Pennsylvania", "Ave"],
			{
				env: childEnv({ NODE_NO_WARNINGS: "1" }),
				maxBuffer: 4 * 1024 * 1024,
			}
		)

		const result = extractJSON(stdout) as Record<string, unknown>
		expect(result["input"]).toBe("1600 Pennsylvania Ave")
	}, 40_000)

	test("poi joins multiple unquoted positional args instead of truncating to the first token", async () => {
		const { stdout } = await runFile(
			process.execPath,
			[cliBin, "poi", "--json", "coffee", "shop", "near", "Springfield"],
			{
				env: childEnv({ NODE_NO_WARNINGS: "1" }),
				maxBuffer: 4 * 1024 * 1024,
			}
		)

		const cleaned = stripANSI(stdout).trim()
		const objStart = cleaned.indexOf("{")
		const objEnd = cleaned.lastIndexOf("}")
		expect(objStart).toBeGreaterThanOrEqual(0)

		const payload = parseJSONStrict(cleaned.slice(objStart, objEnd + 1)) as {
			intent?: { anchor?: { text?: string } }
		}

		expect(payload.intent?.anchor?.text).toContain("Springfield")
	}, 40_000)
})
