// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The application's data shapes — the messy record that goes in and the canonical entity that comes out.
 *   Plain interfaces over the `@mailwoman/record` types.
 */

import type { OrganizationName, PersonName, PostalAddress } from "@mailwoman/record"
import type { ResolutionTier } from "@mailwoman/sdk/wire/geocode"

/**
 * A single source record: one row of a messy contact/organization dataset, after normalization.
 */
export interface SourceRecord {
	/**
	 * Stable identifier within the input (row id, primary key…).
	 */
	id: string
	/**
	 * Provenance: which file / dataset this came from.
	 */
	source: string | null
	/**
	 * Parsed person name, when the record is a contact.
	 */
	name: PersonName | null
	/**
	 * Canonicalized organization name, when the record is an org.
	 */
	organization: OrganizationName | null
	/**
	 * The address, normalized + (ideally) geocoded.
	 */
	address: PostalAddress | null
	phone: string | null
	email: string | null
	/**
	 * Additional secondary-identifier fields, normalized.
	 *
	 * Anything that helps tell two records apart or confirm they're the same beyond
	 * name/org/address/phone (an authorized-official name, a provider taxonomy, a license number…).
	 *
	 * Used as extra comparisons + corroborators when the model is built with matching `discriminators`.
	 * Keyed by a stable field name the model references.
	 */
	attributes: Record<string, string> | null
	/**
	 * The original row, verbatim, for audit.
	 */
	raw: Record<string, string> | null
}

/**
 * A resolved canonical entity: a cluster of source records judged to be the same real-world thing.
 */
export interface ResolvedEntity {
	/**
	 * Identifier assigned to the entity.
	 */
	id: string
	/**
	 * The source records that resolved to this entity.
	 */
	records: SourceRecord[]
	/**
	 * The most complete record, used as the entity's canonical face.
	 */
	representative: SourceRecord
	/**
	 * The entity's location, from the representative's geocode.
	 */
	coordinate: { latitude: number; longitude: number } | null
	/**
	 * Weakest within-cluster link weight in bits, measuring the least-supported
	 * link in the cluster; `null` for a singleton.
	 */
	cohesion: number | null
}

/**
 * The three reconciliation buckets an entity can fall into.
 */
export type ReconciliationBucket = "enrolled" | "eligible-not-enrolled" | "funded-not-eligible"

export interface EntityGeoData {
	entityID: string
	sourceIDs: string[]
	recordCount: number
	cohesion: number | null
	sources: string[]
	name: string | null
	organization: string | null
	address: string | null
	geocodeTier: ResolutionTier | null
	bucket: ReconciliationBucket | null
}

/**
 * Feature properties the map renderer consumes — {@link EntityGeoData} with every
 * field optional, plus an unconstrained `bucket`.
 *
 * The renderer assigns a color per distinct bucket value in first-seen order and builds
 * its legend from that set, so a bucket is any categorical label rather than only a
 * {@link ReconciliationBucket}; and a collection assembled from something other than resolved
 * entities (raw address points, links read back from a file) have no entity id or display name.
 */
export type MapFeatureData = Partial<Omit<EntityGeoData, "bucket">> & { bucket?: string | null }

// #endregion
