// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Row schemas for the enriched OpenStreetMap Parquet staging partitions produced
 * by `hrt extract` and `assign-wof-staging`.
 */

/**
 * The five Hive-partitioned staging kinds emitted by `hrt extract`.
 */
export const StagingKind = {
	Address: "address",
	Road: "road",
	POI: "poi",
	Place: "place",
	Feature: "feature",
} as const

export type StagingKind = (typeof StagingKind)[keyof typeof StagingKind]

/**
 * Resolution of H3 cells written into `layer_coverage` by every staging consumer.
 */
export const STAGING_COVERAGE_H3_RESOLUTION = 6

/**
 * Resolution of H3 cells stored on row-level spatial spine columns.
 */
export const STAGING_SPINE_H3_RESOLUTION = 9

/**
 * Enrichment columns appended to every staging row by `assign-wof-staging`.
 */
export interface StagingWOFEnrichment {
	/**
	 * Ordered Who's On First place IDs containing the row, smallest bounding-box area first.
	 */
	wofIDs: number[]
	/**
	 * Containment evidence basis: `"boundary"`, `"bbox"`, `"none"`, or `null` when unenriched.
	 */
	wofBasis: string | null
	/**
	 * Concorded Who's On First place ID from Wikidata or INSEE, or `null`.
	 */
	concordedWOFID: number | null
	/**
	 * Concordance source (`"wikidata"` or `"insee"`), or `null`.
	 */
	concordanceBasis: string | null
}

/**
 * One row from `kind=address/country=<cc>/part-*.parquet`.
 */
export interface StagingAddressRow extends StagingWOFEnrichment {
	elementType: string
	elementID: number
	geometryKind: string
	country: string | null
	lat: number
	lon: number
	housenumber: string | null
	housename: string | null
	street: string | null
	place: string | null
	unit: string | null
	flats: string | null
	postcode: string | null
	city: string | null
	suburb: string | null
	subdistrict: string | null
	district: string | null
	province: string | null
	state: string | null
	countryTag: string | null
	interpolation: string | null
	name: string | null
	isBuilding: boolean
	tagsJSON: string
}

/**
 * One row from `kind=road/country=<cc>/part-*.parquet`.
 */
export interface StagingRoadRow extends StagingWOFEnrichment {
	elementType: string
	elementID: number
	country: string | null
	name: string | null
	highway: string
	refTag: string | null
	startLat: number
	startLon: number
	midLat: number
	midLon: number
	endLat: number
	endLon: number
	lengthM: number
	nodeIDs: string[]
	addrPostcode: string | null
	addrCity: string | null
	tagsJSON: string
}

/**
 * One row from `kind=poi/country=<cc>/part-*.parquet`.
 */
export interface StagingPOIRow extends StagingWOFEnrichment {
	elementType: string
	elementID: number
	country: string | null
	name: string | null
	category: string
	primaryTag: string
	wikidata: string | null
	brandWikidata: string | null
	lat: number
	lon: number
	addrHousenumber: string | null
	addrStreet: string | null
	addrPostcode: string | null
	addrCity: string | null
	tagsJSON: string
}

/**
 * One row from `kind=place/country=<cc>/part-*.parquet`.
 */
export interface StagingPlaceRow extends StagingWOFEnrichment {
	elementType: string
	elementID: number
	country: string | null
	place: string | null
	adminLevel: string | null
	boundary: string | null
	name: string | null
	wikidata: string | null
	population: number | null
	lat: number
	lon: number
	bboxW: number
	bboxS: number
	bboxE: number
	bboxN: number
	tagsJSON: string
}

/**
 * One row from `kind=feature/country=<cc>/part-*.parquet`.
 */
export interface StagingFeatureRow extends StagingWOFEnrichment {
	collection: string
	elementType: string
	elementID: number
	geometryKind: string
	country: string | null
	name: string | null
	kindTag: string
	lat: number
	lon: number
	bboxW: number
	bboxS: number
	bboxE: number
	bboxN: number
	tagsJSON: string
}
