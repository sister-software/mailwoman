// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Export resolved entities as GeoJSON — the bridge to QGIS and any web map.
 *
 *   Each entity becomes a Point at its resolved coordinate, carrying the properties an analyst needs:
 *   the count of records merged into it, how tightly (cohesion), the canonical name/org/address
 *   and the geocode tier (so rooftop-precise entities can be styled apart from admin-centroid guesses).
 *   Entities without a coordinate are omitted (a Point feature needs one).
 */

import { formatPersonName } from "@mailwoman/record/name"
import {
	createFeature,
	createFeatureCollection,
	type GeoFeature,
	type GeoFeatureCollection,
	type PointLiteral,
} from "@mailwoman/spatial"

import type { EntityGeoData, ResolvedEntity, SourceRecord } from "#types"

/**
 * Assemble a display name from a record's parsed person name, if any.
 */
function displayName(record: SourceRecord): string | null {
	return formatPersonName(record.name ?? null) || null
}

/**
 * One entity → one GeoJSON Point feature.
 *
 * `extra` merges over (and may override) the standard properties.
 * The reconciliation flow adds its `bucket` and swaps the display name for the
 * representative's org-or-person form.
 */
export function entityAsFeature(
	entity: ResolvedEntity,
	extra?: Partial<EntityGeoData>
): GeoFeature<PointLiteral, EntityGeoData> {
	const rep = entity.representative

	return createFeature<PointLiteral, EntityGeoData>(
		{
			type: "Point",
			coordinates: [entity.coordinate!.longitude, entity.coordinate!.latitude],
		},
		{
			entityID: entity.id,
			recordCount: entity.records.length,
			cohesion: entity.cohesion,
			sourceIDs: entity.records.map((r) => r.id),
			// Distinct provenance labels the entity's records span.
			// An entity with ≥2 is a cross-dataset link.
			sources: [...new Set(entity.records.map((r) => r.source).filter((s): s is string => !!s))].toSorted(),
			name: displayName(rep),
			organization: rep.organization?.canonical ?? null,
			address: rep.address?.formatted ?? null,
			geocodeTier: rep.address?.geocode?.tier ?? null,
			bucket: null,
			...extra,
		}
	)
}

/**
 * Convert resolved entities into a GeoJSON `FeatureCollection` of points, ready for QGIS.
 *
 * Entities with no resolved coordinate are skipped.
 */
export function toGeoJSON(entities: readonly ResolvedEntity[]): GeoFeatureCollection<PointLiteral, EntityGeoData> {
	return createFeatureCollection(
		entities.filter((entity) => entity.coordinate).map((entity) => entityAsFeature(entity))
	)
}
