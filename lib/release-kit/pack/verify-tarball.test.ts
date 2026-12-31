// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests the tarball audit that compares a manifest's `files`, `exports`,
 *   `imports` and `bin` against the packed file list.
 */

import { describe, expect, it } from "vitest"

import {
	collectMissingBinTargets,
	collectMissingExportTargets,
	collectMissingFileEntries,
	collectMissingImportTargets,
	collectPermissiveDependencyProblems,
	collectPermissiveImportProblems,
	collectPermissiveLicenseProblems,
} from "#release-kit/pack/verify-tarball"

/**
 * The file list of a published `@mailwoman/neural-weights-en-in` tarball.
 */
const EN_IN_SHIPPED = new Set(["./README.md", "./model-card.json", "./package.json", "./scripts/link-dev-weights.ts"])

const EN_IN_FILES = [
	"model-card.json",
	"pair-index-in.bin",
	"README.md",
	"*.ts",
	"**/*.ts",
	"!*.test.ts",
	"!**/*.test.ts",
]

describe("collectMissingFileEntries", () => {
	it("catches the en-in incident: a declared binary absent from the tarball", () => {
		expect(collectMissingFileEntries(EN_IN_FILES, EN_IN_SHIPPED)).toEqual(["pair-index-in.bin"])
	})

	it("passes the same manifest once the binary is packed", () => {
		const shipped = new Set([...EN_IN_SHIPPED, "./pair-index-in.bin"])

		expect(collectMissingFileEntries(EN_IN_FILES, shipped)).toEqual([])
	})

	it("skips globs — a pattern matching nothing is legal", () => {
		// A data-only package has no `.ts` files, so a glob that matches no file must pass.
		expect(collectMissingFileEntries(["*.ts", "**/*.tsx", "data/*.json"], new Set(["./package.json"]))).toEqual([])
	})

	it("skips negations", () => {
		expect(collectMissingFileEntries(["!*.test.ts", "!**/*.test.ts"], new Set())).toEqual([])
	})

	it("accepts a directory entry satisfied by a member beneath it", () => {
		// Tar may list only a directory's contents, so a file beneath `out/` satisfies the entry.
		expect(collectMissingFileEntries(["out/"], new Set(["./out/index.js"]))).toEqual([])
		expect(collectMissingFileEntries(["out"], new Set(["./out/index.js"]))).toEqual([])
		expect(collectMissingFileEntries(["out/"], new Set(["./index.js"]))).toEqual(["out/"])
	})

	it("normalizes ./-prefixed and trailing-slash spellings to the same entry", () => {
		expect(collectMissingFileEntries(["./model.onnx"], new Set(["./model.onnx"]))).toEqual([])
		expect(collectMissingFileEntries(["model.onnx"], new Set(["./model.onnx"]))).toEqual([])
	})

	it("tolerates a manifest with no files array", () => {
		expect(collectMissingFileEntries(undefined, new Set())).toEqual([])
		expect(collectMissingFileEntries("not-an-array", new Set())).toEqual([])
	})

	it("does not confuse a prefix that is not a path boundary", () => {
		expect(collectMissingFileEntries(["out"], new Set(["./out-of-band.js"]))).toEqual(["out"])
	})
})

describe("collectMissingExportTargets", () => {
	it("flags a concrete target the tarball lacks — the v7.2.0 ship-break class", () => {
		const exports = { ".": { types: "./out/index.d.ts", default: "./out/index.js" } }

		expect(collectMissingExportTargets(exports, new Set(["./out/index.js"]))).toEqual(["./out/index.d.ts"])
	})

	it("passes when every target ships", () => {
		const exports = { ".": { types: "./out/index.d.ts", default: "./out/index.js" } }
		const shipped = new Set(["./out/index.js", "./out/index.d.ts"])

		expect(collectMissingExportTargets(exports, shipped)).toEqual([])
	})

	it("flags a pattern target that matches no shipped file", () => {
		const exports = { "./sdk/*": { types: "./out/sdk/*.d.ts", default: "./out/sdk/*.js" } }

		expect(collectMissingExportTargets(exports, new Set(["./out/index.js"]))).toEqual([
			"./out/sdk/*.d.ts",
			"./out/sdk/*.js",
		])
	})

	it("passes a pattern target when a nested shipped file matches it", () => {
		const exports = { "./*": { types: "./out/*.d.ts", default: "./out/*.js" } }
		const shipped = new Set(["./out/sdk/extract/run.js", "./out/sdk/extract/run.d.ts"])

		expect(collectMissingExportTargets(exports, shipped)).toEqual([])
	})

	it("tolerates an absent exports map", () => {
		expect(collectMissingExportTargets(undefined, new Set())).toEqual([])
	})
})

describe("collectMissingImportTargets", () => {
	it("audits compiled package-private aliases", () => {
		const imports = { "#runner": { default: "./out/src/runner.js" } }

		expect(collectMissingImportTargets(imports, new Set())).toEqual(["./out/src/runner.js"])
		expect(collectMissingImportTargets(imports, new Set(["./out/src/runner.js"]))).toEqual([])
	})
})

describe("collectMissingBinTargets", () => {
	it("flags a bin whose file the tarball lacks — the map-tui class", () => {
		// A package that packs `out/` as a glob still packs without error when unbuilt.
		// Only the bin audit sees a missing bin file that `files` and `exports` do not list.
		const bin = { "map-tui": "./out/cli.js" }

		expect(collectMissingBinTargets(bin, new Set(["./package.json", "./out/frame.js"]))).toEqual(["./out/cli.js"])
		expect(collectMissingBinTargets(bin, new Set(["./out/cli.js"]))).toEqual([])
	})

	it("reads both spellings npm accepts", () => {
		// The string form uses the package name as the command.
		// The map form lists each command.
		expect(collectMissingBinTargets("./out/cli.js", new Set())).toEqual(["./out/cli.js"])

		expect(collectMissingBinTargets({ mailwoman: "./out/cli.js", mw: "./out/cli.js" }, new Set())).toEqual([
			"./out/cli.js",
			"./out/cli.js",
		])
	})

	it("tolerates a package with no bin at all", () => {
		expect(collectMissingBinTargets(undefined, new Set())).toEqual([])
		expect(collectMissingBinTargets(null, new Set())).toEqual([])
	})
})

describe("collectPermissiveLicenseProblems", () => {
	it("ignores dual-licensed core packages", () => {
		expect(
			collectPermissiveLicenseProblems("AGPL-3.0-only OR LicenseRef-Commercial", new Set(["./package.json"]))
		).toEqual([])
	})

	it("requires a plain LICENSE file and rejects COMMERCIAL-LICENSE.md for Apache-2.0 and MIT tarballs", () => {
		expect(collectPermissiveLicenseProblems("Apache-2.0", new Set(["./package.json"]))).toHaveLength(1)
		expect(collectPermissiveLicenseProblems("MIT", new Set(["./package.json", "./LICENSE.md"]))).toHaveLength(1)

		expect(
			collectPermissiveLicenseProblems(
				"Apache-2.0",
				new Set(["./package.json", "./LICENSE", "./COMMERCIAL-LICENSE.md"]),
				"Apache License\nVersion 2.0\n"
			)
		).toEqual([expect.stringContaining("./COMMERCIAL-LICENSE.md")])
	})

	it("accepts matching Apache-2.0 and MIT license files and rejects mismatched or AGPL text", () => {
		const shipped = new Set(["./package.json", "./LICENSE"])

		expect(collectPermissiveLicenseProblems("Apache-2.0", shipped, "Apache License\nVersion 2.0\n")).toEqual([])

		expect(
			collectPermissiveLicenseProblems("MIT", shipped, "MIT License\nPermission is hereby granted, free of charge")
		).toEqual([])

		expect(
			collectPermissiveLicenseProblems("Apache-2.0", shipped, "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3")
		).toHaveLength(1)

		expect(collectPermissiveLicenseProblems("Apache-2.0", shipped, "MIT License")).toHaveLength(1)
		expect(collectPermissiveLicenseProblems("MIT", shipped, "Apache License Version 2.0")).toHaveLength(1)
	})
})

describe("collectPermissiveDependencyProblems", () => {
	const permissive = new Set(["@mailwoman/maplibre-geocoder", "create-mailwoman"])

	it("rejects dual-licensed @mailwoman/* and mailwoman dependencies in permissive manifests", () => {
		const problems = collectPermissiveDependencyProblems(
			{
				license: "Apache-2.0",
				dependencies: { "@mailwoman/core": "13.1.0", "maplibre-gl": "^5.0.0" },
				peerDependencies: { "@mailwoman/api": "13.1.0" },
				optionalDependencies: { mailwoman: "13.1.0" },
			},
			permissive
		)

		expect(problems).toHaveLength(3)
	})

	it("allows permissive dependencies and ignores dual-licensed manifests", () => {
		expect(
			collectPermissiveDependencyProblems(
				{
					license: "Apache-2.0",
					dependencies: { "create-mailwoman": "13.1.0" },
				},
				permissive
			)
		).toEqual([])

		expect(
			collectPermissiveDependencyProblems(
				{
					license: "AGPL-3.0-only OR LicenseRef-Commercial",
					dependencies: { "@mailwoman/core": "13.1.0" },
				},
				permissive
			)
		).toEqual([])
	})
})

describe("collectPermissiveImportProblems", () => {
	const permissive = new Set(["@mailwoman/maplibre-geocoder", "create-mailwoman"])

	it("catches dual-licensed imports in shipped out/*.js, out/*.d.ts, and lib/*.ts while ignoring templates", () => {
		const files = new Map<string, string>([
			["./out/api.d.ts", 'import type { GeocodeResponse } from "@mailwoman/api/operations/geocode/address"\n'],
			["./out/backends.js", 'import { isPresent } from "@mailwoman/core/values/objects"\n'],
			["./lib/helper.ts", 'const m = await import("mailwoman/sdk")\n'],
			["./templates/app/src/main.ts.tmpl", 'import "@mailwoman/browser-runtime"\n'],
		])

		const problems = collectPermissiveImportProblems("Apache-2.0", files, permissive)

		expect(problems).toHaveLength(3)
		expect(problems.join("\n")).toContain("./out/api.d.ts")
		expect(problems.join("\n")).toContain("./out/backends.js")
		expect(problems.join("\n")).toContain("./lib/helper.ts")
		expect(problems.join("\n")).not.toContain("templates/")
	})
})
