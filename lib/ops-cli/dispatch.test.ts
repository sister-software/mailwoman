// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { repoRootPath } from "@mailwoman/core/paths"
import { describe, expect, it } from "vitest"

import { dispatch } from "#ops-cli"

function io() {
	const out: string[] = []
	const err: string[] = []

	return {
		out,
		err,
		io: {
			stdout: (t: string) => void out.push(t),
			stderr: (t: string) => void err.push(t),
			repoRoot: "/repo",
			trackedFiles: async () => [],
		},
	}
}

describe("mwops dispatch", () => {
	it("prints usage and exits 2 without a verb, naming both registries", async () => {
		const h = io()

		await expect(dispatch([], h.io)).resolves.toBe(2)
		expect(h.err.join("")).toContain("release operations:")
		expect(h.err.join("")).toContain("shop operations:")
		expect(h.err.join("")).toContain("health checks:")
	})

	it("routes shop operations through the license worker registry", async () => {
		const h = io()

		await expect(dispatch(["shop", "nope"], h.io)).resolves.toBe(2)
		expect(h.err.join("")).toContain('mwops shop: no operation "nope"')
		expect(h.err.join("")).toContain("shop.status")
	})

	it("refuses an unregistered release operation with the registered list", async () => {
		const h = io()

		await expect(dispatch(["release", "nope"], h.io)).resolves.toBe(2)
		expect(h.err.join("")).toContain('no operation "nope"')
	})

	it("refuses an unregistered check, and paths for a check that takes none, before running anything", async () => {
		const h = io()

		await expect(dispatch(["check", "nope"], h.io)).resolves.toBe(2)
		expect(h.err.join("")).toContain('no check "nope"')
		await expect(dispatch(["check", "compile", "lib/a.test.ts"], h.io)).resolves.toBe(2)
		expect(h.err.join("")).toContain("compile takes no paths")
	})

	it("refuses an unknown health check", async () => {
		const h = io()

		await expect(dispatch(["health", "nope"], h.io)).resolves.toBe(2)
	})

	it("refuses a baseline target other than debt without writing anything", async () => {
		const h = io()

		await expect(dispatch(["health", "baseline", "nope"], h.io)).resolves.toBe(2)
		expect(h.err.join("")).toContain('no baseline "nope"')
	})

	it("refuses a fix for a check that has none, naming the ones that do", async () => {
		const h = io()

		await expect(dispatch(["health", "fix", "nope"], h.io)).resolves.toBe(2)
		expect(h.err.join("")).toContain('no fix for "nope"')
		expect(h.err.join("")).toContain("prefix-directories")
	})

	it("reports nothing to move when the check already passes", async () => {
		const h = io()
		// A real root, because the fix reads the `workspaces` field to know
		// which directory names are package names.
		// The tracked-file list stays empty, so there's no repeated prefix and the fix plans no move.
		const withRealRoot = { ...h.io, repoRoot: repoRootPath() }

		await expect(dispatch(["health", "fix", "prefix-directories"], withRealRoot)).resolves.toBe(0)
		expect(h.out.join("")).toContain("nothing to move")
	})

	it("renders clean as a concise summary outside JSON mode", async () => {
		const h = io()
		const withRealRoot = { ...h.io, repoRoot: repoRootPath() }

		await expect(dispatch(["release", "clean", "--dry-run"], withRealRoot)).resolves.toBe(0)
		expect(h.out).toHaveLength(1)
		expect(h.out[0]).toMatch(/^Would clean \d+ directories; \d+ build metadata files\.\n$/u)
		expect(h.out[0]).not.toContain("{")
	})

	it("validates ci-data-root subcommands and required flags", async () => {
		const h = io()

		await expect(dispatch(["ci-data-root"], h.io)).resolves.toBe(2)
		await expect(dispatch(["ci-data-root", "prepare"], h.io)).resolves.toBe(2)
		expect(h.err.join("")).toContain("mwops ci-data-root prepare requires --out <dir>")
		await expect(dispatch(["ci-data-root", "cleanup"], h.io)).resolves.toBe(2)
		expect(h.err.join("")).toContain("mwops ci-data-root cleanup requires --path <dir>")
		await expect(dispatch(["ci-data-root", "prepare", "--bogus"], h.io)).resolves.toBe(2)
	})
})
