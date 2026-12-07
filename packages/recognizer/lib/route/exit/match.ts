// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Pure transit-egress, terminal-departure, and highway-junction span matching.
 *
 *   This module stays free of WebAssembly and route-engine imports so `@mailwoman/recognizer/intent`
 *   can share the same structured exit and compound-exit matchers without bundling the engine.
 */

import { escapeRegExp } from "@mailwoman/core/strings/regexp"

import { hasLeadingHouseNumber, hasPostalAddressGrammar, hasStreetThoroughfareShape } from "#intent/address-guard"
import type { RouteSpan } from "#route/readers"

import surface from "./surface.fixture.json" with { type: "json" }

const TERMINAL_EGRESS_OSM_TAG = surface.osmTag

/**
 * Distinguishes transit station exits, numbered highway junctions, and airport terminal boarding points.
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
	/**
	 * An airport terminal boarding point.
	 */
	TerminalEgress: "terminal_egress",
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
export type ExitCategoryID = "station_exit" | "motorway_junction" | "airport_terminal"

/**
 * The primary OpenStreetMap feature tag corresponding to an {@linkcode ExitKind}.
 *
 * @public
 */
export type ExitOSMTag = "railway=subway_entrance" | "highway=motorway_junction" | typeof TERMINAL_EGRESS_OSM_TAG

/**
 * A recognized transit-egress, terminal-departure, or highway-junction span in UTF-16 code-unit offsets.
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
	 * The exit or boarding reference (`ref=*`), such as `"B"`, `"B2"`, `"4"`,
	 * `"123"`, `"42A"`, `"North"`, or `"3"`.
	 */
	readonly ref: string
	/**
	 * The paired highway route span for a motorway junction (`I-95`, `M1`, `Autobahn A7`),
	 * or `null` when no route span is paired.
	 */
	readonly route: RouteSpan | null
}

/**
 * A compound query pairing a subject or landmark with an exit or terminal-egress anchor
 * in either subject-first (`"Denny's, Exit 123 off I-95"`, `"Grand Central, Exit B"`)
 * or exit-first (`"Exit B, Shinjuku Station"`) order.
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

function alternationFrom(items: readonly string[]): string {
	return items.map((item) => escapeRegExp(item).replaceAll(/\s+/gu, String.raw`\s+`)).join("|")
}

const QUALIFIED_TERMINAL_LEADERS = alternationFrom(surface.qualifiedLeaders)
const CONTEXTUAL_TERMINAL_LEADERS = alternationFrom(surface.contextualLeaders)
const CJK_TERMINAL_LEADERS = alternationFrom(surface.cjkLeaders)

/**
 * Fast keyword pre-filter indicating that `text` may contain an exit, junction,
 * or airport terminal boarding designator.
 */
export const EXIT_LEADER_HINT = new RegExp(
	`(?:exit|junction|jct|interchange|ausfahrt|ausgang|anschlussstelle|sortie|salida|uscita|出口|${CONTEXTUAL_TERMINAL_LEADERS}|flugsteig|${CJK_TERMINAL_LEADERS})`,
	"iu"
)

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
 * Numeric `exit` admitted as a station exit only when paired with a non-street transit station anchor.
 */
const CONTEXTUAL_STATION_EXIT_NUMERIC = /(?:^|[\s,;(])(exit\s+([0-9]{1,3}[A-Za-z]?))(?=$|[\s,;.)\]])/giu

/**
 * Transit-station anchor vocabulary admitting numeric `Exit <n>` outside street addresses.
 */
const TRANSIT_STATION_ANCHOR =
	/(?:\b(?:station|bahnhof|hauptbahnhof|hbf|gare|stazione|estaci[oó]n|subway|metro|underground|u-bahn|s-bahn|mrt|bart|rail|transit)\b|駅|站|역)/iu

/**
 * Explicitly airport- or boarding-qualified terminal departure designators.
 */
const TERMINAL_QUALIFIED_DEPARTURE = new RegExp(
	String.raw`(?:^|[\s,;(])((?:${QUALIFIED_TERMINAL_LEADERS})\s+([A-Za-z][0-9]{0,3}|[0-9]{1,3}[A-Za-z]?))(?=$|[\s,;.)\]])`,
	"giu"
)

/**
 * CJK boarding designator followed by a ref (`搭乗口 14`, `登机口 B12`).
 */
const CJK_TERMINAL_DEPARTURE_AFTER = new RegExp(
	String.raw`((?:${CJK_TERMINAL_LEADERS})\s*([A-Za-z]?[0-9]{1,3}[A-Za-z]?))(?=$|[\s,;.)\]\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])`,
	"gu"
)

/**
 * CJK ref followed by a boarding designator (`14番搭乗口`, `B12登机口`).
 */
const CJK_TERMINAL_DEPARTURE_BEFORE = new RegExp(
	String.raw`(([A-Za-z]?[0-9]{1,3}[A-Za-z]?番?)(?:${CJK_TERMINAL_LEADERS}))`,
	"gu"
)

const CJK_TERMINAL_ADJACENCY = new RegExp(`(?:${CJK_TERMINAL_LEADERS})`, "u")

/**
 * Numbered terminal departure designators admitted only with a non-street airport,
 * terminal, or concourse anchor.
 *
 * The ref pattern requires at least one digit so thoroughfare names never match.
 */
const CONTEXTUAL_TERMINAL_DEPARTURE = new RegExp(
	String.raw`(?:^|[\s,;(])((?:${CONTEXTUAL_TERMINAL_LEADERS})\s+([A-Za-z]?[0-9]{1,3}[A-Za-z]?))(?=$|[\s,;.)\]])`,
	"giu"
)

/**
 * Airport, terminal, or concourse anchor vocabulary admitting contextual terminal departure refs.
 */
const AIRPORT_TERMINAL_ANCHOR =
	/(?:\b(?:airport|aeroport|aéroport|flughafen|aeropuerto|aeroporto|airfield|concourse|terminal)\b|空港|机场|機場|공항)/iu

/**
 * Separator trailing a leading subject before an exit span
 * (`Denny's, Exit 123 off I-95`, `gas station near Exit 123 off I-95`).
 */
const COMPOUND_SEPARATOR = /(?:\s*(,)\s*|\s+(near|at|by|off|on|from|next\s+to|outside)\s+|\s+)$/iu

/**
 * Separator leading a trailing station or terminal subject after an exit span
 * (`Exit B, Shinjuku Station`, `Exit B at Shinjuku Station`).
 */
const TRAILING_COMPOUND_SEPARATOR = /^(?:\s*(,)\s*|\s+(at|of|for|in|near|by|from)\s+)/iu

const EXIT_KIND_PRIORITY: Readonly<Record<ExitKind, number>> = {
	[ExitKind.HighwayExit]: 0,
	[ExitKind.TerminalEgress]: 1,
	[ExitKind.StationExit]: 2,
}

function categoryIDFor(kind: ExitKind): ExitCategoryID {
	switch (kind) {
		case ExitKind.HighwayExit:
			return "motorway_junction"
		case ExitKind.TerminalEgress:
			return "airport_terminal"
		case ExitKind.StationExit:
			return "station_exit"
	}
}

function osmTagFor(kind: ExitKind): ExitOSMTag {
	switch (kind) {
		case ExitKind.HighwayExit:
			return "highway=motorway_junction"
		case ExitKind.TerminalEgress:
			return TERMINAL_EGRESS_OSM_TAG
		case ExitKind.StationExit:
			return "railway=subway_entrance"
	}
}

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
		categoryID: categoryIDFor(kind),
		osmTag: osmTagFor(kind),
		ref,
		route,
	}
}

/**
 * Reports whether any comma-delimited segment of `text` has street-address or house-number grammar.
 */
function hasPostalSegment(text: string): boolean {
	const segments = text
		.split(/\s*,\s*/u)
		.map((segment) => segment.trim())
		.filter((segment) => segment.length > 0)

	if (!segments.length) return false

	return segments.some(
		(segment, index) =>
			hasLeadingHouseNumber(segment) || hasStreetThoroughfareShape(segment, segments.length >= 2 || index > 0)
	)
}

function collectPatternMatches(
	text: string,
	pattern: RegExp,
	kind: ExitKind,
	refGroup: number,
	options: {
		readonly normalizeRef?: (raw: string) => string
		readonly accept?: (start: number, end: number) => boolean
	} = {}
): ExitSpan[] {
	const normalizeRef = options.normalizeRef ?? ((raw: string) => raw)
	const results: ExitSpan[] = []

	for (const match of text.matchAll(pattern)) {
		const full = match[0]
		const captured = match[1]
		const rawRef = match[refGroup]

		if (!captured || !rawRef || match.index == null) continue

		const innerOffset = full.indexOf(captured)
		const start = match.index + innerOffset
		const end = start + captured.length

		if (options.accept && !options.accept(start, end)) continue

		results.push(makeExitSpan(text, start, end, kind, normalizeRef(rawRef), null))
	}

	return results
}

function remainderOutside(text: string, start: number, end: number): string {
	return `${text.slice(0, start)} ${text.slice(end)}`.replaceAll(/\s+/gu, " ").trim()
}

/**
 * Recognizes non-overlapping transit-exit, terminal-departure, and highway-junction spans
 * in `text` given precomputed {@linkcode RouteSpan} entries from the `route` recognizer.
 *
 * Bare `exit` without a ref, transit qualifier, or route produces no span.
 * Bare numbered boarding references require an airport, terminal, or concourse
 * anchor outside postal-address grammar.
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

	const inputLooksPostal = hasPostalAddressGrammar(text)

	candidates.push(...collectPatternMatches(text, MOTORWAY_EXIT_DIRECT, ExitKind.HighwayExit, 3))
	candidates.push(...collectPatternMatches(text, TERMINAL_QUALIFIED_DEPARTURE, ExitKind.TerminalEgress, 2))
	candidates.push(...collectPatternMatches(text, CJK_TERMINAL_DEPARTURE_AFTER, ExitKind.TerminalEgress, 2))

	candidates.push(
		...collectPatternMatches(text, CJK_TERMINAL_DEPARTURE_BEFORE, ExitKind.TerminalEgress, 2, {
			normalizeRef: (raw) => raw.replace(/番$/u, ""),
		})
	)

	if (!inputLooksPostal) {
		candidates.push(
			...collectPatternMatches(text, CONTEXTUAL_TERMINAL_DEPARTURE, ExitKind.TerminalEgress, 2, {
				accept: (start, end) => {
					const remainder = remainderOutside(text, start, end)

					return Boolean(remainder) && !hasPostalSegment(remainder) && AIRPORT_TERMINAL_ANCHOR.test(remainder)
				},
			})
		)
	}

	candidates.push(...collectPatternMatches(text, TRANSIT_QUALIFIED_EXIT, ExitKind.StationExit, 2))
	candidates.push(...collectPatternMatches(text, CLAUSE_INITIAL_STATION_EXIT, ExitKind.StationExit, 2))
	candidates.push(...collectPatternMatches(text, AUSGANG_EXIT, ExitKind.StationExit, 2))
	candidates.push(...collectPatternMatches(text, CJK_EXIT_AFTER, ExitKind.StationExit, 2))

	candidates.push(
		...collectPatternMatches(text, CJK_EXIT_BEFORE, ExitKind.StationExit, 2, {
			normalizeRef: (raw) => raw.replace(/番$/u, ""),
		})
	)

	candidates.push(...collectPatternMatches(text, GENERIC_STATION_EXIT, ExitKind.StationExit, 2))
	candidates.push(...collectPatternMatches(text, FRENCH_STATION_EXIT_NUMERIC, ExitKind.StationExit, 2))
	candidates.push(...collectPatternMatches(text, DIRECTIONAL_BEFORE_EXIT, ExitKind.StationExit, 2))

	if (!inputLooksPostal) {
		candidates.push(
			...collectPatternMatches(text, CONTEXTUAL_STATION_EXIT_NUMERIC, ExitKind.StationExit, 2, {
				accept: (start, end) => {
					const remainder = remainderOutside(text, start, end)

					return Boolean(remainder) && !hasPostalSegment(remainder) && TRANSIT_STATION_ANCHOR.test(remainder)
				},
			})
		)
	}

	if (!candidates.length) return []

	candidates.sort((a, b) => {
		const lenDiff = b.end - b.start - (a.end - a.start)

		if (lenDiff !== 0) return lenDiff

		if (a.kind !== b.kind) return EXIT_KIND_PRIORITY[a.kind] - EXIT_KIND_PRIORITY[b.kind]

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
 * Splits a compound exit query from precomputed {@linkcode ExitSpan} entries
 * in subject-first or exit-first order.
 *
 * Returns `null` when no span pairs with a non-postal subject.
 *
 * @public
 */
export function extractCompoundExitFromSpans(text: string, spans: readonly ExitSpan[]): CompoundExitSpan | null {
	if (!spans.length) return null

	// 1. Subject-first compound (`Denny's, Exit 123 off I-95`, `Grand Central, Exit B`).
	const trailingExit = spans.find((span) => text.slice(0, span.start).trim().length > 0)

	if (trailingExit) {
		const prefix = text.slice(0, trailingExit.start)
		const sepMatch = COMPOUND_SEPARATOR.exec(prefix)

		let rawSubject: string
		let separator: string

		if (sepMatch) {
			rawSubject = prefix.slice(0, sepMatch.index)
			separator = (sepMatch[1] ?? sepMatch[2] ?? " ").toLowerCase()
		} else if (
			(trailingExit.kind === ExitKind.StationExit && trailingExit.text.includes("出口")) ||
			(trailingExit.kind === ExitKind.TerminalEgress && CJK_TERMINAL_ADJACENCY.test(trailingExit.text))
		) {
			rawSubject = prefix
			separator = ""
		} else {
			rawSubject = ""
			separator = ""
		}

		const subject = rawSubject.trim()

		if (subject && !hasPostalSegment(subject)) {
			const subjectStart = text.indexOf(subject)

			return {
				subject,
				subjectStart,
				subjectEnd: subjectStart + subject.length,
				separator,
				exit: trailingExit,
			}
		}
	}

	// 2. Exit-first compound (`Exit B, Shinjuku Station`, terminal boarding point + terminal name).
	const leadingExit = spans.find(
		(span) => text.slice(0, span.start).trim().length === 0 && text.slice(span.end).trim().length > 0
	)

	if (!leadingExit) return null

	const suffix = text.slice(leadingExit.end)
	const sepMatch = TRAILING_COMPOUND_SEPARATOR.exec(suffix)

	if (!sepMatch) return null

	const afterSepStart = leadingExit.end + sepMatch[0].length
	const rawSubject = text.slice(afterSepStart)
	const subject = rawSubject.trim()

	if (!subject || hasPostalSegment(subject) || hasPostalAddressGrammar(subject)) return null

	const leadingWhitespace = rawSubject.length - rawSubject.trimStart().length
	const subjectStart = afterSepStart + leadingWhitespace

	return {
		subject,
		subjectStart,
		subjectEnd: subjectStart + subject.length,
		separator: (sepMatch[1] ?? sepMatch[2]!).toLowerCase(),
		exit: leadingExit,
	}
}
