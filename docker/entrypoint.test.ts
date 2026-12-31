// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { parseAutoPullBundles, resolveEntrypointAction } from "./entrypoint.ts"

describe("parseAutoPullBundles", () => {
	test("returns an empty array when unset or blank", () => {
		expect(parseAutoPullBundles()).toEqual([])
		expect(parseAutoPullBundles("")).toEqual([])
		expect(parseAutoPullBundles("   ,  ")).toEqual([])
	})

	test("splits comma- and whitespace-separated bundle names", () => {
		expect(parseAutoPullBundles("places")).toEqual(["places"])
		expect(parseAutoPullBundles("places,us")).toEqual(["places", "us"])
		expect(parseAutoPullBundles("  places , us  gb\tfr ")).toEqual(["places", "us", "gb", "fr"])
	})
})

describe("resolveEntrypointAction", () => {
	test("starts the default server when invoked with no arguments", () => {
		expect(resolveEntrypointAction([])).toEqual({ kind: "server" })
	})

	test("dispatches drop-in shorthands with default serve or explicit arguments", () => {
		expect(resolveEntrypointAction(["nominatim"])).toEqual({
			kind: "dropin",
			name: "nominatim",
			packageName: "@mailwoman/nominatim",
			binName: "nominatim",
			args: ["serve"],
		})

		expect(resolveEntrypointAction(["photon", "--help"])).toEqual({
			kind: "dropin",
			name: "photon",
			packageName: "@mailwoman/photon",
			binName: "photon",
			args: ["--help"],
		})

		expect(resolveEntrypointAction(["libpostal"])).toEqual({
			kind: "dropin",
			name: "libpostal",
			packageName: "@mailwoman/libpostal",
			binName: "libpostal",
			args: ["serve"],
		})
	})

	test("dispatches mailwoman CLI subcommands and strips a redundant mailwoman prefix", () => {
		expect(resolveEntrypointAction(["data", "pull", "places"])).toEqual({
			kind: "cli",
			packageName: "mailwoman",
			binName: "mailwoman",
			args: ["data", "pull", "places"],
		})

		expect(resolveEntrypointAction(["mailwoman", "data", "pull", "places"])).toEqual({
			kind: "cli",
			packageName: "mailwoman",
			binName: "mailwoman",
			args: ["data", "pull", "places"],
		})

		expect(resolveEntrypointAction(["parse", "350 5th Ave, New York, NY 10118"])).toEqual({
			kind: "cli",
			packageName: "mailwoman",
			binName: "mailwoman",
			args: ["parse", "350 5th Ave, New York, NY 10118"],
		})

		expect(resolveEntrypointAction(["--version"])).toEqual({
			kind: "cli",
			packageName: "mailwoman",
			binName: "mailwoman",
			args: ["--version"],
		})
	})

	test("preserves backward compatibility for node prefixes, script paths, and eval flags", () => {
		expect(resolveEntrypointAction(["node", "server.ts"])).toEqual({ kind: "server" })
		expect(resolveEntrypointAction(["server.ts"])).toEqual({ kind: "server" })

		expect(resolveEntrypointAction(["node", "custom/libpostal/main.js", "serve"])).toEqual({
			kind: "script",
			script: "custom/libpostal/main.js",
			args: ["serve"],
		})

		expect(resolveEntrypointAction(["./custom-script.mjs", "--flag"])).toEqual({
			kind: "script",
			script: "./custom-script.mjs",
			args: ["--flag"],
		})

		expect(resolveEntrypointAction(["/app/custom.cjs", "run"])).toEqual({
			kind: "script",
			script: "/app/custom.cjs",
			args: ["run"],
		})

		expect(resolveEntrypointAction(["node", "-e", "console.log(1)"])).toEqual({
			kind: "node",
			args: ["-e", "console.log(1)"],
		})

		expect(resolveEntrypointAction(["-e", "console.log(1)"])).toEqual({
			kind: "node",
			args: ["-e", "console.log(1)"],
		})
	})
})
