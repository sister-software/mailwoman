// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The recognizer the parse pipeline reads its structural evidence from.
 *
 *   It composes the `structure` family of `@mailwoman/recognizer` with the `postal` family
 *   and reports a hit for each postcode candidate of the 181 countries' syntax and each PO box.
 *
 *   This module lives in `@mailwoman/postcode` because the `postal` family does:
 *   `@mailwoman/recognizer` may not import this package, and this package already imports it.
 *
 *   The first call instantiates the WebAssembly engine, as every recognizer does.
 *   Call `init` from `@mailwoman/recognizer` first where synchronous compilation is refused.
 */

import type { CountrySet } from "@mailwoman/codex/country/sets"
import type { NormalizedInputLite } from "@mailwoman/core/pipeline/types"
import { createRecognizer, type Recognizer } from "@mailwoman/recognizer"
import { specifyStructure } from "@mailwoman/recognizer/query-shape/script-run"
import { structure } from "@mailwoman/recognizer/structure"
import type { StructureFields, TextSpan } from "@mailwoman/recognizer/types"

import { postal } from "#recognizer/postal.generated"
import { type PostalFormatHit, postalFormatHits } from "#recognizer/postal/formats"
import { regionAbbreviationsOf } from "#recognizer/region-abbreviations"

/**
 * One known-format hit of a query shape.
 */
export type QueryShapeFormatHit = PostalFormatHit

/**
 * A region abbreviation in a query shape, with its span offsets and the countries
 * that hold the abbreviation as a subdivision code.
 */
export interface QueryShapeRegionAbbreviation {
	readonly start: number
	readonly span: TextSpan
	readonly countries: CountrySet
}

/**
 * The structural evidence of one text: character class, scripts, tokens, segments,
 * region abbreviations and length, with the postcode and PO box formats it holds.
 *
 * Offsets are UTF-16 code units, half-open.
 */
export type QueryShape = Omit<StructureFields, "regionAbbreviations"> & {
	readonly regionAbbreviations: ReadonlyArray<QueryShapeRegionAbbreviation>
	readonly knownFormats: ReadonlyArray<QueryShapeFormatHit>
	/**
	 * Identifies the postal rule generation for downstream snapshots such as runtime mask profiles.
	 */
	readonly generation: "postal"
}

/**
 * Maximum UTF-8 byte length that the `postal` family's non-partition search automaton accepts.
 *
 * Inputs longer than this limit fall back to the `structure` partition recognizer (up to 1 MiB),
 * keeping structural fields and PO box detection available without exceeding the search candidate bound.
 */
const POSTAL_MAX_INPUT_BYTES = 65_536

/**
 * Largest UTF-16 length guaranteed to fit inside {@link POSTAL_MAX_INPUT_BYTES} without
 * UTF-8 encoding (at most 3 UTF-8 bytes per UTF-16 code unit).
 */
const SAFE_UTF16_LENGTH = Math.floor(POSTAL_MAX_INPUT_BYTES / 3)

const utf8Encoder = new TextEncoder()

let postalRecognizer: Recognizer<[typeof structure, typeof postal]> | null = null
let structureRecognizer: Recognizer<[typeof structure]> | null = null

function fitsPostalLimit(text: string): boolean {
	if (text.length <= SAFE_UTF16_LENGTH) return true

	return utf8Encoder.encode(text).byteLength <= POSTAL_MAX_INPUT_BYTES
}

/**
 * Computes the {@link QueryShape} of a string or normalized input.
 *
 * @example
 * 	const shape = computeQueryShape("350 5th Ave, New York, NY 10118")
 * 	shape.knownFormats.find((hit) => hit.format === "postcode") // defined
 * 	shape.segments.length // 3
 */
export function computeQueryShape(input: string | NormalizedInputLite): QueryShape {
	const text = typeof input === "string" ? input : input.normalized

	if (fitsPostalLimit(text)) {
		postalRecognizer ??= createRecognizer([structure, postal])

		const { fields, recognitions } = postalRecognizer.recognize(text)
		const specified = specifyStructure(fields, text)

		return {
			...specified,
			regionAbbreviations: regionAbbreviationsOf(specified.tokenClasses),
			knownFormats: postalFormatHits(recognitions, specified.tokenClasses, text),
			generation: "postal",
		}
	}

	structureRecognizer ??= createRecognizer([structure])

	const { fields } = structureRecognizer.recognize(text)
	const specified = specifyStructure(fields, text)

	return {
		...specified,
		regionAbbreviations: regionAbbreviationsOf(specified.tokenClasses),
		knownFormats: postalFormatHits([], specified.tokenClasses, text),
		generation: "postal",
	}
}
