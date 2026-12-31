// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { geonamesPlaceID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { describe, expect, test } from "vitest"

import type { PlaceAttrs, StageRow } from "#candidate/place-attrs"
import { stagePostalIslandRegions } from "#candidate/postal-islands"

describe("stagePostalIslandRegions", () => {
	test("stages Grand Cayman, Cayman Brac, and Little Cayman when KY country is present", () => {
		const attrs = new Map<number, PlaceAttrs>([
			[
				9_000_003_580_718,
				{
					cid: 0,
					rid: 0,
					ptid: 1,
					name: "Cayman Islands",
					lat: 19.5,
					lon: -80.66667,
					mnLat: 19.26,
					mnLon: -81.43,
					mxLat: 19.76,
					mxLon: -79.72,
					pop: 65_000,
					neg: -4.8,
					pkey: "cayman islands",
					imp: null,
				},
			],
		])

		const stagedRows: Array<{ key: string; sid: number; isPrimary: number; name: string }> = []

		const stageRow: StageRow = (key, a, sid, isPrimary) => {
			stagedRows.push({ key, sid, isPrimary, name: a.name })
		}

		const count = stagePostalIslandRegions({
			attrs,
			ccodes: new Map([["KY", 0]]),
			countryPtID: 1,
			regionPtID: 2,
			stageRow,
			tx: { exec: () => {} },
		})

		expect(count).toBe(3)
		expect(attrs.has(geonamesPlaceID(3_580_656))).toBe(true)
		expect(attrs.has(geonamesPlaceID(3_580_720))).toBe(true)
		expect(attrs.has(geonamesPlaceID(3_580_614))).toBe(true)

		expect(stagedRows).toEqual([
			{ key: "grand cayman", sid: geonamesPlaceID(3_580_656), isPrimary: 1, name: "Grand Cayman" },
			{ key: "cayman brac", sid: geonamesPlaceID(3_580_720), isPrimary: 1, name: "Cayman Brac" },
			{ key: "cayman brac island", sid: geonamesPlaceID(3_580_720), isPrimary: 0, name: "Cayman Brac" },
			{ key: "little cayman", sid: geonamesPlaceID(3_580_614), isPrimary: 1, name: "Little Cayman" },
		])
	})

	test("skips staging when KY is absent from the admin database", () => {
		const attrs = new Map<number, PlaceAttrs>()
		const stagedRows: string[] = []

		const count = stagePostalIslandRegions({
			attrs,
			ccodes: new Map([["US", 0]]),
			countryPtID: 1,
			regionPtID: 2,
			stageRow: (key) => {
				stagedRows.push(key)
			},
			tx: { exec: () => {} },
		})

		expect(count).toBe(0)
		expect(stagedRows).toEqual([])
	})
})
