// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Structure sources published in the United States.
 */

import { LicenseReviewState, type LicenseDecision } from "@mailwoman/license/decision"

import { permittedByGrant } from "#grants"
import { StructureDetail, type StructureOperation, type StructureSource } from "#types"

/**
 * United States structure sources used for landmark dimensions, engineering drawings,
 * and municipal 3D building evaluation.
 */
export const US_SOURCES: readonly StructureSource[] = [
	{
		sourceID: "us-loc-habs-haer",
		jurisdiction: "us",
		name: "Historic American Buildings Survey / Historic American Engineering Record (HABS/HAER)",
		publisher: "National Park Service and Library of Congress",
		datasetURL: "https://www.loc.gov/pictures/collection/hh/",
		detail: [StructureDetail.Model],
		formats: ["PDF", "TIFF"],
		license: "us-federal-public-domain",
		attribution: "Engineering dimensions: Historic American Engineering Record (Library of Congress, Public Domain)",
		attributionURL: "https://www.loc.gov/pictures/collection/hh/",
		note:
			"US federal government architectural and engineering surveys such as HAER NY-18 (Brooklyn Bridge, LOC item ny1234) " +
			"used as dimensional references for procedural Blender models.",
	},
	{
		sourceID: "us-nyc-3d-building-model",
		jurisdiction: "us",
		region: "US-NY",
		municipality: "New York",
		name: "NYC 3-D Building Model",
		publisher: "New York City Department of City Planning",
		datasetURL: "https://www.nyc.gov/content/planning/pages/resources/datasets/nyc-3d-model-by-community-district",
		detail: [StructureDetail.LoD2],
		formats: ["3DM", "Multipatch"],
		license: "us-nyc-open-data",
		attribution: "NYC Department of City Planning 3-D Building Model",
		attributionURL: "https://opendata.cityofnewyork.us/overview/#termsofuse",
		note: "2014 aerial survey massing and roof geometry held for Phase 4 evaluation; terms not yet retrieved verbatim.",
	},
]

/**
 * The license decisions {@link US_SOURCES} point at.
 */
export const US_LICENSES: readonly LicenseDecision<StructureOperation>[] = [
	{
		licenseID: "us-federal-public-domain",
		state: LicenseReviewState.Elected,
		electedTerms: "17 U.S.C. § 105 (Work of the United States Government, Public Domain)",
		retrievedCopy: "packages/structures/data/licenses/us-federal-public-domain.md",
		retrievedAt: "2026-12-30",
		electedBecause:
			"17 U.S.C. § 105 excludes works prepared by US federal government employees from US copyright protection.",
		operations: permittedByGrant({
			fetch: "17 U.S.C. § 105: copyright protection is unavailable for works of the United States Government.",
			convert: "17 U.S.C. § 105: public-domain federal records may be converted without restriction.",
			adapt: "17 U.S.C. § 105: measured drawings and dimensions may be adapted into 3D geometry.",
			redistribute: "17 U.S.C. § 105: derived models may be redistributed publicly.",
			"commercial-sublicense": "17 U.S.C. § 105: no copyright restriction applies to commercial sublicensing.",
		}),
	},
	{
		licenseID: "us-nyc-open-data",
		state: LicenseReviewState.Unchecked,
		publisherStatement: "NYC Open Data Terms of Use; verbatim terms not yet archived for Phase 4 evaluation.",
		note: "Deferred until Phase 0 audit decides whether municipal LoD2 geometry is required.",
	},
]
