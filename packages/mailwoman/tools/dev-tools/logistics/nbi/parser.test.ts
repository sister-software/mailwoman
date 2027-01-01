// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerManifest } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { expect, test } from "vitest"

import {
	BridgeClearanceKind,
	BridgeSchemaFormat,
	buildNBIDatabase,
	type NBIDatabase,
	parseBridgeRecord,
	parseLegacyNBIMeters,
	parseNBIPackedDMS,
	parseSNBIFeetToMeters,
} from "#tools/dev-tools/logistics/nbi/parser"

test("parseNBIPackedDMS decodes legacy unsigned DMS and negates West longitude", () => {
	expect(parseNBIPackedDMS("43543976", "lat")).toBeCloseTo(43.911044, 5)
	expect(parseNBIPackedDMS("118092834", "lon")).toBeCloseTo(-118.157872, 5)
	expect(parseNBIPackedDMS("00000000", "lat")).toBeNull()
	expect(parseNBIPackedDMS("45690000", "lat")).toBeNull()
})

test("parseLegacyNBIMeters rejects 0, 99.99 m, and 99-100 ft converted unrestricted sentinels", () => {
	expect(parseLegacyNBIMeters(99.99)).toBeNull()
	expect(parseLegacyNBIMeters("99.99")).toBeNull()
	expect(parseLegacyNBIMeters(30.48)).toBeNull()
	expect(parseLegacyNBIMeters(30.17)).toBeNull()
	expect(parseLegacyNBIMeters(0)).toBeNull()
	expect(parseLegacyNBIMeters("00.00")).toBeNull()
	expect(parseLegacyNBIMeters(4.12)).toBe(4.12)
})

test("parseSNBIFeetToMeters converts decimal feet to meters and ignores 99+ sentinels", () => {
	expect(parseSNBIFeetToMeters(13.5)).toBe(4.115)
	expect(parseSNBIFeetToMeters(99.9)).toBeNull()
	expect(parseSNBIFeetToMeters(0)).toBeNull()
})

test("parseBridgeRecord enforces mandatory ITEM54A === H filter on legacy NBI underclearance", () => {
	const highwayUnder = parseBridgeRecord({
		STATE_CODE_001: "41",
		STRUCTURE_NUMBER_008: "00123A",
		FACILITY_CARRIED_007: "I-5",
		FEATURES_DESC_006A: "NE LOMBARD ST",
		MIN_VERT_CLR_010: 99.99,
		VERT_CLR_OVER_MT_053: 99.99,
		VERT_CLR_UND_REF_054A: "H",
		VERT_CLR_UND_054B: 4.35,
		LAT_016: "45343700",
		LONG_017: "122405500",
		FUNCTIONAL_CLASS_026: "11",
		OPEN_CLOSED_POSTED_041: "A",
	})

	expect(highwayUnder).toMatchObject({
		schemaFormat: BridgeSchemaFormat.NBILegacy,
		stateAbbr: "OR",
		underRoadwayClearanceMeters: 4.35,
		overRoadwayClearanceMeters: null,
		effectiveMinClearanceMeters: 4.35,
		clearanceKind: BridgeClearanceKind.UnderHighway,
		functionalClassLabel: "interstate",
		isWeightPosted: false,
	})

	// A railroad underpass (ITEM54A === "R") is excluded from highway vertical restrictions.
	const railUnder = parseBridgeRecord({
		STATE_CODE_001: "41",
		STRUCTURE_NUMBER_008: "00123R",
		MIN_VERT_CLR_010: 99.99,
		VERT_CLR_OVER_MT_053: 99.99,
		VERT_CLR_UND_REF_054A: "R",
		VERT_CLR_UND_054B: 6.8,
		LATDD: 45.5,
		LONGDD: -122.6,
		OPEN_CLOSED_POSTED_041: "P",
	})

	expect(railUnder).toMatchObject({
		underRoadwayClearanceMeters: null,
		effectiveMinClearanceMeters: null,
		clearanceKind: BridgeClearanceKind.UnrestrictedOrNA,
		isWeightPosted: true,
	})
})

test("parseBridgeRecord parses March 2026 SNBI decimal-feet clearances and posting status", () => {
	const snbi = parseBridgeRecord({
		"B.ID.01": "SNBI-41-99",
		"B.L.01": "41",
		"B.L.05": 45.52,
		"B.L.06": -122.68,
		"B.H.01": "H01",
		"B.H.04": "US 26",
		"B.H.09": 14,
		"B.H.11": 13.5,
		"B.PS.01": "PP",
	})

	expect(snbi).toMatchObject({
		schemaFormat: BridgeSchemaFormat.SNBI2026,
		stateAbbr: "OR",
		overRoadwayClearanceMeters: 4.267,
		underRoadwayClearanceMeters: 4.115,
		effectiveMinClearanceMeters: 4.115,
		clearanceKind: BridgeClearanceKind.Both,
		isWeightPosted: true,
	})
})

test("buildNBIDatabase seals a public-domain layer with zero ODbL license taint", async () => {
	await using scratch = await temporaryDirectory("nbi-db-")
	const dbPath = scratch.path("nbi-or.db")

	const record = parseBridgeRecord({
		STATE_CODE_001: "41",
		STRUCTURE_NUMBER_008: "00999",
		FACILITY_CARRIED_007: "OR 99E",
		FEATURES_DESC_006A: "SE POWELL BLVD",
		MIN_VERT_CLR_010: 99.99,
		VERT_CLR_OVER_MT_053: 99.99,
		VERT_CLR_UND_REF_054A: "H",
		VERT_CLR_UND_054B: 4.05,
		LATDD: 45.497,
		LONGDD: -122.658,
		FUNCTIONAL_CLASS_026: "14",
		OPEN_CLOSED_POSTED_041: "P",
	})

	expect(record).not.toBeNull()

	const built = await buildNBIDatabase({
		out: dbPath,
		records: [record!],
		sourceVintage: "2025-08-11",
		buildCmd: "test",
		buildSHA: "0000000",
		createdAt: "2026-12-25T00:00:00Z",
	})

	expect(built).toEqual({ rows: 1, coverageCells: 1 })

	using db = await openBuiltClient<NBIDatabase>(dbPath)
	const manifest = await readLayerManifest(db)

	expect(manifest.tier).toBe(LayerTier.Shipped)
	expect(manifest.license).toBe("LicenseRef-USGov-Public-Domain")
	expect(manifest.license).not.toContain("ODbL")
})
