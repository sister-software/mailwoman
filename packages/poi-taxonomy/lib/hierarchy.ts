// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Taxonomy hierarchy utilities shared by POI rollup builders and epistemic aggregation queries.
 *
 *   Computes domain peer parents (for example `restaurant` for `chinese_restaurant`),
 *   immediate parents (for example `asian_restaurant`), Overture-leaf-to-ancestor
 *   expansion maps, and natural-phrase category resolution.
 */

import { getAllCategories, getPOICategory, lookupPOICategory, lookupPOICategoryTypo } from "#lookup"
import type { CategoryRecord } from "#types"

/**
 * Resolved canonical category paired with its domain peer parent and immediate taxonomy parent.
 */
export interface ResolvedAggregationCategory {
	category: CategoryRecord
	parentCategoryID: string | null
	immediateParentCategoryID: string | null
}

/**
 * Minimum hierarchy length required for a distinct level-1 domain peer group
 * (such as `restaurant` under `eat_and_drink`).
 */
const DOMAIN_PEER_DEPTH = 2

/**
 * Selects the domain peer parent used as the denominator for category share (`category / parent_category`).
 *
 * Returns `hierarchy[1]` when the category sits at depth >= 2 below a top-level root
 * (for example `eat_and_drink -> restaurant -> asian_restaurant -> chinese_restaurant` selects `restaurant`),
 * falling back to `hierarchy[0]` when the category itself sits at level 1, or `null` at the root.
 */
export function selectDomainParentCategory(category: Pick<CategoryRecord, "id" | "hierarchy">): string | null {
	const { hierarchy, id } = category

	if (hierarchy.length > DOMAIN_PEER_DEPTH) {
		const peer = hierarchy[1]

		if (peer && peer !== id) return peer
	}

	if (hierarchy.length >= DOMAIN_PEER_DEPTH) {
		const root = hierarchy[0]

		if (root && root !== id) return root
	}

	return null
}

/**
 * Selects the immediate taxonomy parent (`hierarchy.at(-2)`) used for abductive taxonomy-granularity checks.
 */
export function selectImmediateParentCategory(category: Pick<CategoryRecord, "id" | "hierarchy">): string | null {
	if (category.hierarchy.length < DOMAIN_PEER_DEPTH) return null

	const immediate = category.hierarchy.at(-2)

	return immediate && immediate !== category.id ? immediate : null
}

/**
 * Maps every raw Overture `taxonomy.primary` leaf string to the deduplicated canonical category
 * ids (including itself, umbrella aliases via `overtureCategories`, and all `hierarchy` ancestors)
 * that a rollup build must increment for each POI row.
 *
 * Each rollup build increments every ancestor
 * so `0 <= category_poi_count <= parent_category_poi_count <= all_poi_count`.
 */
export function buildOvertureRollupAncestry(
	categories: readonly CategoryRecord[] = getAllCategories()
): Map<string, readonly string[]> {
	const mutable = new Map<string, Set<string>>()

	const addTarget = (overtureLeaf: string, canonicalID: string) => {
		let targets = mutable.get(overtureLeaf)

		if (!targets) {
			targets = new Set()
			mutable.set(overtureLeaf, targets)
		}

		targets.add(canonicalID)
	}

	for (const category of categories) {
		const leaves = category.overtureCategories?.length ? category.overtureCategories : [category.id]
		const ancestors = category.hierarchy.length ? category.hierarchy : [category.id]

		for (const leaf of leaves) {
			addTarget(leaf, leaf)
			addTarget(leaf, category.id)

			for (const ancestor of ancestors) {
				addTarget(leaf, ancestor)
			}
		}
	}

	const result = new Map<string, readonly string[]>()

	for (const [leaf, targets] of mutable) {
		result.set(leaf, [...targets].toSorted())
	}

	return result
}

/**
 * Resolves a caller-supplied category id or natural-language phrase
 * (such as `"chinese_restaurant"` or `"Chinese restaurants"`) to its canonical
 * {@link CategoryRecord} and parent categories.
 *
 * Returns `null` when no taxonomy category matches.
 */
export function resolveAggregationCategory(input: string, locale?: string): ResolvedAggregationCategory | null {
	const trimmed = input.trim()

	if (!trimmed) return null

	const candidates = [trimmed, trimmed.replace(/ies$/i, "y"), trimmed.replace(/es$/i, ""), trimmed.replace(/s$/i, "")]

	for (const candidate of candidates) {
		const clean = candidate.trim()

		if (!clean) continue

		const normalizedID = clean.toLowerCase().replaceAll(/[\s-]+/g, "_")
		const direct = getPOICategory(clean) ?? getPOICategory(normalizedID)

		if (direct) {
			return {
				category: direct,
				parentCategoryID: selectDomainParentCategory(direct),
				immediateParentCategoryID: selectImmediateParentCategory(direct),
			}
		}

		const matches = lookupPOICategory(clean, locale)

		if (matches.length) {
			const record = getPOICategory(matches[0]!.categoryID)

			if (record) {
				return {
					category: record,
					parentCategoryID: selectDomainParentCategory(record),
					immediateParentCategoryID: selectImmediateParentCategory(record),
				}
			}
		}
	}

	const typoMatches = lookupPOICategoryTypo(trimmed, locale)

	if (typoMatches.length) {
		const record = getPOICategory(typoMatches[0]!.categoryID)

		if (record) {
			return {
				category: record,
				parentCategoryID: selectDomainParentCategory(record),
				immediateParentCategoryID: selectImmediateParentCategory(record),
			}
		}
	}

	return null
}
