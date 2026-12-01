// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	buildProminentParentEntries,
	type AuditRecordRow,
	type ProminentParentLookup,
	type VerifiedParentRow,
} from "./prominent-parent.ts"

function record(overrides: Partial<AuditRecordRow> & { id: number }): AuditRecordRow {
	return {
		parent_id: null,
		name: `Place ${overrides.id}`,
		placetype: "locality",
		country: "GB",
		latitude: 51.5,
		longitude: -0.12,
		is_current: 1,
		...overrides,
	}
}

function makeLookup(
	records: readonly AuditRecordRow[],
	localityAncestors: Readonly<Record<number, readonly number[]>>
): ProminentParentLookup {
	const byID = new Map(records.map((item) => [item.id, item]))

	return {
		recordOf: (id) => byID.get(id),
		localityAncestorsOf: (id) => [...(localityAncestors[id] ?? [])],
	}
}

function verifiedRow(wofID: number, proposedWOFID: number, reason = "county_mismatch"): VerifiedParentRow {
	return {
		wof_id: wofID,
		status: "verified_ready",
		reason,
		proposed_wof_id: proposedWOFID,
		defect: { evidence: `reparent ${wofID} to ${proposedWOFID}` },
	}
}

describe("buildProminentParentEntries", () => {
	const london = record({ id: 101_750_367, name: "London", placetype: "locality", country: "GB" })

	const camdenBorough = record({
		id: 1_729_792_637,
		parent_id: 101_750_367,
		name: "Camden",
		placetype: "borough",
		country: "GB",
	})

	const bloomsbury = record({
		id: 85_907_105,
		parent_id: 1_729_792_637,
		name: "Bloomsbury",
		placetype: "neighbourhood",
		country: "GB",
	})

	const centralMacrohood = record({
		id: 1_108_832_101,
		parent_id: 101_750_367,
		name: "Central London",
		placetype: "macrohood",
		country: "GB",
	})

	const camdenCounty = record({
		id: 1_880_771_863,
		parent_id: 85_683_749,
		name: "Camden",
		placetype: "county",
		country: "GB",
	})

	const oerlikonLocality = record({
		id: 101_831_797,
		parent_id: 85_682_221,
		name: "Oerlikon",
		placetype: "locality",
		country: "CH",
	})

	const zurichLocaladmin = record({
		id: 404_538_105,
		parent_id: 102_062_861,
		name: "Zürich",
		placetype: "localadmin",
		country: "CH",
	})

	it("refuses emitting set_parent when a borough under London locality would be reparented to Camden county", () => {
		const lookup = makeLookup([london, camdenBorough, camdenCounty], {
			[camdenBorough.id]: [london.id],
		})

		const { entries, refused } = buildProminentParentEntries([verifiedRow(camdenBorough.id, camdenCounty.id)], lookup)

		expect(entries).toEqual([])
		expect(refused).toEqual({ parent_drops_locality: 1 })
	})

	it("refuses emitting set_parent when a neighbourhood under Camden borough would be reparented to Camden county", () => {
		const lookup = makeLookup([london, camdenBorough, bloomsbury, camdenCounty], {
			[camdenBorough.id]: [london.id],
			[bloomsbury.id]: [london.id],
		})

		const { entries, refused } = buildProminentParentEntries([verifiedRow(bloomsbury.id, camdenCounty.id)], lookup)

		expect(entries).toEqual([])
		expect(refused).toEqual({ parent_drops_locality: 1 })
	})

	it("refuses detaching a borough whose ancestors table omits locality when spr.parent_id points to a locality", () => {
		const lookup = makeLookup([london, camdenBorough, camdenCounty], {})
		const { entries, refused } = buildProminentParentEntries([verifiedRow(camdenBorough.id, camdenCounty.id)], lookup)

		expect(entries).toEqual([])
		expect(refused).toEqual({ parent_drops_locality: 1 })
	})

	it("emits set_parent when a neighbourhood moves to a macrohood or borough that keeps its locality", () => {
		const lookup = makeLookup([london, camdenBorough, centralMacrohood, bloomsbury], {
			[camdenBorough.id]: [london.id],
			[centralMacrohood.id]: [london.id],
			[bloomsbury.id]: [london.id],
		})

		const { entries, refused } = buildProminentParentEntries([verifiedRow(bloomsbury.id, centralMacrohood.id)], lookup)

		expect(refused).toEqual({})
		expect(entries).toHaveLength(1)

		expect(entries[0]).toMatchObject({
			wof_id: bloomsbury.id,
			op: "set_parent",
			value: { parent_wof_id: centralMacrohood.id, parent_name: "Central London" },
		})
	})

	it("emits set_parent when a locality moves to a localadmin", () => {
		const lookup = makeLookup([oerlikonLocality, zurichLocaladmin], {})

		const { entries, refused } = buildProminentParentEntries(
			[verifiedRow(oerlikonLocality.id, zurichLocaladmin.id, "localadmin_parent")],
			lookup
		)

		expect(refused).toEqual({})
		expect(entries).toHaveLength(1)

		expect(entries[0]).toMatchObject({
			wof_id: oerlikonLocality.id,
			country: "CH",
			op: "set_parent",
			value: { parent_wof_id: zurichLocaladmin.id, parent_name: "Zürich" },
		})
	})
})
