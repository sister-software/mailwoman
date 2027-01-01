// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { createSymbolicLink, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePath } from "path-ts"
import { describe, expect, it } from "vitest"

import {
	addressLayerFiles,
	addressLayerManifestPath,
	type AddressLayerCountryManifest,
	describeAddressLayerFile,
	planAddressLayerRegions,
	readLatestAddressLayerManifest,
	readLatestAddressLayerManifests,
	writeAddressLayerManifest,
} from "#address/keys/layout"

describe("planAddressLayerRegions", () => {
	it("writes a country at or below the threshold as one file", () => {
		const counts = new Map<string | null, number>([
			["TW-TXG", 4_000_000],
			[null, 5_700_000],
		])

		expect(planAddressLayerRegions("TW", counts)).toEqual([{ region: "tw", subdivision: null, records: 9_700_000 }])
	})

	it("splits a country above the threshold per subdivision, with unassigned records in the country's file", () => {
		const counts = new Map<string | null, number>([
			["US-WI", 2_394_297],
			["US-TX", 12_089_941],
			[null, 488_379],
		])

		expect(planAddressLayerRegions("US", counts).map(({ region, records }) => `${region}:${records}`)).toEqual([
			"us:488379",
			"us-tx:12089941",
			"us-wi:2394297",
		])
	})

	it("takes the threshold as an option", () => {
		const counts = new Map<string | null, number>([["US-WI", 2_394_297]])

		expect(planAddressLayerRegions("US", counts, 1_000_000)[0]).toMatchObject({ region: "us-wi" })
	})
})

describe("writeAddressLayerManifest", () => {
	it("lists each region's files by relative path, size and SHA-256", async () => {
		await using dir = await temporaryDirectory("address-layout-")

		const files = addressLayerFiles(dir.path, "us-wi", "2026-11-07")

		await writeLocalTextFile("lookup", files.lookup)
		await writeLocalTextFile("detail", files.detail)

		const lookup = await describeAddressLayerFile(dir.path, files.lookup)

		expect(lookup).toEqual({
			path: "addresses/us-wi/2026-11-07/lookup.db",
			bytes: 6,
			sha256: sha256Hex("lookup"),
		})

		const path = await writeAddressLayerManifest(dir.path, {
			country: "US",
			version: "2026-11-07",
			splitRows: 1_000_000,
			regions: [
				{
					region: "us-wi",
					subdivision: "US-WI",
					records: 2,
					lookup,
					detail: await describeAddressLayerFile(dir.path, files.detail),
				},
			],
		})

		const written = await readLocalJSONFile<AddressLayerCountryManifest>(path)

		expect(written.regions[0]?.lookup.path).toBe("addresses/us-wi/2026-11-07/lookup.db")
	})
})

describe("address layer paths", () => {
	it("places each region's files and the country's manifest under a dated prefix", () => {
		const files = addressLayerFiles("/data", "us-wi", "2026-11-07")

		expect(files.lookup.toString()).toBe("/data/addresses/us-wi/2026-11-07/lookup.db")
		expect(files.detail.toString()).toBe("/data/addresses/us-wi/2026-11-07/detail.db")

		expect(addressLayerManifestPath("/data", "US", "2026-11-07").toString()).toBe(
			"/data/addresses/us/2026-11-07/manifest.json"
		)
	})

	it("discovers manifests inside symlinked country directories", async () => {
		await using source = await temporaryDirectory("address-layout-src-")
		await using overlay = await temporaryDirectory("address-layout-overlay-")

		const files = addressLayerFiles(source.path, "us-ia", "2026-11-21")

		await writeLocalTextFile("lookup", files.lookup)
		await writeLocalTextFile("detail", files.detail)

		await writeAddressLayerManifest(source.path, {
			country: "US",
			version: "2026-12-03",
			splitRows: 10_000_000,
			regions: [
				{
					region: "us-ia",
					subdivision: "US-IA",
					records: 1,
					lookup: await describeAddressLayerFile(source.path, files.lookup),
					detail: await describeAddressLayerFile(source.path, files.detail),
				},
			],
		})

		await createSymbolicLink(resolvePath(source.path, "addresses", "us"), resolvePath(overlay.path, "addresses", "us"))

		const single = await readLatestAddressLayerManifest(overlay.path, "US")
		const all = await readLatestAddressLayerManifests(overlay.path)

		expect(single?.country).toBe("US")
		expect(single?.version).toBe("2026-12-03")
		expect(all.map((m) => `${m.country}:${m.version}`)).toEqual(["US:2026-12-03"])
	})
})
