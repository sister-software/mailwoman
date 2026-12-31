// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { applyConflatedParentRepairs } from "#candidate/ancestors/repairs"
import type { PlaceAttrs } from "#candidate/place-attrs"

function place(
	name: string,
	lat: number,
	lon: number,
	mnLat: number,
	mxLat: number,
	mnLon: number,
	mxLon: number
): PlaceAttrs {
	return {
		cid: 0,
		rid: 0,
		ptid: 1,
		name,
		lat,
		lon,
		mnLat,
		mnLon,
		mxLat,
		mxLon,
		pop: null,
		neg: 0,
		pkey: name.toLowerCase(),
		imp: null,
	}
}

describe("applyConflatedParentRepairs", () => {
	test("reparents RS Niš places under Palilula (1108810015) into Nišavski upravni okrug while keeping Belgrade Palilula places intact", () => {
		const attrs = new Map<number, PlaceAttrs>([
			[85_688_279, place("Grad Beograd", 44.67, 20.41, 44.26, 45.1, 19.98, 20.85)],
			[85_688_285, place("Nišavski upravni okrug", 43.34, 21.94, 43.06, 43.82, 21.46, 22.35)],
			[1_108_810_015, place("Palilula", 44.92, 20.45, 43.23, 45.1, 20.29, 21.98)],
			[85_633_755, place("Serbia", 44, 21, 42.2, 46.2, 18.8, 23)],
		])

		const nisChild = place("Niš", 43.31274, 21.875424, 43.28, 43.33, 21.85, 21.96)
		const belgradeChild = place("Borča", 44.87, 20.46, 44.86, 44.88, 20.45, 20.47)

		const initialEdges = [
			{ aid: 1_108_810_015, apt: "localadmin", recorded: true, overlapShare: 0 },
			{ aid: 85_688_279, apt: "region", recorded: true, overlapShare: 0 },
			{ aid: 85_633_755, apt: "country", recorded: true, overlapShare: 0 },
		]

		const nisResult = applyConflatedParentRepairs(nisChild, initialEdges, attrs)
		expect(nisResult.repaired).toBe(true)
		expect(nisResult.edges.map((e) => e.aid)).toEqual([85_633_755, 85_688_285])

		const belgradeResult = applyConflatedParentRepairs(belgradeChild, initialEdges, attrs)
		expect(belgradeResult.repaired).toBe(false)
		expect(belgradeResult.edges.map((e) => e.aid)).toEqual([1_108_810_015, 85_688_279, 85_633_755])
	})

	test("reparents UG Wakiso (890433275) under Busiro (1092074461) into region Wakiso and Central Region while keeping Bugiri places intact", () => {
		const attrs = new Map<number, PlaceAttrs>([
			[85_679_879, place("Wakiso", 0.48, 32.57, -0.15, 0.59, 32.19, 32.69)],
			[85_679_975, place("Bugiri", -0.17, 33.82, -1, 0.73, 33.61, 33.98)],
			[9_895_094_866, place("Central Region", 0.5, 32.5, -1, 1.5, 31, 33.5)],
			[9_895_094_867, place("Eastern Region", 0.5, 33.8, -1, 2, 33, 35)],
			[1_092_074_461, place("Busiro", -0.17, 33.82, -1, 0.73, 32.19, 33.98)],
			[85_632_625, place("Uganda", 1.37, 32.29, -1.48, 4.23, 29.57, 35.04)],
		])

		const wakisoChild = place("Wakiso", 0.40444, 32.45944, 0.40444, 0.40444, 32.45944, 32.45944)
		const bugiriChild = place("Busiro", 0.18284, 33.86559, 0.18, 0.19, 33.86, 33.87)

		const initialEdges = [
			{ aid: 1_092_074_461, apt: "county", recorded: true, overlapShare: 0 },
			{ aid: 85_679_975, apt: "region", recorded: true, overlapShare: 0 },
			{ aid: 9_895_094_867, apt: "macroregion", recorded: true, overlapShare: 0 },
			{ aid: 85_632_625, apt: "country", recorded: true, overlapShare: 0 },
		]

		const wakisoResult = applyConflatedParentRepairs(wakisoChild, initialEdges, attrs)
		expect(wakisoResult.repaired).toBe(true)
		expect(wakisoResult.edges.map((e) => e.aid)).toEqual([85_632_625, 85_679_879, 9_895_094_866])

		const bugiriResult = applyConflatedParentRepairs(bugiriChild, initialEdges, attrs)
		expect(bugiriResult.repaired).toBe(false)
		expect(bugiriResult.edges.map((e) => e.aid)).toEqual([1_092_074_461, 85_679_975, 9_895_094_867, 85_632_625])
	})
})
