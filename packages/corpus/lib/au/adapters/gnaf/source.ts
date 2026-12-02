// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Where Geoscape Australia's G-NAF is published, for the rooftop build that records it
 *   and for a reader that links a user to it.
 */

import type { SourceLocation } from "@mailwoman/core/resolver"

/**
 * The name the G-NAF rooftop build records in a manifest's `source`, before the `:au` scope.
 */
export const GNAF_SOURCE_NAME = "gnaf"

/**
 * The repository-defined license identifier for the Open G-NAF End User License
 * Agreement (26 February 2016).
 */
export const GNAF_LICENSE = "LicenseRef-Open-GNAF-EULA-2016"

/**
 * The attribution line recorded in a G-NAF layer manifest, naming the §2(a)(2) mail-list verification rider.
 */
export const GNAF_ATTRIBUTION =
	"© Geoscape Australia — G-NAF, Open G-NAF EULA (26 February 2016; CC BY 4.0 with §2(a)(2) mail-list verification use restriction)"

/**
 * Where a user obtains G-NAF.
 *
 * The data.gov.au dataset lists each quarterly release's download and its end-user license.
 */
export const GNAF_SOURCE_LOCATIONS: Readonly<Record<string, SourceLocation>> = {
	[GNAF_SOURCE_NAME]: {
		title: "Geoscape Geocoded National Address File (G-NAF)",
		url: "https://data.gov.au/data/dataset/geocoded-national-address-file-g-naf",
	},
}
