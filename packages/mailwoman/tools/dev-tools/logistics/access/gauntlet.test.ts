// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OSMHeightTagStatus, type OSMHighwayWay } from "@mailwoman/osm/sdk/extract/highway"
import { expect, test } from "vitest"

import {
	type AccessGauntletCase,
	evaluateAccessGauntlet,
	formatAccessGauntletMarkdown,
	SnappingVerdict,
} from "#tools/dev-tools/logistics/access/gauntlet"

function makeWay(
	overrides: Partial<OSMHighwayWay> & { osmID: string; coordinates: [number, number][] }
): OSMHighwayWay {
	return {
		highway: "secondary",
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

test("evaluateAccessGauntlet resolves alley, overpass, and mailing-vs-access snapping failures with hints", () => {
	const cases: AccessGauntletCase[] = [
		{
			id: "rail_ramp:WA:1",
			facilityKind: "rail_ramp",
			terminal: "Seaport",
			port: "Port of Olympia",
			mailingAddress: "911 Washington St NE",
			accessRoad: "Franklin St NE",
			city: "Olympia",
			state: "WA",
			postcode: "98501",
			latitude: 47.052,
			longitude: -122.9,
			provenance: "us-bts-ntad-rail-tofc-cofc",
			license: "LicenseRef-USGov-Public-Domain",
		},
		{
			id: "marine_roro:FL:1",
			facilityKind: "marine_roro",
			terminal: "South Cargo Pier 4",
			port: "Port Canaveral",
			mailingAddress: "9070 Pompano Street",
			accessRoad: "Marlin Street",
			city: "Port Canaveral",
			state: "FL",
			postcode: "32920",
			latitude: 28.406,
			longitude: -80.609,
			provenance: "us-bts-ntad-marine-roro",
			license: "LicenseRef-USGov-Public-Domain",
		},
	]

	const ways: OSMHighwayWay[] = [
		// Closer unnamed service alley right next to site 1.
		makeWay({
			osmID: "w-alley",
			highway: "service",
			coordinates: [
				[-122.9001, 47.052],
				[-122.8999, 47.052],
			],
		}),
		// True truck access road 60 m away.
		makeWay({
			osmID: "w-franklin",
			highway: "secondary",
			name: "Franklin Street NE",
			coordinates: [
				[-122.9006, 47.0525],
				[-122.8994, 47.0525],
			],
		}),
		// Closer motorway ramp next to site 2.
		makeWay({
			osmID: "w-ramp",
			highway: "motorway_link",
			bridge: "yes",
			coordinates: [
				[-80.6091, 28.406],
				[-80.6089, 28.406],
			],
		}),
		// True truck access road 75 m away.
		makeWay({
			osmID: "w-marlin",
			highway: "tertiary",
			name: "Marlin Street",
			coordinates: [
				[-80.6097, 28.4066],
				[-80.6083, 28.4066],
			],
		}),
	]

	const { report, results } = evaluateAccessGauntlet(cases, ways, {
		snapRadiusMeters: 250,
		generatedAt: "2026-12-25T00:00:00Z",
	})

	expect(report.evaluatedCases).toBe(2)
	expect(report.baseline.ok).toBe(0)
	expect(report.baseline.wrong_street_or_alley).toBe(1)
	expect(report.baseline.overpass_or_limited_access_lock).toBe(1)
	expect(report.hintAssisted.ok).toBe(2)
	expect(report.improvedCount).toBe(2)
	expect(report.regressedCount).toBe(0)
	expect(results[0]?.baseline.verdict).toBe(SnappingVerdict.WrongStreetOrAlley)
	expect(results[1]?.baseline.verdict).toBe(SnappingVerdict.OverpassOrLimitedAccessLock)

	const md = formatAccessGauntletMarkdown(report)

	expect(md).toContain("Improved (baseline fail -> hint ok): **2**")
	expect(md).toContain("Franklin St NE")
})
