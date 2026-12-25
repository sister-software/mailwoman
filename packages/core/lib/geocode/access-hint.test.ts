// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "vitest"

import {
	AccessPointKind,
	deriveRoutableAccessHint,
	SideOfStreet,
	sideOfStreetFromSegment,
	toGraphHopperHint,
	toGraphHopperRoutePayload,
	toOSRMHint,
	toValhallaLocation,
} from "#geocode/access-hint"
import type { AddressPosition } from "#geocode/result"
import { AddressPlacement } from "#resolver/lookup-types"

function makePosition(overrides: Partial<AddressPosition> & { lat: number; lon: number }): AddressPosition {
	return {
		placement: AddressPlacement.Rooftop,
		rawPlacement: "rooftop",
		source: "usgov-nad",
		authority: "nad",
		unit: null,
		distanceM: 0,
		chosen: true,
		...overrides,
	}
}

test("deriveRoutableAccessHint prefers distinct access or entrance position over rooftop", () => {
	const hint = deriveRoutableAccessHint({
		lat: 45.523,
		lon: -122.676,
		street: "NW St Helens Rd",
		accessRoad: "NW Kittridge Ave",
		streetSegmentSide: "R",
		positions: [
			makePosition({ lat: 45.523, lon: -122.676, placement: AddressPlacement.Rooftop, chosen: true }),
			makePosition({ lat: 45.5234, lon: -122.6752, placement: AddressPlacement.Access, chosen: false }),
		],
	})

	expect(hint).toEqual({
		routablePoint: { lat: 45.5234, lon: -122.6752 },
		displayPoint: { lat: 45.523, lon: -122.676 },
		approachStreet: "NW Kittridge Ave",
		sideOfStreet: SideOfStreet.Right,
		accessKind: AccessPointKind.Entrance,
		provenance: "position:access:usgov-nad",
	})
})

test("deriveRoutableAccessHint emits rooftop_fallback when no access or entrance position exists", () => {
	const hint = deriveRoutableAccessHint({
		lat: 45.52,
		lon: -122.65,
		street: "NE Sandy Blvd",
		positions: [makePosition({ lat: 45.52, lon: -122.65, placement: AddressPlacement.Rooftop })],
	})

	expect(hint).toEqual({
		routablePoint: { lat: 45.52, lon: -122.65 },
		displayPoint: { lat: 45.52, lon: -122.65 },
		approachStreet: "NE Sandy Blvd",
		sideOfStreet: SideOfStreet.Either,
		accessKind: AccessPointKind.RooftopFallback,
		provenance: "position:rooftop:usgov-nad",
	})

	expect(deriveRoutableAccessHint({ lat: null, lon: null })).toBeNull()
})

test("toValhallaLocation omits display coordinates on rooftop_fallback and emits search_filter", () => {
	const fallback = deriveRoutableAccessHint({ lat: 45.52, lon: -122.65, street: "NE Sandy Blvd" })!
	const payload = toValhallaLocation(fallback, { maxRoadClass: "primary" })

	expect(payload.display_lat).toBeUndefined()
	expect(payload.display_lon).toBeUndefined()
	expect(payload.street).toBe("NE Sandy Blvd")
	expect(payload.preferred_side).toBe("either")

	expect(payload.search_filter).toEqual({
		exclude_bridge: true,
		exclude_tunnel: true,
		exclude_ramp: true,
		max_road_class: "primary",
	})

	const withEntrance = deriveRoutableAccessHint({
		lat: 45.523,
		lon: -122.676,
		street: "NW St Helens Rd",
		positions: [
			makePosition({ lat: 45.523, lon: -122.676, placement: AddressPlacement.Rooftop }),
			makePosition({ lat: 45.5235, lon: -122.675, placement: AddressPlacement.Entrance }),
		],
	})!

	const entrancePayload = toValhallaLocation(withEntrance)

	expect(entrancePayload.lat).toBe(45.5235)
	expect(entrancePayload.lon).toBe(-122.675)
	expect(entrancePayload.display_lat).toBe(45.523)
	expect(entrancePayload.display_lon).toBe(-122.676)
	expect(entrancePayload.preferred_side).toBe("same")
})

test("toGraphHopperHint, toGraphHopperRoutePayload, and toOSRMHint serialize router fields accurately", () => {
	const hint = deriveRoutableAccessHint({
		lat: 47.052067,
		lon: -122.900205,
		street: "Washington St NE",
		accessRoad: "Franklin St NE",
		streetSegmentSide: "L",
	})!

	expect(sideOfStreetFromSegment("L")).toBe(SideOfStreet.Left)
	expect(sideOfStreetFromSegment("R")).toBe(SideOfStreet.Right)
	expect(sideOfStreetFromSegment(null)).toBe(SideOfStreet.Either)

	const gh = toGraphHopperHint(hint)

	expect(gh).toEqual({
		point: [-122.900205, 47.052067],
		pointHint: "Franklin St NE",
		curbside: "left",
		snapPrevention: ["bridge", "tunnel", "ferry", "motorway"],
	})

	const batch = toGraphHopperRoutePayload([hint])

	expect(batch.point_hints).toEqual(["Franklin St NE"])
	expect(batch.curbsides).toEqual(["left"])
	expect(batch.snap_prevention).toEqual(["bridge", "tunnel", "ferry", "motorway"])

	expect(toOSRMHint(hint)).toEqual({
		coordinate: [-122.900205, 47.052067],
		approach: "curb",
		supportsStreetHint: false,
	})
})
