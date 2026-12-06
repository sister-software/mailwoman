// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Phrase → category lookup over `data/taxonomy.json`.
 *
 *   Same loader + locale-filtering shape as `@mailwoman/variant-aliases`
 *   (its slang table resolves into these category ids).
 *   The matcher uses exact-phrase over a lowercased index. n-gram extraction from longer
 *   queries is the kind classifier's job rather than this package's.
 *
 *   The pure index/matching core lives in `lookup-core.ts` and is shared with the browser-safe `./table`
 *   entry (`table.ts`) — this module only owns the `node:fs` load + the module-level singleton.
 */

import { createLookupCore } from "#lookup/core"
import { readPackagedTable } from "#packaged-data"
import type { CategoryRecord, POITaxonomyTable } from "#types"

const TABLE = await readPackagedTable<POITaxonomyTable>("taxonomy.json")
const CORE = createLookupCore(TABLE)

export type { AmbiguousCategoryMatch, CategoryMatch } from "#lookup/core"

/**
 * Exact-phrase category lookup.
 *
 * `locale` selects locale-restricted synonyms with the variant-aliases semantics:
 * exact locale 1.0, language-only 0.5, otherwise no match.
 * Unrestricted phrases always match at 1.0.
 *
 * Deduplicated by category (best confidence wins), sorted by confidence descending.
 */
export function lookupPOICategory(text: string, locale?: string) {
	return CORE.lookupPOICategory(text, locale)
}

export function lookupPOICategoryLocaleNormalized(text: string, locale?: string) {
	return CORE.lookupPOICategoryLocaleNormalized(text, locale)
}

export function lookupPOICategoryTypo(text: string, locale?: string) {
	return CORE.lookupPOICategoryTypo(text, locale)
}

/**
 * Exact-phrase lookup for terms explicitly recorded as ambiguous across multiple categories
 * (for example, bare `exit` spanning `station_exit` and `motorway_junction`).
 *
 * @public
 */
export function lookupAmbiguousPOIPhrase(text: string, locale?: string) {
	return CORE.lookupAmbiguousPOIPhrase(text, locale)
}

/**
 * Fetch a category by id.
 */
export function getPOICategory(id: string): CategoryRecord | null {
	return CORE.getPOICategory(id)
}

/**
 * Enumerate the full table (corpus synthesis, builders, docs).
 */
export function getAllCategories(): ReadonlyArray<CategoryRecord> {
	return CORE.getAllCategories()
}

/**
 * True when the category's data exists only in ODbL sources — answering needs a build-local layer.
 */
export function requiresBuildLocalLayer(category: CategoryRecord): boolean {
	return CORE.requiresBuildLocalLayer(category)
}

/**
 * Resolve a canonical seed category id to the Overture `taxonomy.primary` leaf
 * ids a built `poi.db` stores for it.
 *
 * Seed ids that declare no `overtureCategories` resolve to `[seedID]` (identity);
 * an unknown seed id resolves to `[]`.
 * The POI executor fans a category query out over this list and re-tags the hits with the canonical seed id.
 */
export function resolveOvertureCategories(seedID: string): string[] {
	return CORE.resolveOvertureCategories(seedID)
}

/**
 * Version of the bundled POI category taxonomy, for cache keys and diagnostics.
 */
export const POI_TAXONOMY_VERSION = TABLE.version
