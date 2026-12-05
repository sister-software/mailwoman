// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { env, exports } from "cloudflare:workers"
import { ADDRESS_LAYER_VERSIONS } from "mailwoman/browser-runtime/resources"
import { beforeAll, describe, expect, test } from "vitest"

import { addressLayerManifestKey, addressLayerObjectKey } from "#address-points"

const bytes = (base64: string) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
const US_VERSION = ADDRESS_LAYER_VERSIONS["US"]!
const LOOKUP_PATH = `addresses/us-wi/${US_VERSION}/lookup.db`
const DETAIL_PATH = `addresses/us-wi/${US_VERSION}/detail.db`

beforeAll(async () => {
	const manifest = {
		country: "US",
		version: US_VERSION,
		splitRows: 10_000_000,
		regions: [
			{
				region: "us-wi",
				subdivision: "US-WI",
				records: 3,
				lookup: { path: LOOKUP_PATH, bytes: 0, sha256: "test" },
				detail: { path: DETAIL_PATH, bytes: 0, sha256: "test" },
				bbox: { minLat: 42.49, maxLat: 47.08, minLon: -92.89, maxLon: -86.25 },
			},
		],
	}

	await env.PUBLIC_BUCKET.put(addressLayerManifestKey("US", US_VERSION), stringifyJSON(manifest))
	await env.PUBLIC_BUCKET.put(addressLayerObjectKey(LOOKUP_PATH), bytes(env.ADDRESS_LOOKUP_FIXTURE_BASE64))
	await env.PUBLIC_BUCKET.put(addressLayerObjectKey(DETAIL_PATH), bytes(env.ADDRESS_DETAIL_FIXTURE_BASE64))
})

describe("GazetteerWorker.findAddressPoint over R2Database", () => {
	test("answers identically to Node DatabaseClient on the same address-layer fixture", async () => {
		const expected = parseJSONStrict<unknown[]>(env.ADDRESS_EXPECTED_JSON)

		const queries = [
			{
				country: "US",
				subdivision: "US-WI",
				street: "11th Avenue",
				number: "1140",
				postcode: "54304",
				locality: "Green Bay",
				near: { lat: 44.504, lon: -88.046 },
				bbox: null,
			},
			{
				country: "US",
				subdivision: "US-WI",
				street: "11th Ave",
				number: "1140A",
				postcode: "54304",
				bbox: null,
			},
			{
				country: "US",
				subdivision: null,
				street: "Blanchard Street",
				number: "6840",
				locality: "Wauwatosa",
				// Selects us-wi from manifest bbox when no subdivision is given.
				near: { lat: 43.05, lon: -88 },
				bbox: null,
			},
		]

		for (let i = 0; i < queries.length; i++) {
			const actual = await exports.default.findAddressPoint(queries[i]!)

			expect(actual).toEqual(expected[i])
		}

		// Returns null for an uncovered region or country with no manifest.
		await expect(
			exports.default.findAddressPoint({
				country: "US",
				subdivision: "US-TX",
				street: "Congress Ave",
				number: "100",
				bbox: null,
			})
		).resolves.toBeNull()

		await expect(
			exports.default.findAddressPoint({
				country: "ZZ",
				street: "Main St",
				number: "1",
				bbox: null,
			})
		).resolves.toBeNull()
	})
})
