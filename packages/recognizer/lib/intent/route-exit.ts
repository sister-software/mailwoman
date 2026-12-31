// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Pure transit-station exit, terminal-departure, and highway-junction intent recognition.
 *
 *   Recognizes compound and standalone egress queries such as `"Exit B, Shinjuku Station"`,
 *   `"Denny's, Exit 123 off I-95"`, and `"Starbucks, Exit 42 off I-90"` without pulling
 *   WebAssembly route automata into `@mailwoman/recognizer/intent`.
 */

import { hasPostalAddressGrammar } from "#intent/address-guard"
import { trimmedTextSpan } from "#intent/span"
import { QueryIntentKind, type RouteExitIntentRecognition } from "#intent/types"
import { EXIT_LEADER_HINT, ExitKind, type ExitSpan, exitSpans, extractCompoundExitFromSpans } from "#route/exit/match"
import type { TextSpan } from "#types"

/**
 * Pure highway-route designators paired directly with an exit or junction leader
 * (`Exit 123 off I-95`, `Exit 42 off I-90`, `Junction 4 M1`, `Ausfahrt 42 Autobahn A7`).
 */
const HIGHWAY_EXIT_WITH_ROUTE_BEFORE =
	/(?:^|[\s,;(])((?:(?:highway|freeway|interstate|motorway|expressway|autobahn)\s+)?(?:exit|junction|jct\.?|interchange|ausfahrt|anschlussstelle|sortie|salida|uscita)\s+([0-9]{1,4}[A-Za-z]?)(?:\s*,\s*|\s+(?:(?:off|on|from|at|to|of|sur|von|der|auf|an\s+der|de\s+l['’]|de|du|en|da|di)\s+)?)(?:(?:interstate|highway|us|sr|rt|route|autobahn|autoroute)\s+[A-Za-z]?\d{1,4}[A-Za-z]?|(?:I|US|SR|AP|CV|RN|RD|SH)-\d{1,4}[A-Za-z]?|[AMBD]\d{1,3}))(?=$|[\s,;.)\]])/giu

const HIGHWAY_EXIT_WITH_ROUTE_AFTER =
	/(?:^|[\s,;(])((?:(?:interstate|highway|us|sr|rt|route|autobahn|autoroute)\s+[A-Za-z]?\d{1,4}[A-Za-z]?|(?:I|US|SR|AP|CV|RN|RD|SH)-\d{1,4}[A-Za-z]?|[AMBD]\d{1,3})(?:\s*,\s*|\s+)(?:(?:highway|freeway|interstate|motorway|expressway|autobahn)\s+)?(?:exit|junction|jct\.?|interchange|ausfahrt|anschlussstelle|sortie|salida|uscita)\s+([0-9]{1,4}[A-Za-z]?))(?=$|[\s,;.)\]])/giu

function collectPureHighwayExitSpans(text: string): ExitSpan[] {
	const results: ExitSpan[] = []

	for (const pattern of [HIGHWAY_EXIT_WITH_ROUTE_BEFORE, HIGHWAY_EXIT_WITH_ROUTE_AFTER]) {
		for (const match of text.matchAll(pattern)) {
			const full = match[0]
			const captured = match[1]
			const ref = match[2]

			if (!captured || !ref || match.index == null) continue

			const innerOffset = full.indexOf(captured)
			const start = match.index + innerOffset
			const end = start + captured.length

			results.push({
				start,
				end,
				text: text.slice(start, end),
				kind: ExitKind.HighwayExit,
				categoryID: "motorway_junction",
				osmTag: "highway=motorway_junction",
				ref,
				route: null,
			})
		}
	}

	return results
}

function mergeExitSpans(primary: readonly ExitSpan[], secondary: readonly ExitSpan[]): ExitSpan[] {
	const combined = [...primary, ...secondary]

	if (!combined.length) return []

	combined.sort((a, b) => {
		const lenDiff = b.end - b.start - (a.end - a.start)

		if (lenDiff !== 0) return lenDiff

		return a.start - b.start
	})

	const kept: ExitSpan[] = []

	for (const span of combined) {
		const overlaps = kept.some((existing) => span.start < existing.end && existing.start < span.end)

		if (!overlaps) {
			kept.push(span)
		}
	}

	kept.sort((a, b) => a.start - b.start)

	return kept
}

/**
 * Recognizes a structured transit-station exit, terminal boarding point,
 * or highway-junction query in `text`.
 *
 * Returns `null` for postal addresses (`45 Station Rd, Oxford`), bare toponyms,
 * and queries that contain no compound or standalone egress span.
 *
 * @public
 */
export function recognizeRouteExitQuery(text: string): RouteExitIntentRecognition | null {
	const span = trimmedTextSpan(text, 0, text.length)

	if (!span || !EXIT_LEADER_HINT.test(span.body)) return null

	if (hasPostalAddressGrammar(span.body)) return null

	const spans = mergeExitSpans(collectPureHighwayExitSpans(text), exitSpans(text, []))

	if (!spans.length) return null

	const compound = extractCompoundExitFromSpans(text, spans)

	if (compound) {
		const subjectSpan: TextSpan = {
			start: compound.subjectStart,
			end: compound.subjectEnd,
			body: compound.subject,
		}

		return {
			kind: QueryIntentKind.RouteExit,
			outcomeKind: null,
			exit: compound.exit,
			subject: subjectSpan,
			separator: compound.separator,
			conjunction: null,
			span,
		}
	}

	if (spans.length === 1 && spans[0]!.start === span.start && spans[0]!.end === span.end) {
		return {
			kind: QueryIntentKind.RouteExit,
			outcomeKind: null,
			exit: spans[0]!,
			subject: null,
			separator: null,
			conjunction: null,
			span,
		}
	}

	return null
}
