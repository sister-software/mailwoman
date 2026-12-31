// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Postcode evidence from a postcode's form: the spans in a line that have a postcode's shape,
 *   each country's postcode syntax, the countries a whole postcode's form implies,
 *   and the address systems that accept it.
 */

export {
	canComplete,
	type CanCompleteOptions,
	type PostcodeCompletionAnswer,
	type PostcodeMembership,
	type PostcodeSyntaxCompletion,
} from "#completion"

export { acceptPostcode, hasPostcodeForm } from "#country-formats"
export { normalizePostcodeDisplay } from "#display-form"
export { countriesFromPostcodeFormat, countryFromPostcodeFormat, postcodeAcceptedCountries } from "#postcode-format"

export {
	POSTCODE_SHAPES,
	POSTCODE_SHAPES_VERSION,
	WHOLE_POSTCODE_SHAPES,
	wholePostcodeShape,
	type PostcodeShape,
	type PostcodeShapeKind,
} from "#frozen-shapes"

export { statesSubregionPrefixes, subregionsForPostcode, type PostcodeSubregion } from "#subregions"

export {
	AREA_POSTCODE_FINER_THAN_LOCALITY,
	areaPostcodeLeadsLocality,
	candidateSystemsForPostcode,
	COUNTRY_UNIT_GRADE_POSTCODE,
	isUnitGradePostcodeHit,
	SYSTEM_CODES,
	UNIT_GRADE_POSTCODE,
} from "#systems"
