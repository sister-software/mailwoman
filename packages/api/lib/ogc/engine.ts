// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The engine the OGC routes delegate to.
 *
 *   The routes own validation, the collection and `bbox` filters, `limit` and the response envelope.
 *   The engine answers one query with every match it found, and lists the
 *   collections its opened layers serve.
 */

import type { S42ElementMap } from "@mailwoman/codex/address/crosswalk"
import type { AddressPosition, GeocodeProfile, GeocodeResultKind } from "@mailwoman/core/geocode"
import type { LayerTerms } from "@mailwoman/core/layers/provenance"
import type { AddressPlacement, AddressPositionPreference } from "@mailwoman/core/resolver"

import type { OGCBBox } from "#ogc/bbox"
import type { OGCCollectionID } from "#ogc/collections"
import type { OGCSearchComponents } from "#ogc/schema"

/**
 * One gazetteer place a collection serves as an item.
 */
export interface OGCItem {
	/**
	 * The place's WOF id, the number in its place ID `wof:<id>`.
	 */
	wofID: number
	name: string
	placetype: string
	/**
	 * The ISO 3166-1 alpha-2 code the gazetteer records, or null when it records none.
	 */
	countryCode: string | null
	lon: number
	lat: number
	/**
	 * The label `/search` gives the same place: its name, ancestors and country.
	 */
	displayName: string
}

/**
 * One page of a collection's items.
 */
export interface OGCItemPageRequest {
	/**
	 * Keep only places whose point lies inside the box, or every place when null.
	 */
	bbox: OGCBBox | null
	/**
	 * Start after the place with this WOF id, or at the first place when null.
	 */
	after: number | null
	limit: number
}

/**
 * The reader behind a collection's `/items` routes.
 */
export interface OGCItemSource {
	/**
	 * The places the request selects, in ascending WOF id order, at most `limit` of them.
	 */
	page(request: OGCItemPageRequest): Promise<OGCItem[]>
	/**
	 * The place with this WOF id, or null when the collection holds no such place.
	 */
	item(wofID: number): Promise<OGCItem | null>
}

/**
 * A collection the engine serves, and the regions its layers cover.
 */
export interface OGCServedCollection {
	id: OGCCollectionID
	/**
	 * The regions that have a layer the engine opened for this collection, such as `FR` or `US-TX`.
	 *
	 * Null when the collection isn't divided by region, as for the worldwide gazetteer.
	 */
	regions: readonly string[] | null
	/**
	 * The reader that serves the collection's items, absent for a collection without `/items`.
	 */
	items?: OGCItemSource
	/**
	 * The manifests of the layers behind the collection.
	 * Its license and source links come from them.
	 *
	 * An empty array means no layer backs the collection.
	 * Absent means the engine read no manifest for it, and the description states that.
	 */
	layers?: readonly LayerTerms[]
	/**
	 * The regions with a layer database whose `layer_manifest` the engine couldn't read, absent or unreadable.
	 *
	 * Such a layer contributes no link, and the description states the count.
	 */
	unreadRegions?: number
}

/**
 * One match for a `/search` query.
 */
export interface OGCSearchHit {
	collectionID: OGCCollectionID
	/**
	 * Whether the match identifies an addressable object (`address`) or a spatial grid
	 * or coordinate reference (`grid_reference`).
	 */
	kind?: GeocodeResultKind
	lon: number
	lat: number
	/**
	 * Altitude in meters above the geoid, present for 3D volumetric tiers such as `spatial-id`.
	 */
	altitudeM?: number
	/**
	 * Vertical altitude interval `[minAltitudeM, maxAltitudeM]` in meters above the geoid.
	 *
	 * Present for 3D volumetric tiers such as `spatial-id` and omitted for 2D tiers.
	 */
	altitudeBoundsM?: readonly [number, number]
	displayName: string
	/**
	 * The engine's ranking score for the match, or null when the engine measured none.
	 */
	score: number | null
	/**
	 * Why `score` is null, absent when it holds a value.
	 */
	scoreUnmeasured?: string
	/**
	 * The gazetteer place ID of a place match, such as `wof:85975673`.
	 *
	 * Absent for an address, a street or a plus code, and for a place the gazetteer gave no ID.
	 */
	placeID?: string
	/**
	 * The gazetteer placetype of a place match, such as `locality` or `postalcode`.
	 *
	 * Absent for an address, a street or a plus code.
	 */
	placetype?: string
	/**
	 * Publisher canonical record identifier for an address match, such as an
	 * Ordnance Survey `UPRN` or a customer record ID.
	 *
	 * Absent when the answering address-point layer records none.
	 */
	sourceRecordID?: string
	/**
	 * Structured publisher external identifiers for an address match, such as `{ uprn, usrn, toid }`.
	 *
	 * Absent when the answering address-point layer records none.
	 */
	externalIDs?: Readonly<Record<string, string>>
	/**
	 * Coordinate source for an address or street match, such as `OS Places API (DPA)`.
	 *
	 * Absent when the answering tier recorded no coordinate source.
	 */
	source?: string
	/**
	 * License identifier for the match's source data, such as `ODbL-1.0`.
	 *
	 * Absent when the engine recorded no per-feature license.
	 */
	license?: string
	/**
	 * Attribution notice for the match's data source, present when the source requires credit.
	 */
	attribution?: string
	/**
	 * Normalized coordinate placement class (`entrance`, `rooftop`, `parcel`, `access`, `unknown`),
	 * absent when unrecorded or not an address-point match.
	 */
	placement?: AddressPlacement
	/**
	 * Input dataset snapshot date (`YYYY-MM-DD`) from `layer_manifest.source_snapshot_date`.
	 * Absent when unrecorded.
	 */
	sourceSnapshotDate?: string
	/**
	 * Structured ISO 19160-1 aligned address components present on the match.
	 * Absent when no structured component was parsed or resolved.
	 */
	components?: OGCSearchComponents
	/**
	 * Optional ISO 19160-4 / UPU S42 `U40.*` delivery-point elements derived from `components`.
	 * Present only when requested with `includeISO19160Part4`.
	 */
	iso19160Part4?: S42ElementMap
	/**
	 * Ranked address-point candidate coordinates, present only when requested with `includePositions`.
	 */
	positions?: readonly AddressPosition[]
}

/**
 * Optional query controls passed to {@link OGCEngine.search}.
 */
export interface OGCSearchOptions {
	/**
	 * Whether to include ranked address-point `positions` on address features.
	 */
	includePositions?: boolean
	/**
	 * Whether to include ISO 19160-4 / UPU S42 `U40.*` delivery-point elements on matching features.
	 */
	includeISO19160Part4?: boolean
	/**
	 * Preferred address-point placement class when multiple candidates share one key.
	 */
	positionPreference?: AddressPositionPreference
	/**
	 * Response profile (`"functional"` by default).
	 *
	 * Under `"legal"`, bare spatial grid references withhold coordinates.
	 */
	profile?: GeocodeProfile
}

/**
 * The engine behind the OGC routes.
 */
export interface OGCEngine {
	/**
	 * The collections the engine serves, in the order `/collections` lists them.
	 */
	readonly collections: readonly OGCServedCollection[]
	/**
	 * Every match for `q`, best first.
	 *
	 * An empty array means the engine found no match.
	 */
	search(q: string, options?: OGCSearchOptions): Promise<OGCSearchHit[]>
}
