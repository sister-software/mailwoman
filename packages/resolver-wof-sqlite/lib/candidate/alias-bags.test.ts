// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests for {@link explodeAliasBags}, pass 2 of the candidate build.
 *
 *   The function turns each place's `place_search.alt_names` bag into distinct-key alias rows
 *   and counts the distinct keys a place ends up carrying.
 *
 *   The gloss detector uses the key count as its only volume signal.
 *   The interface defines "distinct" as folded.
 *
 *   That count includes the primary key and deduplicates keys within the bag.
 *   These tests assert that behavior directly.
 */

import { bareAdminName } from "@mailwoman/codex/country/bare-admin-names"
import { EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { explodeAliasBags } from "#candidate/alias-bags"
import type { PlaceAttrs, StageRowNameMeta } from "#candidate/place-attrs"
import type { CandidateDatabase } from "#candidate/schema"
import { ALIAS_SEPARATOR } from "#fts"
import { normalizeLocalityForKey } from "#labels/street"
import type { WOFDatabase } from "#schema"

/**
 * The separator `fts.ts` joins the bag with, space-padded and trailing,
 * exactly as a real `place_search` row contains it.
 */

function bag(...aliases: string[]): string {
	return aliases.join(` ${ALIAS_SEPARATOR} `) + ` ${ALIAS_SEPARATOR}`
}

function place(name: string): PlaceAttrs {
	return {
		cid: 1,
		rid: 0,
		ptid: 2,
		name,
		lat: 0,
		lon: 0,
		mnLat: 0,
		mnLon: 0,
		mxLat: 0,
		mxLon: 0,
		pop: 0,
		neg: 0,
		pkey: normalizeLocalityForKey(name),
		imp: null,
	}
}

interface Staged {
	k: string
	sid: number
	isPrimary: number
	meta: StageRowNameMeta | undefined
}

/**
 * An in-memory source carrying only the one table pass 2 reads, plus a staging sink that
 * records calls instead of writing rows — the pass owns the loop rather than the storage.
 */
function run(
	rows: Array<{ id: number; alt: string | null }>,
	attrs: Map<number, PlaceAttrs>,
	bareName?: (countryID: number, alias: string) => string | null
) {
	using src = DatabaseClient.temp<WOFDatabase>()
	using out = DatabaseClient.temp<CandidateDatabase>()

	src.exec("CREATE TABLE place_search (wof_id INTEGER PRIMARY KEY, alt_names TEXT)")

	const insert = src.prepare("INSERT INTO place_search VALUES (?, ?)")

	for (const row of rows) {
		insert.run(row.id, row.alt)
	}

	const staged: Staged[] = []

	const result = explodeAliasBags(
		src,
		out,
		attrs,
		(k, _a, sid, isPrimary, meta) => {
			staged.push({ k, sid, isPrimary, meta })
		},
		bareName ? { bareName } : {}
	)

	return { ...result, staged }
}

describe("explodeAliasBags", () => {
	test("stages one alias row per distinct folded key, always as a non-primary", () => {
		const attrs = new Map([[200, place("Chicago")]])
		const { nAlias, staged } = run([{ id: 200, alt: bag("Chi-Town", "Windy City") }], attrs)

		expect(nAlias).toBe(2)
		expect(staged.map((s) => s.k)).toEqual([normalizeLocalityForKey("Chi-Town"), normalizeLocalityForKey("Windy City")])
		expect(staged.every((s) => s.isPrimary === 0)).toBe(true)
		expect(staged.every((s) => s.sid === 200)).toBe(true)
	})

	test("stages an alias's bare form as one more alias, counted apart", () => {
		const attrs = new Map([[1_108_739_697, place("Shibuya")]])

		const { nAlias, nBare, staged } = run([{ id: 1_108_739_697, alt: bag("渋谷区") }], attrs, (_country, alias) =>
			alias.endsWith("区") ? alias.slice(0, -1) : null
		)

		expect(nAlias).toBe(1)
		expect(nBare).toBe(1)
		expect(staged.map((s) => s.k)).toEqual([normalizeLocalityForKey("渋谷区"), normalizeLocalityForKey("渋谷")])
	})

	test("stages a chōme-stripped JP alias with derived variant provenance and skips lone chōme labels", () => {
		const attrs = new Map([[85_910_275, place("１丁目")]])

		const { nAlias, nBare, staged } = run(
			[{ id: 85_910_275, alt: bag("日本橋本石町 １丁目", "１丁目", "桜 １丁目") }],
			attrs,
			(_country, alias) => bareAdminName("JP", alias)
		)

		expect(nAlias).toBe(2)
		expect(nBare).toBe(1)

		expect(staged).toEqual([
			{ k: normalizeLocalityForKey("日本橋本石町 １丁目"), sid: 85_910_275, isPrimary: 0, meta: undefined },
			{
				k: normalizeLocalityForKey("日本橋本石町"),
				sid: 85_910_275,
				isPrimary: 0,
				meta: { script: "Hani", kind: NameKind.Variant, attestation: EpistemicStatus.Derived },
			},
			{ k: normalizeLocalityForKey("桜 １丁目"), sid: 85_910_275, isPrimary: 0, meta: undefined },
		])
	})

	test("skips an alias that folds onto the place's own primary key", () => {
		const attrs = new Map([[202, place("Saint-Étienne")]])
		// The diacritic-free spelling folds to the same key as the display name,
		// so it is the place's primary row rather than a second alias.
		const { nAlias, keyCounts } = run([{ id: 202, alt: bag("Saint-Etienne", "St Etienne") }], attrs)

		expect(nAlias).toBe(1)
		expect(keyCounts.get(202)).toBe(2)
	})

	test("counts distinct keys, primary included, collapsing repeats within one bag", () => {
		const attrs = new Map([[204, place("Toledo")]])
		const { nAlias, keyCounts } = run([{ id: 204, alt: bag("Tolete", "TOLETE", "Toletum") }], attrs)

		expect(nAlias).toBe(2)
		// toledo + tolete + toletum.
		// The repeat doesn't inflate the gloss detector's signal.
		expect(keyCounts.get(204)).toBe(3)
	})

	test("ignores rows for places the primaries pass never staged, and empty bags", () => {
		const attrs = new Map([[200, place("Chicago")]])

		const { nAlias, keyCounts, staged } = run(
			[
				{ id: 999, alt: bag("Ghost Town") },
				{ id: 200, alt: null },
			],
			attrs
		)

		expect(nAlias).toBe(0)
		expect(staged).toEqual([])
		// Neither place has a key count.
		// The unknown place has no place to store one.
		// The other place's bag is absent.
		// The detector must treat its count as unmeasured.
		expect(keyCounts.size).toBe(0)
	})

	test("stages the mark-free form of a primary and of an alias, outside the key count", () => {
		const attrs = new Map([
			[85_688_575, place("Hawaiʻi")],
			[421_168_643, place("Ajman")],
		])

		const { nAlias, nMarkFree, keyCounts, staged } = run(
			[
				{ id: 85_688_575, alt: null },
				{ id: 421_168_643, alt: bag("`Ajman", "‘Ajmān") },
			],
			attrs
		)

		expect(staged.filter((s) => s.sid === 85_688_575).map((s) => s.k)).toEqual(["hawaii"])
		// `Ajman` folds to the primary key, so only the marked spellings are aliases.
		expect(staged.filter((s) => s.sid === 421_168_643).map((s) => s.k)).toEqual(["`ajman", "‘ajman"])
		expect(nAlias).toBe(2)
		expect(nMarkFree).toBe(1)
		expect(keyCounts.get(421_168_643)).toBe(3)
		expect(keyCounts.has(85_688_575)).toBe(false)
	})

	test("counts a mark-free form as an alias once the bag holds that spelling itself", () => {
		const attrs = new Map([[85_688_575, place("Hawaiʻi")]])
		const { nAlias, nMarkFree, keyCounts, staged } = run([{ id: 85_688_575, alt: bag("Hawaii") }], attrs)

		expect(staged.map((s) => s.k)).toEqual(["hawaii"])
		expect(nAlias).toBe(1)
		expect(nMarkFree).toBe(0)
		expect(keyCounts.get(85_688_575)).toBe(2)
	})
})
