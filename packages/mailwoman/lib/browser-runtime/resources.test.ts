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

import {
	postcodeCompactAnchorsOf,
	fstFilesOf,
	postcodeAnchorFilesOf,
	postcodePrefixFilesOf,
} from "#browser-runtime/manifest"
import {
	addressLayerFileURL,
	addressLayerIndexURL,
	addressLayerManifestURL,
	assetURL,
	interpolationFileURL,
	interpolationIndexURL,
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

	test("substitutes compact postcode siblings declared in postcodeAnchorsCompact by default and allows opting out", () => {
		const compactMap = {
			"postcode-gb.bin": "postcode-gb-sectors.bin",
			"postcode-nl.bin": "postcode-nl-compact.bin",
		}

		const defaultURLs = neuralClassifierLoadURLs("global", "v1", {
			postcodeAnchors: ["postcode-gb.bin", "postcode-nl.bin", "postcode-us.bin"],
			postcodeAnchorsCompact: compactMap,
			pairIndexCountries: [],
		})

		expect(defaultURLs.postcodeBinaryURLs).toEqual([
			assetURL("global", "v1", "postcode-gb-sectors.bin"),
			assetURL("global", "v1", "postcode-nl-compact.bin"),
			assetURL("global", "v1", "postcode-us.bin"),
		])

		expect(defaultURLs.postcodePrefixURLs).toEqual([])

		const fullURLs = neuralClassifierLoadURLs("global", "v1", {
			postcodeAnchors: ["postcode-gb.bin", "postcode-nl.bin"],
			postcodeAnchorsCompact: compactMap,
			pairIndexCountries: [],
			preferCompactPostcodes: false,
		})

		expect(fullURLs.postcodeBinaryURLs).toEqual([
			assetURL("global", "v1", "postcode-gb.bin"),
			assetURL("global", "v1", "postcode-nl.bin"),
		])
	})

	test("requests each postcode-prefix index the release lists, from the release directory", () => {
		const urls = neuralClassifierLoadURLs("global", "v1", {
			postcodeAnchors: [],
			pairIndexCountries: [],
			postcodePrefixes: ["postcode-prefix-us.bin"],
		})

		expect(urls.postcodePrefixURLs).toEqual([assetURL("global", "v1", "postcode-prefix-us.bin")])
	})

	test("defaults byte-stem releases to model.mwn1 without tokenizerURL, and includes tokenizerURL only for SentencePiece", () => {
		const byteStem = neuralClassifierLoadURLs("global", "v12.2.0", {
			postcodeAnchors: ["postcode-us.bin", "postcode-gb.bin"],
			postcodeAnchorsCompact: { "postcode-gb.bin": "postcode-gb-sectors.bin" },
			pairIndexCountries: ["gb"],
			encoder: "byte-stem",
		})

		const sentencePiece = neuralClassifierLoadURLs("en-us", "v11.2.0", {
			postcodeAnchors: [],
			pairIndexCountries: [],
			encoder: "sentencepiece",
		})

		expect(byteStem.tokenizerURL).toBeUndefined()
		expect(byteStem.modelURL).toBe(assetURL("global", "v12.2.0", "model.mwn1"))
		expect(byteStem.packedModelURL).toBe(assetURL("global", "v12.2.0", "model.mwn1"))

		expect(byteStem.postcodeBinaryURLs).toEqual([
			assetURL("global", "v12.2.0", "postcode-us.bin"),
			assetURL("global", "v12.2.0", "postcode-gb-sectors.bin"),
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

describe("postcodeAnchorFilesOf, postcodeCompactAnchorsOf, and fstFilesOf", () => {
	test("reads explicit lists and discovers anchors, compact siblings, and FST filenames from artifacts", () => {
		const sha256 = "0".repeat(64)

		expect(postcodeAnchorFilesOf({ hasAnchor: true, postcodeAnchors: ["postcode-gb.bin"] })).toEqual([
			"postcode-gb.bin",
		])

		expect(
			postcodeAnchorFilesOf({
				hasAnchor: true,
				artifacts: {
					"postcode-fr.bin": { bytes: 1, sha256 },
					"postcode-gb-sectors.bin": { bytes: 1, sha256 },
					"postcode-us.bin": { bytes: 1, sha256 },
				},
			})
		).toEqual(["postcode-fr.bin", "postcode-us.bin"])

		expect(postcodeAnchorFilesOf({ hasAnchor: true })).toEqual([])
		expect(postcodeAnchorFilesOf({ hasAnchor: false })).toEqual([])
		expect(postcodeAnchorFilesOf(null)).toEqual([])

		expect(
			postcodeCompactAnchorsOf({
				artifacts: {
					"postcode-gb-sectors.bin": { bytes: 1, sha256 },
					"postcode-nl-compact.bin": { bytes: 1, sha256 },
				},
			})
		).toEqual({
			"postcode-gb.bin": "postcode-gb-sectors.bin",
			"postcode-nl.bin": "postcode-nl-compact.bin",
		})

		expect(
			fstFilesOf({
				artifacts: {
					"fst-global.bin": { bytes: 1, sha256 },
					"fst-global-slim.bin": { bytes: 1, sha256 },
					"fst-street-morphology.bin": { bytes: 1, sha256 },
				},
			})
		).toEqual({ slim: "fst-global-slim.bin", full: "fst-global.bin" })
	})
})

describe("OSM_RELEASE key derivation and catalog-driven layer URLs", () => {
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

	test("formats address-layer and interpolation catalog, manifest, and file URLs", () => {
		expect(addressLayerIndexURL()).toBe("https://public.mailwoman.post/mailwoman/addresses/index.json")

		expect(addressLayerManifestURL("US", "2026-12-03")).toBe(
			"https://public.mailwoman.post/mailwoman/addresses/us/2026-12-03/manifest.json"
		)

		expect(addressLayerFileURL("addresses/us-wi/2026-12-03/lookup.db")).toBe(
			"https://public.mailwoman.post/mailwoman/addresses/us-wi/2026-12-03/lookup.db"
		)

		expect(interpolationIndexURL()).toBe("https://public.mailwoman.post/mailwoman/interpolation/index.json")

		expect(interpolationFileURL("interpolation/ca-on/2026-12-10/interp.db")).toBe(
			"https://public.mailwoman.post/mailwoman/interpolation/ca-on/2026-12-10/interp.db"
		)
	})
})
