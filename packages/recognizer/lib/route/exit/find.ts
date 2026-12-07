// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Route-backed entry points for transit-egress, terminal-departure, and highway-junction recognition.
 */

import {
	type CompoundExitSpan,
	EXIT_LEADER_HINT,
	type ExitSpan,
	exitSpans,
	extractCompoundExitFromSpans,
} from "#route/exit/match"
import { findRouteSpans } from "#route/find"
import type { RouteSpansOptions } from "#route/readers"

/**
 * Recognizes non-overlapping transit-exit, terminal-departure, and highway-junction spans in `text`.
 *
 * Calls {@linkcode findRouteSpans} only when `text` contains an exit, junction, or boarding keyword.
 *
 * @public
 */
export function findExitSpans(text: string, options: RouteSpansOptions = {}): ExitSpan[] {
	if (!text || !EXIT_LEADER_HINT.test(text)) return []

	const routes = findRouteSpans(text, options)

	return exitSpans(text, routes)
}

/**
 * Splits a compound query pairing a subject or landmark with an exit or terminal-egress anchor
 * (`"Denny's, Exit 123 off I-95"`, `"Shinjuku Station 出口B"`, `"Exit B, Shinjuku Station"`).
 *
 * Returns `null` when `text` has no exit span or no paired non-postal subject.
 *
 * @public
 */
export function extractCompoundExit(text: string, options: RouteSpansOptions = {}): CompoundExitSpan | null {
	const spans = findExitSpans(text, options)

	return extractCompoundExitFromSpans(text, spans)
}
