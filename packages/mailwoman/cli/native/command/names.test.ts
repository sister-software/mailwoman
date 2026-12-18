// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A command's name is what it declares rather than where its file sits.
 */

import { describe, expect, it } from "vitest"

import {
	commandPathCandidates,
	declaredCommandDescription,
	declaredCommandName,
	isPrefixDirectory,
	isPrefixDirectoryFor,
} from "#cli/native/command/names"

describe("commandPathCandidates", () => {
	it("tries the literal spelling before any prefix directory", () => {
		expect(commandPathCandidates("postcode-codepoint")).toEqual([["postcode-codepoint"], ["postcode", "codepoint"]])
	})

	it("offers every nesting a multi-hyphen name can take, shallowest first", () => {
		const candidates = commandPathCandidates("usgov-irs-bmf")

		expect(candidates[0]).toEqual(["usgov-irs-bmf"])
		expect(candidates).toContainEqual(["usgov", "irs-bmf"])
		expect(candidates).toContainEqual(["usgov-irs", "bmf"])
		expect(candidates.at(-1)).toEqual(["usgov", "irs", "bmf"])
	})

	it("leaves a name with no hyphen alone", () => {
		expect(commandPathCandidates("parse")).toEqual([["parse"]])
	})

	it("offers no path for an argument that cannot be a command name", () => {
		expect(commandPathCandidates("100% Banco, 48V6+GJC, Barcelona 6001")).toEqual([])
		expect(commandPathCandidates("1-2-3")).toEqual([])
		expect(commandPathCandidates("Parse")).toEqual([])
	})

	it("tries a segment with many hyphens only as spelled", () => {
		expect(commandPathCandidates("a-b-c-d-e-f-g-h")).toEqual([["a-b-c-d-e-f-g-h"]])
	})
})

describe("isPrefixDirectory", () => {
	it("separates a layout directory from a namespace by the declared name", () => {
		// `build/postcode/codepoint.tsx` declares `postcode-codepoint`, so `postcode` is layout.
		expect(isPrefixDirectory("postcode", "postcode-codepoint")).toBe(true)
		// `gazetteer/inspect/fst.tsx` declares `fst`, so `inspect` is a segment the user types.
		expect(isPrefixDirectory("inspect", "fst")).toBe(false)
	})
})

describe("isPrefixDirectoryFor", () => {
	it("needs every declared name under the directory to carry its prefix", () => {
		expect(isPrefixDirectoryFor("postcode", ["postcode-codepoint", "postcode-onsud"])).toBe(true)
		expect(isPrefixDirectoryFor("inspect", ["inspect-fst", "pairs"])).toBe(false)
	})

	it("treats a directory with no commands as neither prefix nor namespace", () => {
		expect(isPrefixDirectoryFor("shared", [])).toBe(false)
	})
})

describe("declaredCommandName", () => {
	it("reads the compiled spec without running the module", () => {
		const compiled = ["export const spec = {", '    name: "postcode-codepoint",', '    description: "…",', "}"].join(
			"\n"
		)

		expect(declaredCommandName(compiled, "codepoint")).toBe("postcode-codepoint")
	})

	it("falls back to the filename when no spec is found", () => {
		expect(declaredCommandName("export const notASpec = {}", "codepoint")).toBe("codepoint")
	})
})

describe("declaredCommandDescription", () => {
	it("preserves apostrophes and backticks inside quoted descriptions", () => {
		const compiled = [
			"export const spec = {",
			'    name: "doctor",',
			'    description: "Check the Who\'s On First clones with `mw doctor`",',
			"}",
		].join("\n")

		expect(declaredCommandDescription(compiled)).toBe("Check the Who's On First clones with `mw doctor`.")
	})

	it("skips nested option/positional descriptions and reads top-level description after options", () => {
		const compiled = [
			"export const spec = {",
			'    name: "demo",',
			'    positionals: [{ name: "address", description: "Nested positional" }],',
			'    options: { port: { type: "number", description: "Nested option" } },',
			'    description: "Top-level summary.",',
			"}",
		].join("\n")

		expect(declaredCommandDescription(compiled)).toBe("Top-level summary.")
	})

	it("returns empty string when description is an identifier rather than a literal", () => {
		const compiled = [
			"export const spec = {",
			'    name: "parse",',
			"    description,",
			'    positionals: [{ name: "address", description: "Formatted postal address" }],',
			"}",
		].join("\n")

		expect(declaredCommandDescription(compiled)).toBe("")
	})
})
