// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The collections the OGC surface can describe, and the engine output each one holds.
 *
 *   A collection groups the answers one kind of serving layer produces.
 *   The geocoder reports which tier placed a coordinate, so the tier decides the collection.
 *
 *   The running engine lists only the collections whose layers it opened,
 *   and `/collections` serves that list.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"
import type { RegionDatabaseProvider, RegionLayerDatabase } from "@mailwoman/core/resolver"

import type { OGCServedCollection } from "#ogc/engine"

type ResolutionTier = GeocodeResult["resolution_tier"]

/**
 * The table maps each collection's name to its id.
 */
export const OGCCollectionID = {
	Addresses: "addresses",
	Streets: "streets",
	Venues: "venues",
	Postcodes: "postcodes",
	Places: "places",
	PlusCodes: "plus-codes",
	DIGIPIN: "digipin",
	SpatialID: "spatial-id",
} as const

export type OGCCollectionID = (typeof OGCCollectionID)[keyof typeof OGCCollectionID]

/**
 * The fixed title and description of one collection.
 */
export interface OGCCollectionEntry {
	title: string
	description: string
}

/**
 * The title and description of every collection.
 */
export const OGC_COLLECTION_CATALOG: Readonly<Record<OGCCollectionID, OGCCollectionEntry>> = {
	[OGCCollectionID.Addresses]: {
		title: "Addresses",
		description:
			"House-grade coordinates: a matched address point, or a point interpolated along a street's address range.",
	},
	[OGCCollectionID.Streets]: {
		title: "Streets",
		description: "Street centroids, answering a street named without a house number.",
	},
	[OGCCollectionID.Venues]: {
		title: "Venues",
		description: "Points of interest and landmarks matched by name against an opened POI database.",
	},
	[OGCCollectionID.Postcodes]: {
		title: "Postcodes",
		description: "Postcode places from the gazetteer, located at the postcode's own coordinate.",
	},
	[OGCCollectionID.Places]: {
		title: "Places",
		description: "Gazetteer places: localities, districts, counties, regions and countries.",
	},
	[OGCCollectionID.PlusCodes]: {
		title: "Plus codes",
		description: "Open Location Codes the engine decodes to the center of their area. No data layer backs it.",
	},
	[OGCCollectionID.DIGIPIN]: {
		title: "DIGIPIN",
		description:
			"India Post Digital Postal Index Numbers the engine decodes to the center of their cell. No data layer backs it.",
	},
	[OGCCollectionID.SpatialID]: {
		title: "Spatial ID",
		description:
			"Japan Ouranos Spatial ID v1.2 3D voxels the engine decodes to the center of their volume with vertical bounds. No data layer backs it.",
	},
}

/**
 * The collection that holds an answer the geocoder placed at `tier`.
 *
 * @returns Null for a tier no collection holds, such as bare coordinates, H3 cells, or geohashes.
 */
export function collectionOfTier(tier: ResolutionTier): OGCCollectionID | null {
	switch (tier) {
		case "address_point":
		case "interpolated":
			return OGCCollectionID.Addresses
		case "intersection":
		case "street":
			return OGCCollectionID.Streets
		case "venue":
			return OGCCollectionID.Venues
		case "postcode":
			return OGCCollectionID.Postcodes
		case "admin":
			return OGCCollectionID.Places
		case "plus_code":
			return OGCCollectionID.PlusCodes
		case "digipin":
			return OGCCollectionID.DIGIPIN
		case "spatial_id":
			return OGCCollectionID.SpatialID
		case "coordinate":
		case "h3":
		case "geohash":
			return null
	}
}

/**
 * The collection that holds a gazetteer place of `placetype`.
 */
export function collectionOfPlacetype(placetype: string): OGCCollectionID {
	return placetype === "postalcode" ? OGCCollectionID.Postcodes : OGCCollectionID.Places
}

/**
 * One region-keyed provider of street-tier layers, and the keys to ask it for.
 */
export interface RegionLayerProbe {
	provider: Pick<RegionDatabaseProvider, "for" | "layerDatabases">
	keys: Iterable<string>
	/**
	 * The region code a key names in a collection description, such as `US-TX` for the key `tx`.
	 */
	regionOf: (key: string) => string
}

/**
 * One database file a region's layer reads, and the collection it serves.
 */
export interface RegionLayerFile extends RegionLayerDatabase {
	collection: OGCCollectionID
	/**
	 * The region code, such as `US-TX`.
	 */
	region: string
}

/**
 * The collection each street-tier database serves.
 */
const COLLECTION_OF_TIER: Readonly<Record<RegionLayerDatabase["tier"], OGCCollectionID>> = {
	addressPoints: OGCCollectionID.Addresses,
	interpolation: OGCCollectionID.Addresses,
	streetCentroids: OGCCollectionID.Streets,
}

/**
 * The database files every probed region reads, from providers that report them.
 *
 * A provider without `layerDatabases` reports none, and its regions count as unread.
 */
export function regionLayerFiles(probes: readonly RegionLayerProbe[]): RegionLayerFile[] {
	const files: RegionLayerFile[] = []

	for (const { provider, keys, regionOf } of probes) {
		for (const key of keys) {
			for (const database of provider.layerDatabases?.(key) ?? []) {
				files.push({ ...database, collection: COLLECTION_OF_TIER[database.tier], region: regionOf(key) })
			}
		}
	}

	return files
}

/**
 * What the opened gazetteer and optional POI databases hold, for the collections they back.
 */
export interface GazetteerHoldings {
	/**
	 * Whether the gazetteer holds at least one postcode place.
	 */
	postcodes: boolean
	/**
	 * Whether a POI database was opened for venue matching.
	 *
	 * Absent or false omits the `venues` collection.
	 */
	venues?: boolean
}

/**
 * The collections an engine serves, from the layers its providers opened.
 *
 * The gazetteer is always open, because the engine refuses to start without one,
 * so places, plus codes, DIGIPIN, and Spatial ID are always served.
 * Postcodes are served when the gazetteer holds postcode places.
 *
 * Venues are served only when an operator opens a POI database.
 *
 * Addresses and streets are served when some region has an address-point, interpolation
 * or street-centroid layer, and their descriptions name those regions.
 *
 * A collection no region has a layer for is left out of the list.
 *
 * A provider opens a region's layers when asked for the region.
 * A query for that region would open them as well.
 */
export function servedCollections(
	probes: readonly RegionLayerProbe[],
	gazetteer: GazetteerHoldings
): OGCServedCollection[] {
	const addressRegions = new Set<string>()
	const streetRegions = new Set<string>()

	for (const { provider, keys, regionOf } of probes) {
		for (const key of keys) {
			const databases = provider.for(key)

			if (databases.addressPoints || databases.interpolation) {
				addressRegions.add(regionOf(key))
			}

			if (databases.streetCentroids) {
				streetRegions.add(regionOf(key))
			}
		}
	}

	const served: OGCServedCollection[] = []

	if (addressRegions.size) {
		served.push({ id: OGCCollectionID.Addresses, regions: [...addressRegions].toSorted() })
	}

	if (streetRegions.size) {
		served.push({ id: OGCCollectionID.Streets, regions: [...streetRegions].toSorted() })
	}

	if (gazetteer.venues) {
		served.push({ id: OGCCollectionID.Venues, regions: null })
	}

	if (gazetteer.postcodes) {
		served.push({ id: OGCCollectionID.Postcodes, regions: null })
	}

	served.push(
		{ id: OGCCollectionID.Places, regions: null },
		{ id: OGCCollectionID.PlusCodes, regions: null },
		{ id: OGCCollectionID.DIGIPIN, regions: null },
		{ id: OGCCollectionID.SpatialID, regions: null }
	)

	return served
}
