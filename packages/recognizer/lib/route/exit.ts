// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Structured transit-egress and highway-junction span recognition over raw query text.
 *
 *   Separates OpenStreetMap's two exit feature classes instead of collapsing them under bare `exit`:
 *
 *   - `station_exit` (`railway=subway_entrance` / `entrance=exit`): transit station
 *     exits carrying a ref or directional label (`Exit B`, `Exit B2`, `Subway Exit 3`,
 *     `Ausgang Nord`, `Sortie 2`, `出口B`, `3番出口`, `South Exit`).
 *   - `highway_exit` (`highway=motorway_junction`): numbered junctions paired with a
 *     recognized highway route (`Exit 123 off I-95`, `I-95 Exit 123`, `Junction 4 M1`,
 *     `Ausfahrt 42 Autobahn A7`, `Sortie 12 Autoroute A6`, `Salida 4 CV-35`)
 *     or an unambiguous motorway exit designator (`Highway Exit 123`, `Ausfahrt 42`).
 *
 *   Bare unanchored `exit` produces no span here so callers handle its ambiguity explicitly.
 */

import { findRouteSpans } from "#route/find"
import type { RouteSpan, RouteSpansOptions } from "#route/readers"

/**
 * Distinguishes transit station egress from numbered highway junctions.
 *
 * @public
 */
export const ExitKind = {
	/**
	 * A transit or pedestrian station exit (`railway=subway_entrance` / `entrance=exit`).
	 */
	StationExit: "station_exit",
	/**
	 * A numbered highway or motorway junction (`highway=motorway_junction`).
	 */
	HighwayExit: "highway_exit",
} as const

/**
 * One of {@linkcode ExitKind}.
 *
 * @public
 */
export type ExitKind = (typeof ExitKind)[keyof typeof ExitKind]

/**
 * The canonical `@mailwoman/poi-taxonomy` category ID corresponding to an {@linkcode ExitKind}.
 *
 * @public
 */
export type ExitCategoryID = "station_exit" | "motorway_junction"

/**
 * The primary OpenStreetMap feature tag corresponding to an {@linkcode ExitKind}.
 *
 * @public
 */
export type ExitOSMTag = "railway=subway_entrance" | "highway=motorway_junction"

/**
 * A recognized transit-egress or highway-junction span in UTF-16 code-unit offsets.
 *
 * @public
 */
export interface ExitSpan {
	readonly start: number
	readonly end: number
	readonly text: string
	readonly kind: ExitKind
	readonly categoryID: ExitCategoryID
	readonly osmTag: ExitOSMTag
	/**
	 * The exit reference (`ref=*`), such as `"B"`, `"B2"`, `"123"`, `"42A"`, `"North"`, or `"3"`.
	 */
	readonly ref: string
	/**
	 * The paired highway route span for a motorway junction (`I-95`, `M1`, `Autobahn A7`),
	 * or `null` when no route span is paired.
	 */
	readonly route: RouteSpan | null
}

/**
 * A compound query carrying a leading subject or landmark paired with a trailing exit anchor,
 * such as `"Denny's, Exit 123 off I-95"` or `"Grand Central, Exit B"`.
 *
 * @public
 */
export interface CompoundExitSpan {
	readonly subject: string
	readonly subjectStart: number
	readonly subjectEnd: number
	readonly separator: string
	readonly exit: ExitSpan
}

const EXIT_LEADER_HINT =
	/(?:exit|junction|jct|interchange|ausfahrt|ausgang|anschlussstelle|sortie|salida|uscita|出口)/iu

/**
 * Maximum characters inspected on either side of a recognized route span when pairing a junction ref.
 *
 * A fixed-width character window keeps route pairing O(1) per route span.
 */
const ROUTE_PAIR_WINDOW = 64

/**
 * Exit leader + numeric ref + optional connector immediately before a route span (`Exit 123 off I-95`).
 */
const EXIT_BEFORE_ROUTE =
	/(?:^|[\s,;(])((?:(?:highway|freeway|interstate|motorway|expressway|autobahn)\s+)?(?:exit|junction|jct\.?|interchange|ausfahrt|anschlussstelle|sortie|salida|uscita)\s+([0-9]{1,4}[A-Za-z]?)(?:\s*,\s*|\s+(?:(?:off|on|from|at|to|of|sur|von|der|auf|an\s+der|de\s+l['’]|de|du|en|da|di)\s+)?))$/iu

/**
 * Exit leader + numeric ref immediately after a route span (`I-95 Exit 123`, `I-95, Exit 123`).
 */
const EXIT_AFTER_ROUTE =
	/^(?:\s*,\s*|\s+)(?:(?:highway|freeway|interstate|motorway|expressway|autobahn)\s+)?(?:exit|junction|jct\.?|interchange|ausfahrt|anschlussstelle|sortie|salida|uscita)\s+([0-9]{1,4}[A-Za-z]?)(?=$|[\s,;.)\]])/iu

/**
 * Unpaired motorway-specific exit + numeric ref (`Highway Exit 123`, `Ausfahrt 42`).
 */
const MOTORWAY_EXIT_DIRECT =
	/(?:^|[\s,;(])(((?:highway|freeway|interstate|motorway|expressway)\s+exit|(?:autobahn)?ausfahrt|motorway\s+junction|sortie\s+d['’]autoroute)\s+([0-9]{1,4}[A-Za-z]?))(?=$|[\s,;.)\]])/giu

/**
 * Explicit transit-qualified station exit + ref (`Subway Exit B`, `Train Station Exit 2`, `U-Bahn Ausgang Nord`).
 *
 * Bare `station exit` requires a clause boundary ahead of it so `Penn Station Exit B`
 * keeps `Penn Station` as the subject.
 */
const TRANSIT_QUALIFIED_EXIT =
	/(?:^|[\s,;(])((?:(?:subway|metro|train\s+station|transit|u-bahn|s-bahn)\s+(?:exit|entrance|ausgang))\s+([A-Za-z][0-9]{0,2}|[0-9]{1,3}[A-Za-z]?|north|south|east|west|nord|süd|sued|ost|sud|est|ouest))(?=$|[\s,;.)\]])/giu

/**
 * Clause-initial `station exit` / `station entrance` + ref (`Station Exit 3`, `Tokyo, Station Exit 2`).
 */
const CLAUSE_INITIAL_STATION_EXIT =
	/(?:^|[,;(]\s*)(station\s+(?:exit|entrance)\s+([A-Za-z][0-9]{0,2}|[0-9]{1,3}[A-Za-z]?|north|south|east|west|nord|süd|sued|ost|sud|est|ouest))(?=$|[\s,;.)\]])/giu

/**
 * Pedestrian/station German `Ausgang` + ref (`Ausgang B`, `Ausgang 2`, `Ausgang Nord`).
 */
const AUSGANG_EXIT =
	/(?:^|[\s,;(])(ausgang\s+([A-Za-z][0-9]{0,2}|[0-9]{1,3}[A-Za-z]?|nord|süd|sued|ost|west))(?=$|[\s,;.)\]])/giu

/**
 * CJK `出口` followed by a ref (`出口B`, `出口 3`, `出口A1`, `出口南`).
 */
const CJK_EXIT_AFTER =
	/(出口\s*([A-Za-z][0-9]{0,2}|[0-9]{1,3}[A-Za-z]?|[東西南北]))(?=$|[\s,;.)\]\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu

/**
 * CJK ref followed by `出口` (`B出口`, `A1出口`, `3番出口`, `南出口`).
 */
const CJK_EXIT_BEFORE = /(([A-Za-z][0-9]{0,2}|[0-9]{1,3}[A-Za-z]?番?|[東西南北])出口)/gu

/**
 * Generic `exit` or `sortie` with a letter-led (`B`, `B2`) or directional (`North`, `Nord`) ref.
 *
 * Two-letter words such as `to`, `in`, `at`, `on`, and `of` cannot match `[A-Za-z][0-9]{0,2}`.
 */
const GENERIC_STATION_EXIT =
	/(?:^|[\s,;(])((?:exit|sortie)\s+([A-Za-z][0-9]{0,2}|north|south|east|west|nord|sud|est|ouest))(?=$|[\s,;.)\]])/giu

/**
 * French `sortie` with a short numeric station exit ref (`Sortie 3`, `Sortie 2B`)
 * when not paired with a route.
 */
const FRENCH_STATION_EXIT_NUMERIC = /(?:^|[\s,;(])(sortie\s+([0-9]{1,2}[A-Za-z]?))(?=$|[\s,;.)\]])/giu

/**
 * Directional word preceding `exit` (`North Exit`, `South Exit`, `East Exit`, `West Exit`).
 */
const DIRECTIONAL_BEFORE_EXIT = /(?:^|[\s,;(])((north|south|east|west)\s+exit)(?=$|[\s,;.)\]])/giu

/**
 * Separator trailing a leading subject before an exit span
 * (`Denny's, Exit 123 off I-95`, `gas station near Exit 123 off I-95`).
 */
const COMPOUND_SEPARATOR = /(?:\s*(,)\s*|\s+(near|at|by|off|on|from|next\s+to|outside)\s+|\s+)$/iu

function makeExitSpan(
	text: string,
	start: number,
	end: number,
	kind: ExitKind,
	ref: string,
	route: RouteSpan | null
): ExitSpan {
	return {
		start,
		end,
		text: text.slice(start, end),
		kind,
		categoryID: kind === ExitKind.HighwayExit ? "motorway_junction" : "station_exit",
		osmTag: kind === ExitKind.HighwayExit ? "highway=motorway_junction" : "railway=subway_entrance",
		ref,
		route,
	}
}

function collectPatternMatches(
	text: string,
	pattern: RegExp,
	kind: ExitKind,
	refGroup: number,
	normalizeRef: (raw: string) => string = (raw) => raw
): ExitSpan[] {
	const results: ExitSpan[] = []

	for (const match of text.matchAll(pattern)) {
		const full = match[0]
		const captured = match[1]
		const rawRef = match[refGroup]

		if (!captured || !rawRef || match.index == null) continue

		const innerOffset = full.indexOf(captured)
		const start = match.index + innerOffset
		const end = start + captured.length

		results.push(makeExitSpan(text, start, end, kind, normalizeRef(rawRef), null))
	}

	return results
}

/**
 * Recognizes non-overlapping transit-exit and highway-junction spans in `text` given
 * precomputed {@linkcode RouteSpan} entries from the `route` recognizer.
 *
 * Bare `exit` without a ref, transit qualifier, or route produces no span.
 *
 * @public
 */
export function exitSpans(text: string, routes: readonly RouteSpan[]): ExitSpan[] {
	if (!text || !EXIT_LEADER_HINT.test(text)) return []

	const candidates: ExitSpan[] = []

	for (const route of routes) {
		const windowStart = Math.max(0, route.start - ROUTE_PAIR_WINDOW)
		const before = text.slice(windowStart, route.start)
		const beforeMatch = EXIT_BEFORE_ROUTE.exec(before)

		if (beforeMatch?.[1] && beforeMatch[2]) {
			const innerOffset = beforeMatch[0].indexOf(beforeMatch[1])
			const start = windowStart + beforeMatch.index + innerOffset

			candidates.push(makeExitSpan(text, start, route.end, ExitKind.HighwayExit, beforeMatch[2], route))
		}

		const after = text.slice(route.end, route.end + ROUTE_PAIR_WINDOW)
		const afterMatch = EXIT_AFTER_ROUTE.exec(after)

		if (afterMatch?.[1]) {
			const end = route.end + afterMatch[0].length

			candidates.push(makeExitSpan(text, route.start, end, ExitKind.HighwayExit, afterMatch[1], route))
		}
	}

	candidates.push(...collectPatternMatches(text, MOTORWAY_EXIT_DIRECT, ExitKind.HighwayExit, 3))
	candidates.push(...collectPatternMatches(text, TRANSIT_QUALIFIED_EXIT, ExitKind.StationExit, 2))
	candidates.push(...collectPatternMatches(text, CLAUSE_INITIAL_STATION_EXIT, ExitKind.StationExit, 2))
	candidates.push(...collectPatternMatches(text, AUSGANG_EXIT, ExitKind.StationExit, 2))
	candidates.push(...collectPatternMatches(text, CJK_EXIT_AFTER, ExitKind.StationExit, 2))

	candidates.push(
		...collectPatternMatches(text, CJK_EXIT_BEFORE, ExitKind.StationExit, 2, (raw) => raw.replace(/番$/u, ""))
	)

	candidates.push(...collectPatternMatches(text, GENERIC_STATION_EXIT, ExitKind.StationExit, 2))
	candidates.push(...collectPatternMatches(text, FRENCH_STATION_EXIT_NUMERIC, ExitKind.StationExit, 2))
	candidates.push(...collectPatternMatches(text, DIRECTIONAL_BEFORE_EXIT, ExitKind.StationExit, 2))

	if (!candidates.length) return []

	candidates.sort((a, b) => {
		const lenDiff = b.end - b.start - (a.end - a.start)

		if (lenDiff !== 0) return lenDiff

		if (a.kind !== b.kind) return a.kind === ExitKind.HighwayExit ? -1 : 1

		return a.start - b.start
	})

	const kept: ExitSpan[] = []

	for (const candidate of candidates) {
		const overlaps = kept.some((existing) => candidate.start < existing.end && existing.start < candidate.end)

		if (!overlaps) {
			kept.push(candidate)
		}
	}

	kept.sort((a, b) => a.start - b.start)

	return kept
}

/**
 * Recognizes non-overlapping transit-exit and highway-junction spans in `text`, consulting
 * {@linkcode findRouteSpans} only when `text` contains an exit or junction keyword.
 */
export function findExitSpans(text: string, options: RouteSpansOptions = {}): ExitSpan[] {
	if (!text || !EXIT_LEADER_HINT.test(text)) return []

	const routes = findRouteSpans(text, options)

	return exitSpans(text, routes)
}

/**
 * Splits a compound query carrying a leading subject and a trailing exit anchor
 * (such as `"Denny's, Exit 123 off I-95"` or `"Shinjuku Station 出口B"`) into its
 * subject span, separator, and structured {@linkcode ExitSpan}.
 *
 * Returns `null` when `text` has no exit span or no leading subject before the exit span.
 *
 * @public
 */
export function extractCompoundExit(text: string, options: RouteSpansOptions = {}): CompoundExitSpan | null {
	const spans = findExitSpans(text, options)
	const exit = spans.find((span) => span.start > 0)

	if (!exit) return null

	const prefix = text.slice(0, exit.start)
	const sepMatch = COMPOUND_SEPARATOR.exec(prefix)

	let rawSubject: string
	let separator: string

	if (sepMatch) {
		rawSubject = prefix.slice(0, sepMatch.index)
		separator = (sepMatch[1] ?? sepMatch[2] ?? " ").toLowerCase()
	} else if (exit.kind === ExitKind.StationExit && exit.text.includes("出口")) {
		rawSubject = prefix
		separator = ""
	} else {
		return null
	}

	const subject = rawSubject.trim()

	if (!subject) return null

	const subjectStart = text.indexOf(subject)

	return {
		subject,
		subjectStart,
		subjectEnd: subjectStart + subject.length,
		separator,
		exit,
	}
}
