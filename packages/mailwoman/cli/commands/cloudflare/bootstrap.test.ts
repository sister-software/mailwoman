// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { PublicBucketUpload } from "@mailwoman/gazetteer/tools/publish/public-bucket"
import { describe, expect, test } from "vitest"

import { filterUploadsForProfile, formatByteTotal, runCloudflareSmokeReceipt } from "./bootstrap.tsx"

function fakeUpload(relativePath: string, size: number): PublicBucketUpload {
	return {
		file: `/tmp/${relativePath}`,
		relativePath,
		key: `mailwoman/${relativePath}`,
		size,
		contentType: "application/octet-stream",
		cacheControl: "public, max-age=604800, immutable",
		contentEncoding: null,
	}
}

describe("mailwoman cloudflare bootstrap helpers", () => {
	test("filters staged uploads cleanly per replica profile", () => {
		const staged = [
			fakeUpload("en-us/releases.json", 1024),
			fakeUpload("en-us/11.5.0/model.mwn1", 20 * 1024 * 1024),
			fakeUpload("gazetteer/2026-12-11a/candidate.db", 5_400_000_000),
			fakeUpload("polygons/2026-11-25a/wof-polygons.db", 800_000_000),
			fakeUpload("osm-planet/2026-10-26/poi-osm.db", 2_000_000_000),
			fakeUpload("tiles/planet.v4.pmtiles", 10_000_000_000),
		]

		expect(filterUploadsForProfile(staged, "parse-only").map((u) => u.relativePath)).toEqual([
			"en-us/releases.json",
			"en-us/11.5.0/model.mwn1",
		])

		expect(filterUploadsForProfile(staged, "geocoder").map((u) => u.relativePath)).toEqual([
			"en-us/releases.json",
			"en-us/11.5.0/model.mwn1",
			"gazetteer/2026-12-11a/candidate.db",
			"polygons/2026-11-25a/wof-polygons.db",
		])

		expect(filterUploadsForProfile(staged, "full")).toHaveLength(6)
	})

	test("formats byte totals in B, MiB, and GiB", () => {
		expect(formatByteTotal(512)).toBe("512 B")
		expect(formatByteTotal(50 * 1024 * 1024)).toBe("50.0 MiB")
		expect(formatByteTotal(6 * 1024 * 1024 * 1024)).toBe("6.00 GiB")
	})

	test("runCloudflareSmokeReceipt checks /health and /parse", async () => {
		const urls: string[] = []

		const receipt = await runCloudflareSmokeReceipt("https://api.example.com/", async (input) => {
			urls.push(String(input))

			return Response.json({ ok: true }, { status: 200 })
		})

		expect(receipt).toEqual({ ok: true, healthStatus: 200, parseStatus: 200 })
		expect(urls).toEqual(["https://api.example.com/health", "https://api.example.com/parse"])
	})
})
