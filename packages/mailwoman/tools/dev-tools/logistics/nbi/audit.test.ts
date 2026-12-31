// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OSMHeightTagStatus, type OSMHighwayWay } from "@mailwoman/osm/sdk/extract/highway"
import { expect, test } from "vitest"

import {
	auditBridgesAgainstOSM,
	ClearanceAuditBucket,
	ClearanceBand,
	formatNBIAuditMarkdown,
	WeightPostingAuditBucket,
} from "#tools/dev-tools/logistics/nbi/audit"
import { parseBridgeRecord } from "#tools/dev-tools/logistics/nbi/parser"

function makeWay(
	overrides: Partial<OSMHighwayWay> & { osmID: string; coordinates: [number, number][] }
): OSMHighwayWay {
	return {
		highway: "primary",
		name: null,
		ref: null,
		bridge: null,
		tunnel: null,
		layer: null,
		oneway: null,
		maxheightRaw: null,
		maxheightMeters: null,
		maxheightStatus: OSMHeightTagStatus.Absent,
		maxheightPhysicalRaw: null,
		maxheightPhysicalMeters: null,
		maxweightRaw: null,
		maxweightHGVRaw: null,
		hasWeightRestriction: false,
		hgv: null,
		hazmat: null,
		...overrides,
	}
}

test("auditBridgesAgainstOSM grades agree, conflict, missing restriction, weight posting, and unmatched separately", () => {
	const bridges = [
		// 1. Clearance agreement (4.12 m vs 13'6" = 4.115 m, diff 0.005 m <= 0.15 m)
		parseBridgeRecord({
			STATE_CODE_001: "41",
			STRUCTURE_NUMBER_008: "B-AGREE",
			FACILITY_CARRIED_007: "I-5",
			FEATURES_DESC_006A: "NE LOMBARD ST",
			VERT_CLR_UND_REF_054A: "H",
			VERT_CLR_UND_054B: 4.12,
			LATDD: 45.57,
			LONGDD: -122.68,
			FUNCTIONAL_CLASS_026: "11",
			OPEN_CLOSED_POSTED_041: "A",
		})!,
		// 2. Clearance conflict (3.80 m vs OSM 4.50 m)
		parseBridgeRecord({
			STATE_CODE_001: "41",
			STRUCTURE_NUMBER_008: "B-CONFLICT",
			FACILITY_CARRIED_007: "US 26",
			VERT_CLR_UND_REF_054A: "H",
			VERT_CLR_UND_054B: 3.8,
			LATDD: 45.52,
			LONGDD: -122.65,
			FUNCTIONAL_CLASS_026: "14",
			OPEN_CLOSED_POSTED_041: "A",
		})!,
		// 3. Silent missing restriction + weight posted missing maxweight
		parseBridgeRecord({
			STATE_CODE_001: "41",
			STRUCTURE_NUMBER_008: "B-MISSING",
			FACILITY_CARRIED_007: "OR 99E",
			VERT_CLR_UND_REF_054A: "H",
			VERT_CLR_UND_054B: 3.95,
			LATDD: 45.49,
			LONGDD: -122.64,
			FUNCTIONAL_CLASS_026: "16",
			OPEN_CLOSED_POSTED_041: "P",
		})!,
		// 4. Weight-posted bridge with a maxweight tag and unrestricted height
		parseBridgeRecord({
			STATE_CODE_001: "41",
			STRUCTURE_NUMBER_008: "B-WEIGHT-OK",
			FACILITY_CARRIED_007: "COUNTY RD 12",
			MIN_VERT_CLR_010: 99.99,
			VERT_CLR_UND_REF_054A: "N",
			VERT_CLR_UND_054B: 0,
			LATDD: 45.45,
			LONGDD: -122.6,
			FUNCTIONAL_CLASS_026: "09",
			OPEN_CLOSED_POSTED_041: "P",
		})!,
		// 5. Unmatched remote crossing
		parseBridgeRecord({
			STATE_CODE_001: "41",
			STRUCTURE_NUMBER_008: "B-REMOTE",
			VERT_CLR_UND_REF_054A: "H",
			VERT_CLR_UND_054B: 4,
			LATDD: 43,
			LONGDD: -119,
			FUNCTIONAL_CLASS_026: "07",
			OPEN_CLOSED_POSTED_041: "A",
		})!,
	]

	const ways: OSMHighwayWay[] = [
		makeWay({
			osmID: "w1",
			name: "NE Lombard St",
			maxheightRaw: `13'6"`,
			maxheightMeters: 4.115,
			maxheightStatus: OSMHeightTagStatus.Numeric,
			coordinates: [
				[-122.681, 45.57],
				[-122.679, 45.57],
			],
		}),
		makeWay({
			osmID: "w2",
			ref: "US 26",
			maxheightRaw: "4.5 m",
			maxheightMeters: 4.5,
			maxheightStatus: OSMHeightTagStatus.Numeric,
			coordinates: [
				[-122.651, 45.52],
				[-122.649, 45.52],
			],
		}),
		makeWay({
			osmID: "w3",
			ref: "OR 99E",
			coordinates: [
				[-122.641, 45.49],
				[-122.639, 45.49],
			],
		}),
		makeWay({
			osmID: "w4",
			name: "County Rd 12",
			maxweightRaw: "15 st",
			hasWeightRestriction: true,
			coordinates: [
				[-122.601, 45.45],
				[-122.599, 45.45],
			],
		}),
	]

	const { report, rows } = auditBridgesAgainstOSM(bridges, ways, {
		maxDistanceMeters: 50,
		clearanceToleranceMeters: 0.15,
		spotCheckCount: 10,
		sourceVintage: "2025-08-11",
		generatedAt: "2026-12-25T00:00:00Z",
	})

	expect(report.totalBridges).toBe(5)

	expect(report.clearance).toEqual({
		total: 5,
		restrictedDenominator: 4,
		osm_tagged_agree: 1,
		osm_tagged_conflict: 1,
		osm_missing_restriction: 1,
		unmatched_geometry: 1,
		unrestricted_or_na: 1,
	})

	expect(report.weightPosting).toEqual({
		postedDenominator: 2,
		osm_maxweight_present: 1,
		osm_maxweight_missing: 1,
		unmatched_geometry: 0,
	})

	expect(report.byClearanceBand[ClearanceBand.Under13Ft6In]?.restrictedDenominator).toBe(3)
	expect(rows.find((r) => r.structureNumber === "B-AGREE")?.clearanceBucket).toBe(ClearanceAuditBucket.OSMTaggedAgree)

	expect(rows.find((r) => r.structureNumber === "B-CONFLICT")?.clearanceBucket).toBe(
		ClearanceAuditBucket.OSMTaggedConflict
	)

	expect(rows.find((r) => r.structureNumber === "B-MISSING")?.clearanceBucket).toBe(
		ClearanceAuditBucket.OSMMissingRestriction
	)

	expect(rows.find((r) => r.structureNumber === "B-MISSING")?.weightPostingBucket).toBe(
		WeightPostingAuditBucket.OSMMaxweightMissing
	)

	expect(rows.find((r) => r.structureNumber === "B-WEIGHT-OK")?.weightPostingBucket).toBe(
		WeightPostingAuditBucket.OSMMaxweightPresent
	)

	const md = formatNBIAuditMarkdown(report)
	expect(md).toContain("restricted highway crossings denominator: 4")
	expect(md).toContain("B-MISSING")
})
