// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { aggregateIndiaPostCSVText, mergeIndiaPostBoundaryGeoJSON } from "#tools/pipeline/in/indiapost"

const SAMPLE_CSV = [
	"circlename,regionname,divisionname,officename,pincode,officetype,delivery,district,statename,latitude,longitude",
	'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Sahakaranagar S.O",560092,SO,Delivery,"BENGALURU URBAN",KARNATAKA,13.0520556,77.5990833',
	'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Kodigehalli B.O",560092,BO,Delivery,"BENGALURU URBAN",KARNATAKA,12.9751620,77.4673290',
	'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Amruthahalli B.O",560092,BO,Delivery,"BENGALURU URBAN",KARNATAKA,13.0568920,77.5985430',
	'"Karnataka Circle","Bengaluru HQ","Bengaluru West","Malleswaram West S.O",560055,SO,Delivery,"BENGALURU URBAN",KARNATAKA,13.0090490,77.5628670',
	'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Vidyanagara B.O",562157,BO,Delivery,"BENGALURU RURAL",KARNATAKA,13.1600000,77.6600000',
	'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Chikkajala B.O",562157,BO,Delivery,"BENGALURU RURAL",KARNATAKA,13.0900000,77.6500000',
	'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Missing Coord B.O",562157,BO,Delivery,"BENGALURU RURAL",KARNATAKA,NA,NA',
	'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Swapped Coord B.O",562157,BO,Delivery,"BENGALURU RURAL",KARNATAKA,77.6500000,13.1600000',
	'"Bad","Row","Bad","Invalid PIN",000123,BO,Delivery,"X",X,13.0,77.5',
].join("\n")

describe("aggregateIndiaPostCSVText", () => {
	it("computes distinct median centroids and envelopes for Bengaluru PINs while rejecting NA, swapped, and invalid rows", () => {
		const { records, stats } = aggregateIndiaPostCSVText(SAMPLE_CSV)

		expect(stats.read).toBe(9)
		expect(stats.validCoordinates).toBe(6)
		expect(stats.skippedNoCoordinate).toBe(1)
		expect(stats.skippedOutOfBounds).toBe(1)
		expect(stats.skippedInvalidPIN).toBe(1)
		expect(records).toHaveLength(3)

		const pin560055 = records.find((r) => r.pincode === "560055")!
		const pin560092 = records.find((r) => r.pincode === "560092")!
		const pin562157 = records.find((r) => r.pincode === "562157")!

		expect(pin560055.latitude).toBeCloseTo(13.009049, 5)
		expect(pin560055.longitude).toBeCloseTo(77.562867, 5)

		// Median of [12.975162, 13.0520556, 13.056892] is 13.0520556.
		expect(pin560092.latitude).toBeCloseTo(13.0520556, 5)
		expect(pin560092.minLat).toBeCloseTo(12.975162, 5)
		expect(pin560092.maxLat).toBeCloseTo(13.056892, 5)
		expect(pin560092.locatedOfficeCount).toBe(3)

		expect(pin562157.latitude).toBeCloseTo(13.125, 4)
		expect(pin562157.officeCount).toBe(4)
		expect(pin562157.locatedOfficeCount).toBe(2)

		// All three Bengaluru PINs have distinct centroids (unlike GeoNames's single shared 13.2257, 77.575).
		expect(pin560055.latitude).not.toBeCloseTo(pin560092.latitude, 2)
		expect(pin560092.latitude).not.toBeCloseTo(pin562157.latitude, 2)
	})

	it("merges polygon bounding boxes from India Post Boundary GeoJSON", () => {
		const { records, stats } = aggregateIndiaPostCSVText(SAMPLE_CSV)

		const geoJSON = stringifyJSON({
			type: "FeatureCollection",
			features: [
				{
					type: "Feature",
					properties: {
						Pincode: "560055",
						Division: "Bengaluru West",
						Circle: "Karnataka",
					},
					geometry: {
						type: "Polygon",
						coordinates: [
							[
								[77.54, 12.99],
								[77.58, 12.99],
								[77.58, 13.03],
								[77.54, 13.03],
								[77.54, 12.99],
							],
						],
					},
				},
			],
		})

		const merged = mergeIndiaPostBoundaryGeoJSON(records, geoJSON, stats)
		const pin560055 = merged.find((r) => r.pincode === "560055")!

		expect(stats.polygonBboxesApplied).toBe(1)
		expect(pin560055.hasPolygonBbox).toBe(true)
		expect(pin560055.minLat).toBe(12.99)
		expect(pin560055.maxLat).toBe(13.03)
		expect(pin560055.minLon).toBe(77.54)
		expect(pin560055.maxLon).toBe(77.58)
	})

	it("prefers Delivery offices over Non Delivery branch office outliers and falls back when only Non Delivery rows exist", () => {
		const csv = [
			"circlename,regionname,divisionname,officename,pincode,officetype,delivery,district,statename,latitude,longitude",
			'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Sahakaranagar S.O",560092,PO,Delivery,"BENGALURU URBAN",KARNATAKA,13.0520556,77.5990833',
			'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Byatarayanapura B.O",560092,BO,Non Delivery,"BENGALURU URBAN",KARNATAKA,12.9497880,77.5411620',
			'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Kodigehalli B.O",560092,BO,Non Delivery,"BENGALURU URBAN",KARNATAKA,12.9751620,77.4673290',
			'"Karnataka Circle","Bengaluru HQ","Bengaluru West","Counter Only S.O",560099,PO,Non Delivery,"BENGALURU URBAN",KARNATAKA,12.8399000,77.6770000',
		].join("\n")

		const { records } = aggregateIndiaPostCSVText(csv)
		const pin560092 = records.find((r) => r.pincode === "560092")!
		const pin560099 = records.find((r) => r.pincode === "560099")!

		// Non Delivery namesake B.O. rows must not pull 560092 away from its Delivery S.O.
		expect(pin560092.latitude).toBeCloseTo(13.0520556, 5)
		expect(pin560092.longitude).toBeCloseTo(77.5990833, 5)
		expect(pin560092.locatedOfficeCount).toBe(1)

		// A PIN with zero Delivery offices still falls back to its Non Delivery office.
		expect(pin560099.latitude).toBeCloseTo(12.8399, 4)
		expect(pin560099.locatedOfficeCount).toBe(1)
	})

	it("rejects office coordinates outside their declared WOF state or district extent", () => {
		const csv = [
			"circlename,regionname,divisionname,officename,pincode,officetype,delivery,district,statename,latitude,longitude",
			'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Sahakaranagar S.O",560092,PO,Delivery,"BENGALURU URBAN",KARNATAKA,13.0520556,77.5990833',
			'"Gujarat Circle","North Gujarat","Patan","Corrupted Patan B.O",384241,BO,Delivery,"PATAN",GUJARAT,15.5930000,72.6680000',
			'"Uttar Pradesh Circle","Lucknow HQ","Ghaziabad","Corrupted Noida H.O",201301,HO,Delivery,"GAUTAM BUDDHA NAGAR",UTTAR PRADESH,26.5487200,78.5489700',
		].join("\n")

		const adminBounds = {
			states: new Map([
				["karnataka", { minLat: 11.5, maxLat: 18.5, minLon: 74, maxLon: 78.6 }],
				["gujarat", { minLat: 20.1, maxLat: 24.7, minLon: 68.1, maxLon: 74.5 }],
				["uttar pradesh", { minLat: 23.8, maxLat: 30.4, minLon: 77, maxLon: 84.6 }],
			]),
			districts: new Map([
				["bengaluru urban", { minLat: 12.6, maxLat: 13.2, minLon: 77.3, maxLon: 77.9 }],
				["gautam buddha nagar", { minLat: 28.1, maxLat: 28.7, minLon: 77.3, maxLon: 77.8 }],
			]),
		}

		const { records, stats } = aggregateIndiaPostCSVText(csv, { adminBounds })

		expect(stats.skippedOutsideState).toBe(1)
		expect(stats.skippedOutsideDistrict).toBe(1)
		expect(records.map((r) => r.pincode)).toEqual(["560092"])
	})
})
