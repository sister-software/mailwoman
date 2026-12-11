// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressPointLookup, RegionDatabases } from "@mailwoman/core/resolver"
import { expect, test } from "vitest"

import { collectionOfTier, OGCCollectionID, servedCollections } from "#index"

test("addresses list the regions with an opened layer, and streets are left out when no region has one", () => {
	const opened: Record<string, RegionDatabases> = { tx: { addressPoints: {} as AddressPointLookup } }

	const served = servedCollections(
		[
			{
				provider: { for: (key) => opened[key] ?? {} },
				keys: ["ak", "tx"],
				regionOf: (key) => `US-${key.toUpperCase()}`,
			},
		],
		{ postcodes: true }
	)

	expect(served).toEqual([
		{ id: OGCCollectionID.Addresses, regions: ["US-TX"] },
		{ id: OGCCollectionID.Postcodes, regions: null },
		{ id: OGCCollectionID.Places, regions: null },
		{ id: OGCCollectionID.PlusCodes, regions: null },
		{ id: OGCCollectionID.DIGIPIN, regions: null },
		{ id: OGCCollectionID.SpatialID, regions: null },
	])
})

test("postcodes and venues are left out when absent, and venues are served when enabled", () => {
	expect(servedCollections([], { postcodes: false }).map(({ id }) => id)).toEqual([
		OGCCollectionID.Places,
		OGCCollectionID.PlusCodes,
		OGCCollectionID.DIGIPIN,
		OGCCollectionID.SpatialID,
	])

	expect(servedCollections([], { postcodes: false, venues: false }).map(({ id }) => id)).toEqual([
		OGCCollectionID.Places,
		OGCCollectionID.PlusCodes,
		OGCCollectionID.DIGIPIN,
		OGCCollectionID.SpatialID,
	])

	expect(servedCollections([], { postcodes: true, venues: true })).toEqual([
		{ id: OGCCollectionID.Venues, regions: null },
		{ id: OGCCollectionID.Postcodes, regions: null },
		{ id: OGCCollectionID.Places, regions: null },
		{ id: OGCCollectionID.PlusCodes, regions: null },
		{ id: OGCCollectionID.DIGIPIN, regions: null },
		{ id: OGCCollectionID.SpatialID, regions: null },
	])
})

test("collectionOfTier maps venue, digipin, spatial_id, and plus_code to their collections", () => {
	expect(collectionOfTier("venue")).toBe(OGCCollectionID.Venues)
	expect(collectionOfTier("digipin")).toBe(OGCCollectionID.DIGIPIN)
	expect(collectionOfTier("spatial_id")).toBe(OGCCollectionID.SpatialID)
	expect(collectionOfTier("plus_code")).toBe(OGCCollectionID.PlusCodes)
	expect(collectionOfTier("coordinate")).toBeNull()
	expect(collectionOfTier("h3")).toBeNull()
	expect(collectionOfTier("geohash")).toBeNull()
})
