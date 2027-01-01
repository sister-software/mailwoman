// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Wire interface for the releases manifest, post-migration (2026-07-04).
 *
 *   History: the acronym sweep capitalized the manifest reads while the published R2
 *   json kept the legacy keys — every release read `undefined`, silently disabling
 *   the demo's WOF cascade and FST for three days.
 *   The resolution keeps the house casing and migrates the wire: the publisher writes
 *   `hasFST`/`hasWOFDB`, `normalizeReleasesManifest` is the single boundary that
 *   tolerates both key generations (old HF mirrors still use `hasFst`/`hasWofDb`),
 *   and no consumer reads raw wire keys outside it.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { afterEach, describe, expect, test, vi } from "vitest"

import { fetchPairIndexManifest, normalizeReleasesManifest } from "#manifest"
import type { WireReleaseEntry } from "#manifest"

const entry = (over: Partial<WireReleaseEntry>) => ({
	version: "vX",
	label: "",
	description: "",
	modelSize: "1 MB",
	tokenizerVocab: 1,
	steps: 1,
	...over,
})

describe("normalizeReleasesManifest — the single wire boundary", () => {
	test("house-cased wire keys pass through", () => {
		const m = normalizeReleasesManifest({
			locale: "en-us",
			defaultVersion: "vX",
			releases: [entry({ hasFST: true, hasWOFDB: true })],
		})

		expect(m.releases[0]).toMatchObject({ hasFST: true, hasWOFDB: true })
	})

	test("legacy wire keys (pre-2026-07-04 manifests, old HF mirrors) normalize", () => {
		const m = normalizeReleasesManifest({
			locale: "en-us",
			defaultVersion: "vX",
			releases: [entry({ hasFst: true, hasWofDb: true })],
		})

		expect(m.releases[0]).toMatchObject({ hasFST: true, hasWOFDB: true })
	})

	test("house keys win when both generations appear", () => {
		const m = normalizeReleasesManifest({
			locale: "en-us",
			defaultVersion: "vX",
			releases: [entry({ hasFST: false, hasFst: true, hasWOFDB: false, hasWofDb: true })],
		})

		expect(m.releases[0]).toMatchObject({ hasFST: false, hasWOFDB: false })
	})

	test("an entry's artifacts table is read, and an entry published before the field has none", () => {
		const sha256 = "a".repeat(64)

		const m = normalizeReleasesManifest({
			locale: "en-us",
			defaultVersion: "vX",
			releases: [entry({ artifacts: { "model.onnx": { bytes: 12, sha256 } } }), entry({ version: "vOld" })],
		})

		expect(m.releases[0]!.artifacts).toEqual({ "model.onnx": { bytes: 12, sha256 } })
		expect(m.releases[1]!.artifacts).toBeUndefined()
	})

	test("a malformed artifacts table is refused with the release it belongs to", () => {
		expect(() =>
			normalizeReleasesManifest({
				locale: "en-us",
				defaultVersion: "vX",
				releases: [entry({ artifacts: { "model.onnx": { bytes: 12 } } })],
			})
		).toThrow(/releases\.json entry vX: artifacts\["model\.onnx"\]/)
	})

	test("absent keys default false, never undefined (the silent-disable failure mode)", () => {
		const m = normalizeReleasesManifest({ locale: "en-us", defaultVersion: "vX", releases: [entry({})] })

		expect(m.releases[0]!.hasFST).toBe(false)
		expect(m.releases[0]!.hasWOFDB).toBe(false)
		expect(m.osmRelease).toBeUndefined()
	})

	test("validates optional osmRelease planet date when present on releases.json", () => {
		const withDate = normalizeReleasesManifest({
			locale: "en-us",
			defaultVersion: "vX",
			osmRelease: "2026-12-04",
			releases: [entry({})],
		})

		expect(withDate.osmRelease).toBe("2026-12-04")

		expect(() =>
			normalizeReleasesManifest({
				locale: "en-us",
				defaultVersion: "vX",
				osmRelease: "not-a-date",
				releases: [entry({})],
			})
		).toThrow(/YYYY-MM-DD/)
	})
})

describe("the default release falls back to one this runtime can load", () => {
	test("keeps a default whose required capabilities the runtime has", () => {
		const m = normalizeReleasesManifest({
			locale: "en-us",
			defaultVersion: "v10.1.0",
			releases: [entry({ version: "v10.1.0", requiresRuntime: ["locale_hint"] }), entry({ version: "v9.1.0" })],
		})

		expect(m.defaultVersion).toBe("v10.1.0")
	})

	test("keeps a byte-stem default requiring locale_hint and byte_stem", () => {
		const m = normalizeReleasesManifest({
			locale: "en-us",
			defaultVersion: "v12.1.0",
			releases: [
				entry({
					version: "v12.1.0",
					encoder: "byte-stem",
					requiresRuntime: ["locale_hint", "byte_stem"],
				}),
				entry({ version: "v11.2.0", requiresRuntime: ["locale_hint"] }),
			],
		})

		expect(m.defaultVersion).toBe("v12.1.0")
		expect(m.releases[0]!.encoder).toBe("byte-stem")
	})

	test("passes over a default that needs a capability the runtime lacks, to the newest release it can load", () => {
		const m = normalizeReleasesManifest({
			locale: "en-us",
			defaultVersion: "v11.0.0",
			releases: [
				entry({ version: "v11.0.0", requiresRuntime: ["a-capability-from-the-future"] }),
				entry({ version: "v10.1.0", requiresRuntime: ["locale_hint"] }),
				entry({ version: "v9.1.0" }),
			],
		})

		expect(m.defaultVersion).toBe("v10.1.0")
	})
})

describe("no consumer reads raw legacy wire keys outside the boundary", () => {
	// Every other consumer reads through `ReleaseInfo`.
	// It contains no legacy key.
	// Therefore, a raw read produces a type error.
	// These two are the writer and the loader.
	// The type cannot see their string literals.
	for (const [pkg, rel] of [
		["@mailwoman/browser-runtime", "lib/load-assets.ts"],
		["mailwoman", "tools/release-tools/publish/hf.ts"],
	] as const) {
		test(`${pkg}/${rel} is house-cased only`, async () => {
			const src = await readLocalTextFile(resolvePackagePath(pkg, rel))

			expect(src).not.toContain("hasFst")
			expect(src).not.toContain("hasWofDb")
		})
	}

	test("the LIVE 2026-08-11 wire spelling hasWOFDb (WOF caps, lowercase b) normalizes — the four-day demo outage's pin", () => {
		const m = normalizeReleasesManifest({
			locale: "en-us",
			defaultVersion: "v9.1.0",
			releases: [entry({ hasFST: true, hasWOFDb: true })],
		})

		expect(m.releases[0]!.hasWOFDB).toBe(true)
	})
})

describe("fetchPairIndexManifest — the countries a pair-index generation holds come from the bucket (#2768)", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	})

	test("reads the generation's manifest from beside its binaries", async () => {
		const requested: string[] = []

		vi.stubGlobal("fetch", async (input: string | URL | Request) => {
			requested.push(String(input))

			return Response.json({ version: "2026-10-17", countries: ["gb", "nz", "us"] })
		})

		await expect(fetchPairIndexManifest("2026-10-17")).resolves.toEqual({
			version: "2026-10-17",
			countries: ["gb", "nz", "us"],
		})

		expect(requested).toEqual(["https://public.mailwoman.post/mailwoman/pair-index/2026-10-17/index.json"])
	})

	test("answers null with a warning when the bucket holds no manifest at the generation", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

		vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }))

		await expect(fetchPairIndexManifest("2026-10-17")).resolves.toBeNull()
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("pair-index/2026-10-17/index.json answered 404"))
	})

	test("answers null with a warning when the body is not a manifest", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

		vi.stubGlobal("fetch", async () => Response.json({ countries: "gb" }))

		await expect(fetchPairIndexManifest("2026-10-17")).resolves.toBeNull()
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("is not a {version, countries} document"))
	})
})
