// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { Ancestrie, AncestrieBuilder } from "@mailwoman/ancestrie"
import { describe, expect, it } from "vitest"

import {
	type AutocompleteIndexManifest,
	autocompletePartitionOf,
	autocompleteTokens,
	PlaceAutocompleteIndex,
	type PlaceSuggestionPayload,
	suggestionDetail,
} from "#browser-runtime/autocomplete-index"

let ordinal = 0

/**
 * An entry with the place id in its payload and an ordinal as its trie id, as the build writes them.
 */
function entry(id: number, name: string, rank: number, payload: Omit<PlaceSuggestionPayload, "n" | "i">) {
	return {
		tokens: autocompleteTokens(name),
		id: ordinal++,
		parentIDs: [],
		rank,
		payload: { i: id, n: name, ...payload },
	}
}

/**
 * A trie for the `l` partition: two Londons, Londonderry and Long Beach.
 */
function londonTrie(): Ancestrie {
	const builder = new AncestrieBuilder()

	builder.add(
		entry(101_750_367, "London", 6.94, { t: "locality", c: "GB", y: 51.51, x: -0.1, p: "England, United Kingdom" })
	)

	builder.add(
		entry(8_887_748_781_345, "London", 5.63, { t: "locality", c: "CA", y: 42.98, x: -81.25, p: "Ontario, Canada" })
	)

	builder.add(
		entry(101_750_369, "Londonderry", 4.1, {
			t: "locality",
			c: "GB",
			y: 54.99,
			x: -7.31,
			p: "Northern Ireland, United Kingdom",
		})
	)

	builder.add(
		entry(85_923_517, "Long Beach", 5.65, {
			t: "locality",
			c: "US",
			y: 33.77,
			x: -118.19,
			p: "California, United States",
		})
	)

	return Ancestrie.from(builder.seal())
}

const manifest: AutocompleteIndexManifest = {
	version: "test",
	floor: 20_000,
	entries: 4,
	files: { l: { entries: 4, bytes: 0 } },
}

describe("autocomplete index", () => {
	it("tokens are the shared fold split on spaces, so a query and an entry agree on what a token is", () => {
		expect(autocompleteTokens("Little Britain")).toEqual(["little", "britain"])
		expect(autocompleteTokens("  Köln ")).toEqual(["koln"])
		expect(autocompleteTokens("")).toEqual([])
	})

	it("partitions file Latin letters individually, digits under '0', and non-Latin scripts into balanced buckets", () => {
		expect(autocompletePartitionOf("london")).toBe("l")
		expect(autocompletePartitionOf("1600")).toBe("0")
		expect(autocompletePartitionOf("東京")).toBe(`han-${"東".codePointAt(0)! % 8}`)
		expect(autocompletePartitionOf("москва")).toBe("cyrillic")
		expect(autocompletePartitionOf("القاهرة")).toBe("arabic")
		expect(autocompletePartitionOf("とうきょう")).toBe("kana")
		expect(autocompletePartitionOf("서울")).toBe("hangul")
		expect(autocompletePartitionOf("")).toBe("_")
	})

	it("query supports viewport near bias and bounded partition LRU eviction", async () => {
		const index = new PlaceAutocompleteIndex(
			async () => manifest,
			async () => londonTrie(),
			{ maxPartitions: 1 }
		)

		const nearCanada = await index.query("London", 2, { near: { lat: 43, lon: -81 }, zoom: 10 })

		expect(nearCanada[0]?.country).toBe("CA")
	})

	it("query loads the first token's partition once and answers places strongest first, one per id", async () => {
		const loads: string[] = []

		const index = new PlaceAutocompleteIndex(
			async () => manifest,
			async (partition) => {
				loads.push(partition)

				return londonTrie()
			}
		)

		const first = await index.query("londo", 3)

		expect(first.map((hit) => [hit.name, hit.country])).toEqual([
			["London", "GB"],
			["London", "CA"],
			["Londonderry", "GB"],
		])

		expect(first[0]).toMatchObject({ id: 101_750_367, placetype: "locality", latitude: 51.51, longitude: -0.1 })
		expect(suggestionDetail(first[0]!)).toBe("locality · England, United Kingdom")
		expect(suggestionDetail({ ...first[0]!, parents: "" })).toBe("locality · GB")
		expect(suggestionDetail({ ...first[0]!, parents: "", placetype: "country" })).toBe("country")

		const second = await index.query("Long B", 3)

		expect(second.map((hit) => hit.name)).toEqual(["Long Beach"])
		expect(loads).toEqual(["l"])
	})

	it("query answers an empty list for a partition the generation holds no file for, without a load", async () => {
		const loads: string[] = []

		const index = new PlaceAutocompleteIndex(
			async () => manifest,
			async (partition) => {
				loads.push(partition)

				return londonTrie()
			}
		)

		await expect(index.query("Paris")).resolves.toEqual([])
		await expect(index.query("   ")).resolves.toEqual([])
		expect(loads).toEqual([])
	})

	it("query reads the manifest and a partition again after a read that rejected", async () => {
		let manifestReads = 0
		let partitionReads = 0

		const index = new PlaceAutocompleteIndex(
			async () => {
				manifestReads++

				if (manifestReads === 1) throw new Error("manifest dropped")

				return manifest
			},
			async () => {
				partitionReads++

				if (partitionReads === 1) throw new Error("partition dropped")

				return londonTrie()
			}
		)

		await expect(index.query("londo", 1)).rejects.toThrow("manifest dropped")
		await expect(index.query("londo", 1)).rejects.toThrow("partition dropped")

		const answered = await index.query("londo", 1)

		expect(answered.map((hit) => hit.name)).toEqual(["London"])
		expect([manifestReads, partitionReads]).toEqual([2, 2])
	})
})
