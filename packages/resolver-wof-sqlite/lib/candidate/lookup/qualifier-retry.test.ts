// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	buildContainmentRetryKeys,
	prepareStructuredRetries,
	runStructuredRetriesSync,
	type RetryCandidateRow,
} from "#candidate/lookup/qualifier-retry"
import { type NameKey, normalizeLocalityForKey } from "#labels/street/normalize"

const identityFold = (key: NameKey): NameKey => key

describe("candidate/lookup/qualifier-retry Han variant retries", () => {
	it("produces a Han-folded retry key for Traditional Chinese queries and leaves Japanese queries untouched", () => {
		const gzKey = normalizeLocalityForKey("廣州市")
		const gzPrepared = prepareStructuredRetries("廣州市", gzKey, false, "CN", undefined, identityFold)

		expect(gzPrepared.hanFoldedKey).toBe(normalizeLocalityForKey("广州市"))

		const tpKey = normalizeLocalityForKey("臺北市")
		const tpPrepared = prepareStructuredRetries("臺北市", tpKey, false, "TW", undefined, identityFold)

		expect(tpPrepared.hanFoldedKey).toBe(normalizeLocalityForKey("台北市"))

		const containmentKeys = buildContainmentRetryKeys(gzKey, gzPrepared, true, false)

		expect(containmentKeys[0]).toEqual({ key: normalizeLocalityForKey("广州市"), primaryOnly: false })

		// Japanese queries (country JP or kana text) do not apply Chinese Han folding.
		const jpKey = normalizeLocalityForKey("東京都澁谷區")
		const jpPrepared = prepareStructuredRetries("東京都澁谷區", jpKey, false, "JP", undefined, identityFold)

		expect(jpPrepared.hanFoldedKey).toBe("")

		const kanaKey = normalizeLocalityForKey("霞ヶ関")
		const kanaPrepared = prepareStructuredRetries("霞ヶ関", kanaKey, false, null, undefined, identityFold)

		expect(kanaPrepared.hanFoldedKey).toBe("")
	})

	it("matches simplified candidate rows when probing a Traditional Chinese query", () => {
		const gzKey = normalizeLocalityForKey("廣州市")
		const simplifiedKey = normalizeLocalityForKey("广州市")
		const prepared = prepareStructuredRetries("廣州市", gzKey, false, "CN", undefined, identityFold)

		const row: RetryCandidateRow = {
			spr_id: 102_027_145,
			placetype_id: 1,
			region_id: 85_669_727,
			latitude: 23.1291,
			longitude: 113.2644,
			neg_rank: -10,
			is_primary: 0,
		}

		const probed: string[] = []

		const result = runStructuredRetriesSync(
			gzKey,
			prepared,
			{
				regionID: null,
				limit: 5,
				idToPlacetype: new Map([[1, "locality"]]),
				primaryOnly: false,
				hasCountryEvidence: true,
			},
			{
				probe: (key) => {
					probed.push(key)

					return key === simplifiedKey ? [{ ...row, effectiveNegRank: row.neg_rank, demoted: false }] : []
				},
				agreesWithParent: () => true,
				filterByRegionName: (rows) => rows,
				filterByPlaceContainer: (rows) => rows,
				placeCoordinates: () => null,
			}
		)

		expect(probed).toEqual([simplifiedKey])
		expect(result.rows).toHaveLength(1)
		expect(result.rows[0]!.spr_id).toBe(102_027_145)
	})
})
