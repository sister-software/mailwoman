// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Types for the POI category taxonomy.
 *
 *   Categories come from two namespaces: the Overture Places `taxonomy` snapshot (shipped-tier data).
 *   The old `categories` property is dead as of Overture's Sept 2026 release, so only the new
 *   property is modeled), and the `mailwoman-infra` extension for street-furniture/infrastructure
 *   classes that exist only in ODbL sources (fire hydrants, post boxes) —
 *   recognized by the lexicon even when no build-local layer is present.
 */

declare const POICategoryIDBrand: unique symbol

/**
 * A category id, e.g. `hospital`, `gas_station`, `fire_hydrant`.
 *
 * Branded — cast via {@link toPOICategoryID}.
 */
export type POICategoryID = string & { readonly [POICategoryIDBrand]: true }

/**
 * Brand a raw string as a {@link POICategoryID}.
 *
 * Purely a compile-time assertion.
 */
export function toPOICategoryID(id: string): POICategoryID {
	return id as POICategoryID
}

/**
 * Which namespace a category belongs to.
 */
export const CategorySource = {
	/**
	 * The Overture Places `taxonomy` snapshot (cdla-Permissive-2.0).
	 */
	Overture: "overture",
	/**
	 * Mailwoman's infrastructure extension — data lives only in build-local (ODbL) layers.
	 */
	MailwomanInfra: "mailwoman-infra",
} as const

export type CategorySource = (typeof CategorySource)[keyof typeof CategorySource]

/**
 * One category node.
 */
export interface CategoryRecord {
	id: POICategoryID
	/**
	 * Human-readable display label, e.g. `Gas station`.
	 */
	label: string
	/**
	 * Ordered ancestry, top level first, ending with this category's own id.
	 */
	hierarchy: POICategoryID[]
	/**
	 * Overture "basic category" display tier, when the snapshot provides one.
	 */
	basicLabel: string | null
	/**
	 * The OSM tag this category maps to, `key=value` form (e.g. `amenity=hospital`) —
	 * consumed by the OverpassQL export emitter.
	 *
	 * Curated alongside the category.
	 * Not an Overture field.
	 */
	osmTag?: string
	source: CategorySource
	/**
	 * Overture `taxonomy.primary` leaf ids that roll up into this canonical category —
	 * i.e. the values a built `poi.db` stores.
	 *
	 * The seed taxonomy keys categories by curated ids (`supermarket`, `trail`),
	 * but the db stores Overture leaves (`grocery_store`, `hiking_trail`, …); this field
	 * maps one canonical id to one or more leaves, translating between the two namespaces.
	 * Omitted/empty ⇒ the id is its own probe id (identity — 21 of 23 seeds rely on that,
	 * e.g. `hospital` = Overture `hospital`).
	 *
	 * `mailwoman-infra` categories have no Overture leaf and abstain build-local,
	 * so they leave this omitted too.
	 */
	overtureCategories?: POICategoryID[]
	/**
	 * Keep the mapped Overture leaves as standalone categories as well.
	 *
	 * Used by umbrella query categories whose leaves remain independently meaningful
	 * (`place_of_worship` maps several faith-specific categories).
	 * Absent leaves aliases such as `supermarket` → `grocery_store` canonicalized as before.
	 */
	retainOvertureLeaves?: boolean
}

/**
 * One lexicon entry mapping a query phrase to a category.
 */
export interface SynonymEntry {
	/**
	 * The phrase as typed, lowercase, e.g. `drinking fountain`.
	 */
	phrase: string
	categoryID: POICategoryID
	/**
	 * BCP-47 locale filter, same semantics as `@mailwoman/variant-aliases`: omitted = unrestricted
	 * (matches any locale at confidence 1.0); present = 1.0 on exact locale, 0.5 on language-only.
	 */
	locales?: string[]
}

/**
 * A lexicon phrase that cannot be assigned to a single category without context,
 * listing the distinct categories it may refer to.
 *
 * @public
 */
export interface AmbiguousPhraseEntry {
	/**
	 * The phrase as typed, lowercase, e.g. `exit`.
	 */
	phrase: string
	/**
	 * The distinct categories this phrase could name (at least two).
	 */
	categoryIDs: POICategoryID[]
	/**
	 * BCP-47 locale filter with the same scope semantics as {@link SynonymEntry.locales}.
	 */
	locales?: string[]
	/**
	 * Brief explanation of why the phrase stays ambiguous without structural or anchor context.
	 */
	reason: string
}

/**
 * The on-disk shape of `data/taxonomy.json`.
 */
export interface POITaxonomyTable {
	version: string
	/**
	 * Overture release the category snapshot was taken from.
	 * Null until Plan 3 lands the full snapshot.
	 */
	overtureRelease: string | null
	categories: CategoryRecord[]
	synonyms: SynonymEntry[]
	/**
	 * Phrases intentionally omitted from single-category synonyms because they span
	 * multiple distinct feature classes without structural or anchor context.
	 */
	ambiguousPhrases?: AmbiguousPhraseEntry[]
}

declare const POIBrandWikidataIDBrand: unique symbol

/**
 * A brand's Wikidata QID, e.g. `Q38076` (McDonald's).
 *
 * Branded — cast via {@link toPOIBrandWikidataID}.
 */
export type POIBrandWikidataID = string & { readonly [POIBrandWikidataIDBrand]: true }

/**
 * Brand a raw string as a {@link POIBrandWikidataID}.
 *
 * Purely a compile-time assertion.
 */
export function toPOIBrandWikidataID(id: string): POIBrandWikidataID {
	return id as POIBrandWikidataID
}

/**
 * One brand, aggregated from a built `poi.db`'s `(brand_wikidata, name)` pairs
 * (see `mailwoman/gazetteer-pipeline/poi/build-brands.ts`).
 */
export interface BrandRecord {
	wikidata: POIBrandWikidataID
	/**
	 * The modal (most-frequently observed) name variant.
	 */
	name: string
	/**
	 * Other observed name variants clearing the build's noise floor, e.g. `["McDonalds", "Mc Donald's"]`.
	 */
	aliases: string[]
	/**
	 * Total `poi.db` rows carrying this QID, across every observed name variant.
	 */
	rows: number
}

/**
 * Which built layer a {@link POIBrandTable} was aggregated from — the layer manifest's own identity fields.
 */
export interface POIBrandSourceLayer {
	/**
	 * The layer's manifest name, e.g. `poi`.
	 */
	name: string
	/**
	 * The layer manifest's own `version` field.
	 */
	version: string
	/**
	 * The layer manifest's `sourceVintage`, e.g. an Overture release string.
	 */
	sourceVintage: string
	/**
	 * The layer manifest's SPDX or `LicenseRef-` license expression, e.g. `CDLA-Permissive-2.0`.
	 */
	license?: string
}

/**
 * The on-disk shape of `data/brands.json`.
 */
export interface POIBrandTable {
	/**
	 * The brand table's own schema/data version — independent of {@link POIBrandSourceLayer.version}.
	 */
	version: string
	sourceLayer: POIBrandSourceLayer
	brands: BrandRecord[]
}
