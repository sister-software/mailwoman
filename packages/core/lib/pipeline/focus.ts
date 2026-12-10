// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Opt-in spatial focus hint derivation for the runtime pipeline.
 *
 *   A caller may pass `focus: { bbox }` or `focus: { point }` with `hintPolicy`:
 *   - `"none"` (default): derives no locale hint.
 *   - `"dominant"`: derives a country hint only when one country covers at least
 *     `dominantMinimumShare` (default `0.8`) of the focused region.
 *   - `"each"`: collects every intersecting country for caller-driven multi-country evaluation
 *     and selects the highest-share country as the primary hint.
 *
 *   Explicit `opts.localeHint` always takes precedence over any focus-derived hint.
 */

import type { FocusHintPolicy, FocusPlaceShare, PipelineFocus } from "#pipeline/types"

/**
 * Default minimum box-coverage share required by `hintPolicy: "dominant"`.
 */
export const DEFAULT_DOMINANT_MINIMUM_SHARE = 0.8

/**
 * Derived focus hints returned by {@link deriveFocusHints}.
 */
export interface DerivedFocusHints {
	/**
	 * Primary ISO 3166-1 alpha-2 country hint for `safeClassify`, or `null` when none applies.
	 */
	localeHint: string | null
	/**
	 * All intersecting country hints ordered by descending coverage share (non-empty for `"each"`).
	 */
	candidateHints: readonly string[]
	policy: FocusHintPolicy
}

/**
 * Converts a {@link PipelineFocus} (`{ bbox }` or `{ point }`) into a WGS-84
 * bounding box tuple `[minLon, minLat, maxLon, maxLat]`.
 *
 * @public
 */
export function focusToBounds(focus: PipelineFocus): readonly [number, number, number, number] {
	if ("bbox" in focus) {
		return focus.bbox
	}

	return [focus.point.lon, focus.point.lat, focus.point.lon, focus.point.lat]
}

/**
 * Derives opt-in classifier country hints from a {@link PipelineFocus} and intersecting country shares.
 *
 * @public
 */
export function deriveFocusHints(
	focus: PipelineFocus | null | undefined,
	countries: readonly FocusPlaceShare[],
	explicitLocaleHint?: string | null
): DerivedFocusHints {
	const policy: FocusHintPolicy = focus?.hintPolicy ?? "none"

	if (explicitLocaleHint) {
		return {
			localeHint: explicitLocaleHint,
			candidateHints: [explicitLocaleHint],
			policy,
		}
	}

	if (!focus || policy === "none") {
		return { localeHint: null, candidateHints: [], policy }
	}

	// Aggregate box coverage shares by uppercase ISO-2 country code.
	const shareByCountry = new Map<string, number>()

	for (const entry of countries) {
		const code = entry.country.trim().toUpperCase()

		if (!code) continue

		shareByCountry.set(code, Math.min(1, (shareByCountry.get(code) ?? 0) + Math.max(0, entry.boxCoverageShare)))
	}

	const ranked = [...shareByCountry.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))

	if (!ranked.length) {
		return { localeHint: null, candidateHints: [], policy }
	}

	if (policy === "dominant") {
		const minShare = focus.dominantMinimumShare ?? DEFAULT_DOMINANT_MINIMUM_SHARE
		const [topCountry, topShare] = ranked[0]!

		if (topShare >= minShare) {
			return {
				localeHint: topCountry,
				candidateHints: [topCountry],
				policy,
			}
		}

		return { localeHint: null, candidateHints: [], policy }
	}

	const candidateHints = ranked.map(([code]) => code)

	return {
		localeHint: candidateHints[0] ?? null,
		candidateHints,
		policy,
	}
}
