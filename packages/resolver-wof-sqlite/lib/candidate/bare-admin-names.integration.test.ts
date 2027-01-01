// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { buildCandidateTable } from "#build/candidate"
import { WOFCandidateTableLookup } from "#candidate/lookup"
import { buildPlaceSearchFTS } from "#fts"
import type { WOFDatabase } from "#schema"
import { classifyWOFName } from "#schema/name-variant"
import { createUnifiedSchema, populateAncestors } from "#schema/unified"

const JAPAN_ID = 85_632_429
const TOKYO_ID = 85_672_817
const OSAKA_ID = 85_672_801
const CHUO_ID = 1_762_721_405
const HONGOKUCHO_1_ID = 85_910_275
const NAGASAWA_5_ID = 1_226_715_017
const JOTO_2_ID = 85_908_955
const SAKAECHO_TOKYO_ID = 900_001
const SAKAECHO_OSAKA_ID = 900_002
const SAKURA_1_ID = 900_003
const NANGO_STATION_ID = 900_005

describe("candidate.db Japanese chōme-stripped candidate keys", () => {
	test("indexes JP chōme neighborhoods and localities under bare chō keys with derived provenance and region disambiguation", async () => {
		await using scratch = await temporaryDirectory("mailwoman-jp-chome-keys-")
		const adminPath = scratch.path("admin.db")
		const candidatePath = scratch.path("candidate.db")

		{
			using db = new DatabaseClient<WOFDatabase>(adminPath)
			await createUnifiedSchema(db)

			const insSPR = db.prepare(
				`INSERT INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified)
				 VALUES (?, ?, ?, ?, 'JP', ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 0)`
			)

			insSPR.run(JAPAN_ID, -1, "Japan", "country", 36.2, 138.25, 24, 122.9, 45.6, 154)
			insSPR.run(TOKYO_ID, JAPAN_ID, "Tokyo", "region", 35.675, 139.393, 35.5, 138.9, 35.9, 139.95)
			insSPR.run(OSAKA_ID, JAPAN_ID, "Osaka", "region", 34.693, 135.502, 34.2, 135, 35, 135.8)
			insSPR.run(CHUO_ID, TOKYO_ID, "Chūō", "borough", 35.668, 139.776, 35.65, 139.76, 35.7, 139.8)

			insSPR.run(
				HONGOKUCHO_1_ID,
				CHUO_ID,
				"１丁目",
				"neighbourhood",
				35.684536,
				139.771479,
				35.682,
				139.769,
				35.687,
				139.774
			)

			insSPR.run(NAGASAWA_5_ID, TOKYO_ID, "Nagasawa-gochome", "locality", 35.205, 139.671, 35.2, 139.66, 35.21, 139.68)
			insSPR.run(JOTO_2_ID, TOKYO_ID, "字城東２丁目", "neighbourhood", 37.05, 140.89, 37.04, 140.88, 37.06, 140.9)
			insSPR.run(SAKAECHO_TOKYO_ID, TOKYO_ID, "１丁目", "neighbourhood", 35.75, 139.69, 35.74, 139.68, 35.76, 139.7)
			insSPR.run(SAKAECHO_OSAKA_ID, OSAKA_ID, "１丁目", "neighbourhood", 34.7, 135.51, 34.69, 135.5, 34.71, 135.52)
			insSPR.run(SAKURA_1_ID, TOKYO_ID, "１丁目", "neighbourhood", 35.64, 139.64, 35.63, 139.63, 35.65, 139.65)

			insSPR.run(
				NANGO_STATION_ID,
				TOKYO_ID,
				"南郷13丁目駅",
				"neighbourhood",
				43.03,
				141.42,
				43.02,
				141.41,
				43.04,
				141.43
			)

			db.prepare("INSERT INTO place_population VALUES (?, ?)").run(TOKYO_ID, 14_094_034)
			db.prepare("INSERT INTO place_population VALUES (?, ?)").run(OSAKA_ID, 8_837_685)
			db.prepare("INSERT INTO place_population VALUES (?, ?)").run(CHUO_ID, 169_179)
			db.exec("CREATE TABLE place_abbr (id INTEGER NOT NULL, abbr TEXT NOT NULL)")

			const insName = db.prepare(
				`INSERT INTO names (id, name, placetype, country, language, privateuse, official, lastmodified, source, script, kind, attestation)
				 VALUES (?, ?, ?, 'JP', ?, ?, ?, 0, 'wof', ?, ?, ?)`
			)

			const addName = (
				id: number,
				placetype: string,
				name: string,
				language: string,
				privateuse: string,
				official: number
			) => {
				const meta = classifyWOFName({ name, language, privateuse, official, country: "JP" })

				insName.run(id, name, placetype, language, privateuse, official, meta.script, meta.kind, meta.attestation)
			}

			addName(TOKYO_ID, "region", "東京都", "jpn", "preferred", 1)
			addName(OSAKA_ID, "region", "大阪府", "jpn", "preferred", 1)
			addName(CHUO_ID, "borough", "中央区", "jpn", "preferred", 1)

			// Mirrors WOF spr 85910275 in admin-global-priority.db.
			addName(HONGOKUCHO_1_ID, "neighbourhood", "１丁目", "jpn", "preferred", 1)
			addName(HONGOKUCHO_1_ID, "neighbourhood", "日本橋本石町 １丁目", "jpn", "variant", 0)
			addName(HONGOKUCHO_1_ID, "neighbourhood", "Nihonbashihongokucho 1 Chome", "eng", "preferred", 0)

			// Kanji chōme numeral in alias.
			addName(NAGASAWA_5_ID, "locality", "長沢五丁目", "jpn", "variant", 0)

			// Namesake pair across Tokyo and Osaka.
			addName(SAKAECHO_TOKYO_ID, "neighbourhood", "栄町 １丁目", "jpn", "variant", 0)
			addName(SAKAECHO_OSAKA_ID, "neighbourhood", "栄町 １丁目", "jpn", "variant", 0)

			// One-character remainder must be excluded by BARE_ADMIN_NAME_MIN_LENGTH.
			addName(SAKURA_1_ID, "neighbourhood", "桜 １丁目", "jpn", "variant", 0)

			// Non-trailing 丁目 stays unstripped.
			addName(NANGO_STATION_ID, "neighbourhood", "南郷13丁目駅", "jpn", "preferred", 1)

			populateAncestors(db)
			buildPlaceSearchFTS(db)
		}

		await buildCandidateTable({ input: adminPath, output: candidatePath })

		using lookup = new WOFCandidateTableLookup({ databasePath: candidatePath })

		// Bare chō resolves to WOF 85910275 with derived variant provenance.
		const bareHongokucho = await lookup.findPlace({ text: "日本橋本石町", country: "JP" })
		expect(bareHongokucho).toHaveLength(1)
		expect(bareHongokucho[0]?.id).toBe(HONGOKUCHO_1_ID)
		expect(bareHongokucho[0]?.placetype).toBe("neighbourhood")
		expect(bareHongokucho[0]?.matchedAlias).toBe(true)
		expect(bareHongokucho[0]?.lat).toBeCloseTo(35.684536, 6)
		expect(bareHongokucho[0]?.lon).toBeCloseTo(139.771479, 6)

		expect(bareHongokucho[0]?.match).toEqual({
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Derived,
			script: "Hani",
		})

		// Region-scoped and ward-scoped queries resolve to Hongokuchō.
		const scopedByTokyo = await lookup.findPlace({ text: "日本橋本石町", country: "JP", parentID: TOKYO_ID })
		expect(scopedByTokyo[0]?.id).toBe(HONGOKUCHO_1_ID)

		const scopedByChuo = await lookup.findPlace({ text: "日本橋本石町", country: "JP", parentID: CHUO_ID })
		expect(scopedByChuo[0]?.id).toBe(HONGOKUCHO_1_ID)

		// Script filter preserves Hani script provenance on the derived row.
		expect(await lookup.findPlace({ text: "日本橋本石町", country: "JP", script: "Hani" })).toHaveLength(1)
		expect(await lookup.findPlace({ text: "日本橋本石町", country: "JP", script: "Latn" })).toHaveLength(0)

		// The attested alias retains its observed provenance from src.names.
		const attestedChome = await lookup.findPlace({ text: "日本橋本石町 １丁目", country: "JP" })
		expect(attestedChome[0]?.id).toBe(HONGOKUCHO_1_ID)

		expect(attestedChome[0]?.match).toEqual({
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Observed,
			script: "Hani",
		})

		// Kanji chōme alias and primary-name chōme both resolve with derived provenance.
		const nagasawa = await lookup.findPlace({ text: "長沢", country: "JP" })
		expect(nagasawa[0]?.id).toBe(NAGASAWA_5_ID)

		expect(nagasawa[0]?.match).toEqual({
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Derived,
			script: "Hani",
		})

		const joto = await lookup.findPlace({ text: "字城東", country: "JP" })
		expect(joto[0]?.id).toBe(JOTO_2_ID)

		expect(joto[0]?.match).toEqual({
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Derived,
			script: "Hani",
		})

		// Region scoping separates namesake bare chō neighborhoods across prefectures.
		const tokyoSakae = await lookup.findPlace({ text: "栄町", country: "JP", parentID: TOKYO_ID })
		const osakaSakae = await lookup.findPlace({ text: "栄町", country: "JP", parentID: OSAKA_ID })
		expect(tokyoSakae.map((hit) => hit.id)).toEqual([SAKAECHO_TOKYO_ID])
		expect(osakaSakae.map((hit) => hit.id)).toEqual([SAKAECHO_OSAKA_ID])

		// One-character remainders and non-trailing 丁目 strings do not gain stripped keys.
		expect(await lookup.findPlace({ text: "桜", country: "JP" })).toEqual([])
		expect(await lookup.findPlace({ text: "南郷", country: "JP" })).toEqual([])
	})
})
