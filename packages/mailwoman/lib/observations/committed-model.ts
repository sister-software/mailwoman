// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The committed compiled geographic model, read once for whichever observation route asks.
 */

import { compareByCodePoint } from "@mailwoman/core/strings/compare"
import type {
	CompiledGeographicModel,
	ConceptRecord,
	ExternalMappingRecord,
	RelationAssertion,
} from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

/**
 * The only relation the observation routes read.
 */
export const AFFORDS_RELATION = "affords"

/**
 * The external vocabulary that a mapping must target for the POI executor to search it.
 */
export const POI_TAXONOMY_VOCABULARY = "poi-taxonomy"

/**
 * One concept-to-POI-category affordance link in the compiled geographic model.
 */
export interface AffordedCategoryLink {
	readonly concept: ConceptRecord
	readonly assertion: RelationAssertion
	readonly mapping: ExternalMappingRecord
}

/**
 * Indexes every `affords` assertion whose concept maps into `poi-taxonomy`.
 */
export function collectAffordanceLinks(model: CompiledGeographicModel, activity?: string): AffordedCategoryLink[] {
	const mappings = new Map<string, ExternalMappingRecord>()

	for (const mapping of model.mappings) {
		if (mapping.vocabulary !== POI_TAXONOMY_VOCABULARY) continue

		mappings.set(String(mapping.concept), mapping)
	}

	const links: AffordedCategoryLink[] = []

	for (const concept of model.concepts) {
		const mapping = mappings.get(String(concept.id))

		if (!mapping) continue

		for (const assertion of concept.assertions) {
			if (String(assertion.relation) !== AFFORDS_RELATION) continue

			if (activity !== undefined && String(assertion.target) !== activity) continue

			links.push({ concept, assertion, mapping })
		}
	}

	return links.toSorted((left, right) => compareByCodePoint(String(left.concept.id), String(right.concept.id)))
}

/**
 * The committed compiled artifact, read through the package that owns it.
 *
 * The runtime consumes a committed artifact produced from the authoring records,
 * and traversing authoring JSON is what the boundary record excludes.
 */
export async function readCommittedModel(): Promise<CompiledGeographicModel> {
	return readCompiledGeographicModel()
}
