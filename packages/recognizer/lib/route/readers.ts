// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Readers and anti-collision filtering for the compiled `route` family.
 *
 *   A raw recognition reports an `explicit` designator (`Highway 54`, `I-95`, `SP49a`, `RN 7`,
 *   `Autobahn A7`, `AP-7`) or a compact `code` (`A40`, `M1`, `B10`, `D940`, `L123`, `C-32`).
 *
 *   {@linkcode routeSpans} deduplicates overlaps longest-first and drops `code` hits blocked by a
 *   postal span (`M1` in `M1 1AE`, `B10` in `B10 0AA`, `L-1234`) or a unit leader (`Apt B2`, `#A4`).
 *   `packages/mtf/crates/mtf-channels/src/finders.rs` implements the same rules for training.
 */

import { type RouteKind, RouteMetadata } from "#route.generated"

/**
 * Form of a route designator shape.
 *
 * - `explicit`: unambiguous multi-character or multi-word highway designator.
 * - `code`: compact single-letter + digits code subject to postal and unit-leader collision checks.
 */
export type RouteForm = "explicit" | "code"

interface RouteShapeInfo {
	readonly countries: readonly string[]
	readonly form: RouteForm
}

const SHAPES: Readonly<Record<string, RouteShapeInfo>> = RouteMetadata.shapes

/**
 * Minimal recognition shape accepted by route readers.
 */
export interface RouteRecognitionLike {
	readonly kind: string
	readonly family: string
	readonly start: number
	readonly end: number
	readonly text: string
}

/**
 * Minimal postal span shape accepted for compact-code collision filtering.
 */
export interface PostalExclusionRange {
	readonly start: number
	readonly end: number
	readonly form: "alnum" | "numeric" | "designated"
}

/**
 * A resolved, non-overlapping route designator span in UTF-16 code-unit offsets.
 */
export interface RouteSpan {
	readonly start: number
	readonly end: number
	readonly text: string
	readonly kind: RouteKind
	readonly form: RouteForm
	readonly countries: readonly string[]
}

/**
 * Options for {@linkcode routeSpans}.
 */
export interface RouteSpansOptions {
	/**
	 * Optional ISO 3166-1 alpha-2 country code filter (case-insensitive).
	 *
	 * Omitted by the soft-feed channel so training and serving paint from raw text.
	 */
	readonly country?: string | null
	/**
	 * Postal spans in the same text.
	 *
	 * Any `code` route hit blocked by a designated or longer alnum postal span is dropped.
	 */
	readonly postalSpans?: readonly PostalExclusionRange[]
}

/**
 * Lowercase unit-leader tokens that suppress a following compact `code` route match (`Apt B2`, `Unit A4`).
 *
 * Mirrored verbatim in `packages/mtf/crates/mtf-channels/src/finders.rs`.
 */
export const ROUTE_UNIT_LEADER_TOKENS: ReadonlySet<string> = new Set([
	"apt",
	"apartment",
	"ste",
	"suite",
	"unit",
	"flat",
	"fl",
	"floor",
	"rm",
	"room",
	"bldg",
	"building",
	"lot",
	"box",
	"no",
	"num",
	"door",
	"porte",
	"étage",
	"etage",
	"whg",
	"tür",
	"tur",
	"piso",
	"bloque",
	"int",
	"esc",
])

/**
 * Reports whether a recognition belongs to the `route` family.
 */
export function isRouteRecognition(recognition: RouteRecognitionLike): recognition is RouteRecognitionLike & {
	readonly kind: RouteKind
} {
	return recognition.kind in SHAPES
}

/**
 * Returns the {@linkcode RouteForm} of a `route` recognition.
 *
 * @throws When the recognition doesn't belong to the `route` family.
 */
export function routeFormOf(recognition: { readonly kind: string }): RouteForm {
	const shape = SHAPES[recognition.kind]

	if (!shape) throw new TypeError(`${recognition.kind} is not a kind of the route family`)

	return shape.form
}

/**
 * Returns the ISO 3166-1 alpha-2 country codes declared for a `route` recognition.
 *
 * @throws When the recognition doesn't belong to the `route` family.
 */
export function routeCountryCodes(recognition: { readonly kind: string }): readonly string[] {
	const shape = SHAPES[recognition.kind]

	if (!shape) throw new TypeError(`${recognition.kind} is not a kind of the route family`)

	return shape.countries
}

const LETTER_CHAR = /^\p{L}$/u
const SPACE_CHAR = /^\s$/u

/**
 * Reports whether offset `start` in `text` follows `#`, `№`, or a token in
 * {@linkcode ROUTE_UNIT_LEADER_TOKENS} (ignoring whitespace and an optional `.` or `:`).
 */
export function isPrecededByUnitLeader(text: string, start: number): boolean {
	let cursor = start

	while (cursor > 0 && SPACE_CHAR.test(text[cursor - 1]!)) {
		cursor--
	}

	if (cursor === 0) return false

	const prev = text[cursor - 1]!

	if (prev === "#" || prev === "\u2116") return true

	if (prev === "." || prev === ":") {
		cursor--
	}

	const wordEnd = cursor

	while (cursor > 0 && LETTER_CHAR.test(text[cursor - 1]!)) {
		cursor--
	}

	if (cursor === wordEnd) return false

	// Reject a suffix of a longer alphanumeric token (for example, `12no` before `A4`).
	if (cursor > 0 && /[\p{L}\p{N}]/u.test(text[cursor - 1]!)) return false

	const word = text.slice(cursor, wordEnd).toLowerCase()

	return ROUTE_UNIT_LEADER_TOKENS.has(word)
}

function insideBlockingPostalSpan(
	start: number,
	end: number,
	postalSpans: readonly PostalExclusionRange[] | undefined
): boolean {
	if (!postalSpans?.length) return false

	const spanLen = end - start

	for (const postal of postalSpans) {
		if (postal.start > start || end > postal.end) continue

		// A printed-prefix postcode (`L-1234`) blocks an exact-extent code match.
		// A bare alnum postcode (`M1 1AE`) blocks only when strictly longer
		// so single-token syntaxes don't block codes.
		if (postal.form === "designated") return true

		if (postal.form === "alnum" && postal.end - postal.start > spanLen) return true
	}

	return false
}

/**
 * Reduces raw `route` recognitions into non-overlapping {@linkcode RouteSpan} entries in start order.
 *
 * Orders candidates longest-first, then earliest start, then `explicit` before `code`, then shape ID.
 */
export function routeSpans(
	text: string,
	recognitions: readonly RouteRecognitionLike[],
	options: RouteSpansOptions = {}
): RouteSpan[] {
	const countryFilter = options.country ? options.country.trim().toUpperCase() : null
	const candidates: RouteSpan[] = []

	for (const rec of recognitions) {
		if (!isRouteRecognition(rec)) continue

		const shape = SHAPES[rec.kind]!

		if (countryFilter && !shape.countries.includes(countryFilter)) continue

		if (shape.form === "code") {
			if (insideBlockingPostalSpan(rec.start, rec.end, options.postalSpans)) continue

			if (isPrecededByUnitLeader(text, rec.start)) continue
		}

		candidates.push({
			start: rec.start,
			end: rec.end,
			text: rec.text,
			kind: rec.kind,
			form: shape.form,
			countries: shape.countries,
		})
	}

	candidates.sort((a, b) => {
		const lenDiff = b.end - b.start - (a.end - a.start)

		if (lenDiff !== 0) return lenDiff

		if (a.start !== b.start) return a.start - b.start

		if (a.form !== b.form) return a.form === "explicit" ? -1 : 1

		return a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0
	})

	const kept: RouteSpan[] = []

	for (const candidate of candidates) {
		const overlaps = kept.some((existing) => candidate.start < existing.end && existing.start < candidate.end)

		if (!overlaps) {
			kept.push(candidate)
		}
	}

	kept.sort((a, b) => a.start - b.start)

	return kept
}
