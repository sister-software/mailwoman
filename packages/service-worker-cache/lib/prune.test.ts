// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { isPruneMessage, PRUNE_MESSAGE_TYPE, pruneOtherVersions } from "#prune"

import { MemoryCacheStorage } from "../test/memory-cache.ts"

describe("isPruneMessage", () => {
	test("accepts only a prune message with a string version", () => {
		expect(isPruneMessage({ type: PRUNE_MESSAGE_TYPE, keepVersion: "10.8.0" })).toBe(true)

		expect(
			isPruneMessage({ type: PRUNE_MESSAGE_TYPE, keepVersion: "10.8.0", keepDatedVersions: ["2026-12-01d"] })
		).toBe(true)

		expect(isPruneMessage({ type: PRUNE_MESSAGE_TYPE, keepVersion: "10.8.0", keepDatedVersions: [123] })).toBe(false)
		expect(isPruneMessage({ type: PRUNE_MESSAGE_TYPE, keepVersion: 10 })).toBe(false)
		expect(isPruneMessage({ type: "other", keepVersion: "10.8.0" })).toBe(false)
		expect(isPruneMessage(null)).toBe(false)
		expect(isPruneMessage("prune")).toBe(false)
	})
})

describe("pruneOtherVersions", () => {
	test("deletes the entries of other releases and keeps files outside any release", async () => {
		const cache = await new MemoryCacheStorage().open("assets")

		for (const url of [
			"https://public.example.test/mailwoman/en-us/v10.8.0/model.onnx",
			"https://public.example.test/mailwoman/en-us/v10.7.0/model.onnx",
			"https://public.example.test/mailwoman/en-us/v10.7.0/fst-en-us.bin",
			"https://public.example.test/mailwoman/en-us/v10.8.0-rc.1/model.onnx",
			"https://public.example.test/mailwoman/gazetteer/2026-08-25b/candidate.db?mwrange=0-65535",
			"https://public.example.test/undersea/gebco-2026-11-02/v2/undersea-features.geojson",
		]) {
			await cache.put(url, new Response("bytes"))
		}

		await expect(pruneOtherVersions(cache, "v10.8.0")).resolves.toBe(3)

		expect((await cache.keys()).map((request) => request.url)).toEqual([
			"https://public.example.test/mailwoman/en-us/v10.8.0/model.onnx",
			"https://public.example.test/mailwoman/gazetteer/2026-08-25b/candidate.db?mwrange=0-65535",
			"https://public.example.test/undersea/gebco-2026-11-02/v2/undersea-features.geojson",
		])
	})

	test("deletes superseded dated database paths alongside semver release segments", async () => {
		const cache = await new MemoryCacheStorage().open("ranges")

		for (const url of [
			"https://public.example.test/mailwoman/en-us/v12.2.0/embeddings.rows?mwrange=32-287",
			"https://public.example.test/mailwoman/en-us/v12.1.0/embeddings.rows?mwrange=32-287",
			"https://public.example.test/mailwoman/gazetteer/2026-12-01d/candidate.db?mwrange=0-65535",
			"https://public.example.test/mailwoman/gazetteer/2026-08-25b/candidate.db?mwrange=0-65535",
			"https://public.example.test/mailwoman/polygons/2026-11-25a/wof-polygons.db?mwrange=0-65535",
			"https://public.example.test/mailwoman/polygons/2026-10-01/wof-polygons.db?mwrange=0-65535",
			"https://public.example.test/mailwoman/street/us/ca/2026-10-02/interp.db?mwrange=0-65535",
			"https://public.example.test/mailwoman/street/us/ca/2026-06-01/interp.db?mwrange=0-65535",
			"https://public.example.test/mailwoman/street/fr/2026-07-10/situs.db?mwrange=0-65535",
			"https://public.example.test/mailwoman/street/fr/2026-05-01/situs.db?mwrange=0-65535",
			"https://public.example.test/undersea/gebco-2026-11-02/v2/undersea-features.geojson",
		]) {
			await cache.put(url, new Response("bytes"))
		}

		const keptDates = ["2026-12-01d", "2026-11-25a", "2026-10-02", "2026-07-10"]

		await expect(pruneOtherVersions(cache, "v12.2.0", keptDates)).resolves.toBe(5)

		expect((await cache.keys()).map((request) => request.url)).toEqual([
			"https://public.example.test/mailwoman/en-us/v12.2.0/embeddings.rows?mwrange=32-287",
			"https://public.example.test/mailwoman/gazetteer/2026-12-01d/candidate.db?mwrange=0-65535",
			"https://public.example.test/mailwoman/polygons/2026-11-25a/wof-polygons.db?mwrange=0-65535",
			"https://public.example.test/mailwoman/street/us/ca/2026-10-02/interp.db?mwrange=0-65535",
			"https://public.example.test/mailwoman/street/fr/2026-07-10/situs.db?mwrange=0-65535",
			"https://public.example.test/undersea/gebco-2026-11-02/v2/undersea-features.geojson",
		])
	})
})
