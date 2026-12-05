// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Pair-index asset URL construction.
 *
 *   The pair-index objects hold `immutable` Cache-Control, so a CDN keeps serving
 *   whatever bytes a URL first returned.
 *   Each generation therefore lives under its own `pair-index/<PAIR_INDEX_VERSION>/`
 *   segment, and the site reads the version constant.
 *   These tests pin that scheme.
 */

import { describe, expect, test } from "vitest"

import { postcodeAnchorFilesOf, postcodePrefixFilesOf } from "#browser-runtime/manifest"
import {
	ADDRESS_LAYER_VERSIONS,
	addressLayerFileURL,
	addressLayerManifestURL,
	addressLayerVersionForCountry,
	assetURL,
	neuralClassifierLoadURLs,
	OSM_RELEASE,
	osmPlacesDatabaseKey,
	osmPOIDatabaseKey,
	osmReleaseManifestURL,
	osmStreetTableKey,
	PAIR_INDEX_VERSION,
	pairIndexBaseURL,
	pairIndexManifestURL,
	pairIndexURLs,
	streetExtractURL,
	US_SITUS_EXTRACT_VERSION,
	usSitusRemotePath,
} from "#browser-runtime/resources"

describe("pair-index URL construction", () => {
	test("a versioned base carries the generation segment", () => {
		expect(pairIndexBaseURL("2026-10-17")).toBe("https://public.mailwoman.post/mailwoman/pair-index/2026-10-17")
	})

	test("every country the generation's manifest lists gets a binary URL under the base", () => {
		expect(pairIndexURLs(pairIndexBaseURL("2026-10-17"), ["gb", "nz", "us"])).toEqual([
			"https://public.mailwoman.post/mailwoman/pair-index/2026-10-17/pair-index-gb.bin",
			"https://public.mailwoman.post/mailwoman/pair-index/2026-10-17/pair-index-nz.bin",
			"https://public.mailwoman.post/mailwoman/pair-index/2026-10-17/pair-index-us.bin",
		])
	})

	test("an empty manifest requests no binary", () => {
		expect(pairIndexURLs(pairIndexBaseURL("2026-10-17"), [])).toEqual([])
	})

	test("the manifest sits beside the binaries under the generation", () => {
		expect(pairIndexManifestURL(pairIndexBaseURL("2026-10-17"))).toBe(
			"https://public.mailwoman.post/mailwoman/pair-index/2026-10-17/index.json"
		)
	})

	test("a trailing slash on the base does not double up", () => {
		expect(pairIndexURLs("https://x/pair-index/v1/", ["gb"])[0]).toBe("https://x/pair-index/v1/pair-index-gb.bin")
		expect(pairIndexManifestURL("https://x/pair-index/v1/")).toBe("https://x/pair-index/v1/index.json")
	})
})

describe("neuralClassifierLoadURLs — one configuration for the primary and comparison loads", () => {
	test("requests every pair index the generation's manifest lists, from the versioned base", () => {
		const urls = neuralClassifierLoadURLs("en-US", "v1", { postcodeAnchors: [], pairIndexCountries: ["gb", "us"] })

		expect(urls.pairIndexURLs).toEqual(pairIndexURLs(pairIndexBaseURL(PAIR_INDEX_VERSION), ["gb", "us"]))
		expect(urls.postcodeBinaryURLs).toEqual([])
	})

	test("substitutes postcode-gb-sectors.bin for postcode-gb.bin by default and allows opting out", () => {
		const defaultURLs = neuralClassifierLoadURLs("en-US", "v1", {
			postcodeAnchors: ["postcode-gb.bin"],
			pairIndexCountries: [],
		})

		expect(defaultURLs.postcodeBinaryURLs).toEqual([assetURL("en-US", "v1", "postcode-gb-sectors.bin")])
		expect(defaultURLs.postcodePrefixURLs).toEqual([])

		const fullURLs = neuralClassifierLoadURLs("en-US", "v1", {
			postcodeAnchors: ["postcode-gb.bin"],
			pairIndexCountries: [],
			preferGBSectorPostcodes: false,
		})

		expect(fullURLs.postcodeBinaryURLs).toEqual([assetURL("en-US", "v1", "postcode-gb.bin")])
	})

	test("requests each postcode-prefix index the release lists, from the release directory", () => {
		const urls = neuralClassifierLoadURLs("en-US", "v1", {
			postcodeAnchors: [],
			pairIndexCountries: [],
			postcodePrefixes: ["postcode-prefix-us.bin"],
		})

		expect(urls.postcodePrefixURLs).toEqual([assetURL("en-US", "v1", "postcode-prefix-us.bin")])
	})

	test("defaults byte-stem releases to model.mwn1 without tokenizerURL, and includes tokenizerURL only for SentencePiece", () => {
		const byteStem = neuralClassifierLoadURLs("en-us", "v12.2.0", {
			postcodeAnchors: ["postcode-us.bin", "postcode-gb.bin"],
			pairIndexCountries: ["gb"],
			encoder: "byte-stem",
		})

		const sentencePiece = neuralClassifierLoadURLs("en-us", "v11.2.0", {
			postcodeAnchors: [],
			pairIndexCountries: [],
			encoder: "sentencepiece",
		})

		expect(byteStem.tokenizerURL).toBeUndefined()
		expect(byteStem.modelURL).toBe(assetURL("en-us", "v12.2.0", "model.mwn1"))
		expect(byteStem.packedModelURL).toBe(assetURL("en-us", "v12.2.0", "model.mwn1"))

		expect(byteStem.postcodeBinaryURLs).toEqual([
			assetURL("en-us", "v12.2.0", "postcode-us.bin"),
			assetURL("en-us", "v12.2.0", "postcode-gb-sectors.bin"),
		])

		expect(sentencePiece.tokenizerURL).toBe(assetURL("en-us", "v11.2.0", "tokenizer.model"))
		expect(sentencePiece.modelURL).toBe(assetURL("en-us", "v11.2.0", "model.onnx"))
		expect(sentencePiece.packedModelURL).toBeUndefined()
	})
})

describe("postcodePrefixFilesOf", () => {
	test("lists the release's indexes and none for an entry published before the field", () => {
		expect(postcodePrefixFilesOf({ postcodePrefixes: ["postcode-prefix-us.bin"] })).toEqual(["postcode-prefix-us.bin"])
		expect(postcodePrefixFilesOf({})).toEqual([])
		expect(postcodePrefixFilesOf(null)).toEqual([])
	})
})

describe("postcodeAnchorFilesOf", () => {
	test("reads the entry's list", () => {
		expect(postcodeAnchorFilesOf({ hasAnchor: true, postcodeAnchors: ["postcode-gb.bin"] })).toEqual([
			"postcode-gb.bin",
		])
	})

	test("reads an entry without a list as the files those releases shipped", () => {
		expect(postcodeAnchorFilesOf({ hasAnchor: true })).toEqual([
			"postcode-us.bin",
			"postcode-de.bin",
			"postcode-fr.bin",
		])

		expect(postcodeAnchorFilesOf({ hasAnchor: false })).toEqual([])
		expect(postcodeAnchorFilesOf(null)).toEqual([])
	})
})

describe("OSM_RELEASE key derivation and US situs dated prefix", () => {
	test("derives places, street, and manifest keys from one OSM_RELEASE planet date", () => {
		expect(OSM_RELEASE).toBe("2026-10-26")
		expect(osmPlacesDatabaseKey()).toBe("osm-places/planet-2026-10-26/places-osm.db")
		expect(osmStreetTableKey()).toBe("osm-planet/2026-10-26/street/streets.db")
		expect(osmPOIDatabaseKey()).toBe("osm-planet/2026-10-26/poi/poi-osm.db")
		expect(osmPlacesDatabaseKey("2026-12-04")).toBe("osm-places/planet-2026-12-04/places-osm.db")
		expect(osmStreetTableKey("2026-12-04", "gb")).toBe("osm-planet/2026-12-04/street/gb/streets.db")
		expect(osmStreetTableKey("2026-12-04")).toBe("osm-planet/2026-12-04/street/streets.db")
		expect(osmPOIDatabaseKey("2026-12-04")).toBe("osm-planet/2026-12-04/poi/poi-osm.db")

		expect(osmReleaseManifestURL("2026-12-04")).toBe(
			"https://public.mailwoman.post/mailwoman/osm-planet/2026-12-04/release.json"
		)
	})

	test("keeps legacy undated US situs paths by default and formats dated paths when a version is set", () => {
		expect(US_SITUS_EXTRACT_VERSION).toBeNull()
		expect(usSitusRemotePath("dc")).toBe("street/us/dc/situs.db")
		expect(usSitusRemotePath("dc", "2026-12-04")).toBe("street/us/2026-12-04/dc/situs.db")
		expect(streetExtractURL("dc", "situs")).toBe("https://public.mailwoman.post/mailwoman/street/us/dc/situs.db")

		expect(streetExtractURL("dc", "situs", { usSitusVersion: "2026-12-04" })).toBe(
			"https://public.mailwoman.post/mailwoman/street/us/2026-12-04/dc/situs.db"
		)

		expect(() => usSitusRemotePath("dc", "bad/version")).toThrow(/invalid version segment/)
	})

	test("formats address-layer manifest and region file URLs from pinned versions", () => {
		expect(ADDRESS_LAYER_VERSIONS["US"]).toBe("2026-12-03")
		expect(addressLayerVersionForCountry("us")).toBe("2026-12-03")
		expect(addressLayerVersionForCountry("ZZ")).toBeNull()

		expect(addressLayerManifestURL("US", "2026-12-03")).toBe(
			"https://public.mailwoman.post/mailwoman/addresses/us/2026-12-03/manifest.json"
		)

		expect(addressLayerFileURL("addresses/us-wi/2026-12-03/lookup.db")).toBe(
			"https://public.mailwoman.post/mailwoman/addresses/us-wi/2026-12-03/lookup.db"
		)
	})
})
