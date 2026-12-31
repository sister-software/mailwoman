// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { describe, expect, it } from "vitest"

import { stageBareAdminNames } from "#candidate/bare-admin-names"
import type { PlaceAttrs, StageRowNameMeta } from "#candidate/place-attrs"
import { normalizeLocalityForKey } from "#labels/street/normalize"

const place = (name: string, cid: number, pop: number | null): PlaceAttrs => ({
	cid,
	rid: 0,
	ptid: 1,
	name,
	lat: 0,
	lon: 0,
	mnLat: 0,
	mnLon: 0,
	mxLat: 0,
	mxLon: 0,
	pop,
	neg: -Math.log10((pop ?? 0) + 1),
	pkey: normalizeLocalityForKey(name),
	imp: null,
})

describe("stageBareAdminNames", () => {
	it("keys Japanese wards and chōme districts under bare derived variants, and leaves other countries alone", () => {
		const attrs = new Map<number, PlaceAttrs>([
			[1_108_739_697, place("渋谷区", 1, 243_000)],
			[1_108_739_698, place("港区", 1, 260_000)],
			[85_910_275, place("日本橋本石町一丁目", 1, null)],
			[85_908_955, place("字城東２丁目", 1, null)],
			[85_916_105, place("１丁目", 1, null)],
			[85_908_305, place("桜 １丁目", 1, null)],
			[85_977_539, place("New York", 2, 8_336_000)],
		])

		const staged: Array<{
			key: string
			sid: number
			pop: number | null
			isPrimary: number
			meta: StageRowNameMeta | undefined
		}> = []

		const count = stageBareAdminNames({
			attrs,
			iso2ByID: new Map([
				[1, "JP"],
				[2, "US"],
			]),
			stageRow: (key, a, sid, isPrimary, meta) => staged.push({ key, sid, pop: a.pop, isPrimary, meta }),
			tx: { exec: () => {} },
		})

		expect(count).toBe(3)

		expect(staged).toEqual([
			{
				key: normalizeLocalityForKey("渋谷"),
				sid: 1_108_739_697,
				pop: 243_000,
				isPrimary: 0,
				meta: { script: "Hani", kind: NameKind.Variant, attestation: EpistemicStatus.Derived },
			},
			{
				key: normalizeLocalityForKey("日本橋本石町"),
				sid: 85_910_275,
				pop: null,
				isPrimary: 0,
				meta: { script: "Hani", kind: NameKind.Variant, attestation: EpistemicStatus.Derived },
			},
			{
				key: normalizeLocalityForKey("字城東"),
				sid: 85_908_955,
				pop: null,
				isPrimary: 0,
				meta: { script: "Hani", kind: NameKind.Variant, attestation: EpistemicStatus.Derived },
			},
		])
	})
})
