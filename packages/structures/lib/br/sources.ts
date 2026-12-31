// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Structure sources published in Brazil.
 */

import { LicenseReviewState, type LicenseDecision } from "@mailwoman/license/decision"

import { StructureDetail, type StructureOperation, type StructureSource } from "#types"

/**
 * Brazil structure sources held pending freedom-of-panorama and depicted-work rights review
 * before Phase 3 sculptural landmark authoring.
 */
export const BR_SOURCES: readonly StructureSource[] = [
	{
		sourceID: "br-rio-corcovado-reference",
		jurisdiction: "br",
		region: "BR-RJ",
		municipality: "Rio de Janeiro",
		name: "Corcovado and Christ the Redeemer dimensional reference",
		publisher: "Archdiocese of Rio de Janeiro / Brazilian public records",
		datasetURL: "https://www.wikidata.org/wiki/Q79961",
		detail: [StructureDetail.Model],
		formats: ["GLB"],
		license: "br-rio-corcovado-rights-review",
		attribution: "Corcovado / Christ the Redeemer landmark reference (pending legal review)",
		note:
			"Brazil Law 9.610/98 Art. 48 covers freedom of panorama for works permanently in public places, " +
			"but commercial likeness claims by the Archdiocese require legal review before Phase 3 publication.",
	},
]

/**
 * The license decisions {@link BR_SOURCES} point at.
 */
export const BR_LICENSES: readonly LicenseDecision<StructureOperation>[] = [
	{
		licenseID: "br-rio-corcovado-rights-review",
		state: LicenseReviewState.Unchecked,
		publisherStatement: "Commercial reproduction rights for Christ the Redeemer require legal review.",
		note: "Held unchecked so publishProblems blocks commercial publication until review completes.",
	},
]
