// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { deriveRoutableAccessHint } from "@mailwoman/core/geocode/access-hint"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { expect, test } from "vitest"

import {
	calculateMultimodalShipment,
	ISO_14083_AIR_UPLIFT_KM,
	ISO_14083_ROAD_PLANNED_DETOUR,
	renderMultimodalReportMarkdown,
} from "#tools/dev-tools/logistics/sfd/calculator"
import {
	loadEmissionFactorTable,
	UK_DESNZ_2024_FACTORS,
	US_EPA_2024_FACTORS,
	validateEmissionFactorTable,
} from "#tools/dev-tools/logistics/sfd/factors"
import {
	AirGreatCircleProvider,
	buildValhallaTruckRouteRequest,
	createOSMMaritimeSeaProvider,
	EstimatedRoadCircuityProvider,
	MaritimeWaypointSeaProvider,
	StubRailRouteProvider,
} from "#tools/dev-tools/logistics/sfd/providers"
import {
	DistanceMethod,
	type EmissionFactorTable,
	type RoadRouteProvider,
	TransportMode,
} from "#tools/dev-tools/logistics/sfd/types"

test("default factor tables pass validation and embed zero proprietary GLEC IP", () => {
	expect(() => validateEmissionFactorTable(UK_DESNZ_2024_FACTORS)).not.toThrow()
	expect(() => validateEmissionFactorTable(US_EPA_2024_FACTORS)).not.toThrow()
	expect(UK_DESNZ_2024_FACTORS.license).toBe("OGL-UK-3.0")
	expect(US_EPA_2024_FACTORS.license).toBe("LicenseRef-USGov-Public-Domain")
	expect(UK_DESNZ_2024_FACTORS.source).not.toMatch(/Smart Freight|GLEC/i)
	expect(US_EPA_2024_FACTORS.source).not.toMatch(/Smart Freight|GLEC/i)
})

test("validateEmissionFactorTable rejects inconsistent WTT + TTW != WTW rows", () => {
	const broken: EmissionFactorTable = {
		id: "broken-table",
		name: "Broken",
		source: "Test",
		version: "1",
		license: "CC0-1.0",
		attribution: "Test",
		factors: [
			{
				mode: TransportMode.Road,
				vehicleClass: "hgv_articulated_diesel",
				unit: "gCO2e_per_tkm",
				wtt: 10,
				ttw: 50,
				wtw: 75,
			},
		],
	}

	expect(() => validateEmissionFactorTable(broken)).toThrow(/violates WTT \+ TTW = WTW/)
})

test("ISO 14083 calculator applies +95 km air uplift, 1.05 planned road detour, 1.0 primary odometer, and WTT + TTW = WTW", async () => {
	const fixedRoadProvider: RoadRouteProvider = {
		id: "stub-valhalla",
		routeRoad: () =>
			Promise.resolve({
				distanceKm: 100,
				method: DistanceMethod.PlannedRoute,
				providerID: "stub-valhalla",
				license: "ODbL-1.0",
				usesOSMData: true,
				uncertaintyFlags: [],
			}),
	}

	const report = await calculateMultimodalShipment(
		{
			laneID: "unit-iso-check",
			description: "Air + planned road + odometer road",
			cargoMassTonnes: 10,
			legs: [
				{
					legID: "air",
					mode: TransportMode.Air,
					vehicleClass: "air_cargo_long_haul",
					origin: { label: "LAX", point: { latitude: 33.9425, longitude: -118.408 } },
					destination: { label: "ORD", point: { latitude: 41.9786, longitude: -87.9048 } },
				},
				{
					legID: "road-planned",
					mode: TransportMode.Road,
					vehicleClass: "hgv_articulated_diesel",
					origin: { label: "A", point: { latitude: 41.9786, longitude: -87.9048 } },
					destination: { label: "B", point: { latitude: 41.8781, longitude: -87.6298 } },
				},
				{
					legID: "road-odo",
					mode: TransportMode.Road,
					vehicleClass: "hgv_articulated_diesel",
					origin: { label: "B", point: { latitude: 41.8781, longitude: -87.6298 } },
					destination: { label: "C", point: { latitude: 42.3314, longitude: -83.0458 } },
					primaryOdometerKm: 450,
				},
			],
		},
		{
			roadProvider: fixedRoadProvider,
			seaProvider: new MaritimeWaypointSeaProvider(),
			airProvider: new AirGreatCircleProvider(),
			factorTable: UK_DESNZ_2024_FACTORS,
		}
	)

	const airLeg = report.legs[0]!
	const plannedRoad = report.legs[1]!
	const odoRoad = report.legs[2]!

	expect(airLeg.distanceUpliftKm).toBe(ISO_14083_AIR_UPLIFT_KM)
	expect(airLeg.sfdKm).toBeCloseTo(airLeg.baseDistanceKm + ISO_14083_AIR_UPLIFT_KM, 1)
	expect(plannedRoad.distanceMultiplier).toBe(ISO_14083_ROAD_PLANNED_DETOUR)
	expect(plannedRoad.sfdKm).toBe(105)
	expect(odoRoad.distanceMultiplier).toBe(1)
	expect(odoRoad.sfdKm).toBe(450)
	expect(odoRoad.containsODbLDerivedData).toBe(false)
	expect(plannedRoad.containsODbLDerivedData).toBe(true)
	expect(report.containsODbLDerivedData).toBe(true)
	expect(report.licenses).toContain("ODbL-1.0")
	expect(report.totalWTWKgCO2e).toBeCloseTo(report.totalWTTKgCO2e + report.totalTTWKgCO2e, 2)

	const md = renderMultimodalReportMarkdown([report])

	expect(md).toContain("| unit-iso-check |")
})

test("OSM-coastline maritime wrapper propagates ODbL-1.0 while chokepoint graph stays non-ODbL", async () => {
	const osmSea = createOSMMaritimeSeaProvider("auto-sea-way", () =>
		Promise.resolve({ distanceKm: 10_800, waypoints: ["pacific"] })
	)

	const osmReport = await calculateMultimodalShipment(
		{
			laneID: "sea-osm-check",
			description: "OSM sea check",
			cargoMassTonnes: 20,
			legs: [
				{
					legID: "sea",
					mode: TransportMode.Sea,
					vehicleClass: "container_ship_average",
					origin: { label: "Shanghai", point: { latitude: 31.23, longitude: 121.47 } },
					destination: { label: "Long Beach", point: { latitude: 33.75, longitude: -118.21 } },
				},
			],
		},
		{
			roadProvider: new EstimatedRoadCircuityProvider(),
			seaProvider: osmSea,
			airProvider: new AirGreatCircleProvider(),
			factorTable: UK_DESNZ_2024_FACTORS,
		}
	)

	expect(osmReport.legs[0]?.distanceMultiplier).toBe(1)
	expect(osmReport.containsODbLDerivedData).toBe(true)
	expect(osmReport.licenses).toContain("ODbL-1.0")

	const cleanReport = await calculateMultimodalShipment(
		{
			laneID: "sea-clean-check",
			description: "Clean chokepoint sea check",
			cargoMassTonnes: 20,
			legs: [
				{
					legID: "sea",
					mode: TransportMode.Sea,
					vehicleClass: "container_ship_average",
					origin: { label: "Singapore", point: { latitude: 1.26, longitude: 103.82 } },
					destination: { label: "Hamburg", point: { latitude: 53.54, longitude: 9.97 } },
				},
			],
		},
		{
			roadProvider: new EstimatedRoadCircuityProvider(),
			seaProvider: new MaritimeWaypointSeaProvider(),
			airProvider: new AirGreatCircleProvider(),
			factorTable: US_EPA_2024_FACTORS,
		}
	)

	expect(cleanReport.containsODbLDerivedData).toBe(false)
	expect(cleanReport.licenses).not.toContain("ODbL-1.0")
	expect(cleanReport.legs[0]?.waypoints).toContain("suez")
})

test("loads external caller-supplied factor JSON and wires RoutableAccessHint into Valhalla payloads", async () => {
	await using scratch = await temporaryDirectory("sfd-factors-")
	const customPath = scratch.path("custom-factors.json")

	const customTable: EmissionFactorTable = {
		id: "customer-supplied-2026",
		name: "Customer External Table",
		source: "Enterprise Carrier Contract",
		version: "2026.1",
		license: "LicenseRef-Customer-Internal",
		attribution: "Provided by caller.",
		factors: [
			{
				mode: TransportMode.Road,
				vehicleClass: "hgv_articulated_diesel",
				unit: "gCO2e_per_tkm",
				wtt: 20,
				ttw: 80,
				wtw: 100,
			},
		],
	}

	await writeLocalJSONFile(customTable, customPath)

	const loaded = await loadEmissionFactorTable(customPath)

	expect(loaded.id).toBe("customer-supplied-2026")

	const hint = deriveRoutableAccessHint({
		lat: 34.006,
		lon: -118.198,
		positions: [
			{
				lat: 34.004,
				lon: -118.195,
				placement: "access",
				rawPlacement: "access",
				source: "bts-ntad",
				authority: "usdot",
				unit: null,
				distanceM: 0,
				chosen: true,
			},
		],
		accessRoad: "E 26th St",
		streetSegmentSide: "R",
		provenance: "bts-ntad",
	})

	expect(hint).not.toBeNull()

	const payload = buildValhallaTruckRouteRequest({
		origin: {
			label: "Hobart",
			latitude: 34.004,
			longitude: -118.195,
			canonicalCode: null,
			terminalID: null,
			sourceID: "bts",
			license: null,
		},
		destination: {
			label: "Ontario",
			latitude: 34.063,
			longitude: -117.65,
			canonicalCode: null,
			terminalID: null,
			sourceID: "caller",
			license: null,
		},
		originHint: hint ?? undefined,
		maxHeightMeters: 4.11,
	})

	expect(payload["costing"]).toBe("truck")
	expect(payload["costing_options"]).toEqual({ truck: { height: 4.11 } })
	expect((payload["locations"] as Array<Record<string, unknown>>)[0]?.["street"]).toBe("E 26th St")

	const railStub = new StubRailRouteProvider()

	await expect(
		railStub.routeRail({
			origin: {
				label: "A",
				latitude: 0,
				longitude: 0,
				canonicalCode: null,
				terminalID: null,
				sourceID: null,
				license: null,
			},
			destination: {
				label: "B",
				latitude: 1,
				longitude: 1,
				canonicalCode: null,
				terminalID: null,
				sourceID: null,
				license: null,
			},
		})
	).rejects.toThrow(/not configured/)
})
