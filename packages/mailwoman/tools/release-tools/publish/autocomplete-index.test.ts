// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { Ancestrie } from "@mailwoman/ancestrie"
import { type AutocompleteIndexManifest, PlaceAutocompleteIndex } from "@mailwoman/browser-runtime/autocomplete-index"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { afterAll, describe, expect, it } from "vitest"

import {
	autocompleteEntry,
	type AutocompletePlace,
	groupPlacesByPartition,
	parentChain,
	writeAutocompleteIndex,
} from "#tools/release-tools/publish/autocomplete-index"

const root = await temporaryDirectory("mw-autocomplete-index-")

afterAll(() => root[Symbol.asyncDispose]())

function place(
	overrides: Partial<AutocompletePlace> & Pick<AutocompletePlace, "sprID" | "name" | "nameKey">
): AutocompletePlace {
	return {
		placetype: "locality",
		country: "GB",
		latitude: 51.5,
		longitude: -0.1,
		negRank: -5,
		parents: ["England", "United Kingdom"],
		...overrides,
	}
}

const PLACES: AutocompletePlace[] = [
	place({ sprID: 101_750_367, name: "London", nameKey: "london", negRank: -6.94 }),
	place({
		sprID: 85_633_159,
		name: "United Kingdom",
		nameKey: "united kingdom",
		placetype: "country",
		negRank: -9,
		parents: [],
	}),
	place({
		sprID: 102_063_715,
		name: "Köln",
		nameKey: "koln",
		country: "DE",
		negRank: -6.4,
		parents: ["Nordrhein-Westfalen", "Deutschland"],
	}),
	place({
		sprID: 1,
		name: "Tokyo",
		nameKey: "tokyo",
		country: "JP",
		negRank: -7,
		parents: ["Japan"],
		aliases: [{ nameKey: "東京", display: "東京" }],
	}),
]

describe("autocomplete index build", () => {
	it("parentChain keeps the region and country, adds the locality below one, and drops boroughs and counties", () => {
		const london = [
			{ name: "Kingston upon Thames", placetype: "borough" },
			{ name: "Croydon", placetype: "borough" },
			{ name: "Greater London", placetype: "region" },
			{ name: "England", placetype: "macroregion" },
			{ name: "United Kingdom", placetype: "country" },
		]

		expect(parentChain("locality", london)).toEqual(["Greater London", "England", "United Kingdom"])

		const camden = [
			{ name: "London", placetype: "locality" },
			{ name: "Camden", placetype: "borough" },
			...london.slice(2),
		]

		expect(parentChain("neighbourhood", camden)).toEqual(["London", "Greater London", "England", "United Kingdom"])
		expect(parentChain("locality", camden)).toEqual(["Greater London", "England", "United Kingdom"])

		const ontario = [
			{ name: "London", placetype: "county" },
			{ name: "Ontario", placetype: "region" },
			{ name: "Canada", placetype: "country" },
		]

		expect(parentChain("locality", ontario)).toEqual(["Ontario", "Canada"])
		expect(parentChain("country", [])).toEqual([])
	})

	it("autocompleteEntry keys the place by its folded tokens, negates the rank and packs the payload", () => {
		const entry = autocompleteEntry(PLACES[0]!, 7)

		expect(entry).toEqual({
			tokens: ["london"],
			id: 7,
			parentIDs: [],
			rank: 6.94,
			payload: { i: 101_750_367, n: "London", t: "locality", c: "GB", y: 51.5, x: -0.1, p: "England, United Kingdom" },
		})

		expect(autocompleteEntry(place({ sprID: 2, name: "", nameKey: "" }), 0)).toBeNull()
	})

	it("groupPlacesByPartition groups by primary and alias partitions in partition order", () => {
		const groups = groupPlacesByPartition(PLACES)
		const tokyoHan = `han-${"東".codePointAt(0)! % 8}`

		expect([...groups.keys()]).toEqual([tokyoHan, "k", "l", "t", "u"])
		expect(groups.get("u")!.map((entry) => entry.name)).toEqual(["United Kingdom"])
		expect(groups.get(tokyoHan)!.map((entry) => entry.name)).toEqual(["Tokyo"])
	})

	it("writeAutocompleteIndex writes one trie per partition and a manifest the client reads back", async () => {
		const manifest = await writeAutocompleteIndex(PLACES, { outDir: root.path, version: "test-gen", floor: 5000 })
		const tokyoHan = `han-${"東".codePointAt(0)! % 8}`

		expect(manifest.version).toBe("test-gen")
		expect(manifest.entries).toBe(5)
		expect(Object.keys(manifest.files)).toEqual([tokyoHan, "k", "l", "t", "u"])
		expect(manifest.files["l"]!.entries).toBe(1)
		expect(manifest.files["l"]!.bytes).toBeGreaterThan(0)

		const onDisk = await readLocalJSONFile<AutocompleteIndexManifest>(
			root.path("autocomplete", "test-gen", "index.json")
		)

		expect(onDisk).toEqual(manifest)

		const index = new PlaceAutocompleteIndex(
			async () => onDisk,
			async (partition) =>
				Ancestrie.from(await readLocalBuffer(root.path("autocomplete", "test-gen", `${partition}.anct`)))
		)

		expect((await index.query("Lon")).map((hit) => hit.name)).toEqual(["London"])

		expect((await index.query("Köln"))[0]).toMatchObject({
			name: "Köln",
			country: "DE",
			parents: "Nordrhein-Westfalen, Deutschland",
		})

		expect((await index.query("東"))[0]).toMatchObject({ name: "Tokyo", country: "JP", matchedAlias: "東京" })
		expect((await index.query("Tok"))[0]).toMatchObject({ name: "Tokyo", country: "JP" })
		await expect(index.query("Paris")).resolves.toEqual([])
	})
})
