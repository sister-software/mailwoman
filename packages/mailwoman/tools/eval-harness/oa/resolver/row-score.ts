// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Grades one OpenAddresses row by admin match and by distance from the resolved place to the row's point.
 */

import { expandPlacetypeFilter } from "@mailwoman/codex/labels/placetype-map"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import type { LocalityMatcher } from "#tools/eval-harness/oa/resolver/admin-match"
import { regionMatches } from "#tools/eval-harness/oa/resolver/admin-match"
import type { ArmResult } from "#tools/eval-harness/oa/resolver/aggregate"
import type { OARow } from "#tools/eval-harness/oa/resolver/rows"
import type { Resolved } from "#tools/eval-harness/oa/resolver/tree-hits"
import { finestTreeHit } from "#tools/eval-harness/oa/resolver/tree-hits"

/**
 * Result for one row, with the resolved names that the `--errors-json` dump uses to classify misses.
 *
 * A wrong `resolvedLoc` points to resolver ranking.
 * A missing value points to coverage or parsing.
 */
export interface RowScore extends ArmResult {
	resolvedLoc: string | null
	resolvedLocID: number | null
	resolvedReg: string | null
}

/**
 * Scores the resolved places for one row against the row's expected admin names and point.
 *
 * The comparison uses names because OpenAddresses rows contain no WOF ID.
 * {@linkcode LocalityMatcher} decides the locality match.
 * `regionMatches` accepts a region name or abbreviation.
 *
 * The locality lookup prefers a `locality` place and falls back to any placetype that
 * the resolver's `locality` filter expands to, such as `localadmin`.
 * New England towns are `localadmin` in WOF, so a `locality`-only lookup would miss them.
 */
export function scoreResolvedRow(row: OARow, resolved: Resolved[], localityMatches: LocalityMatcher): RowScore {
	const best = finestTreeHit(resolved)

	const locNode =
		resolved.find((r) => r.placetype === "locality") ??
		resolved.find((r) => expandPlacetypeFilter(["locality"]).includes(r.placetype))

	const locRaw = locNode?.name
	const regResolved = resolved.find((r) => r.placetype === "region")

	return {
		locMatch: localityMatches(row.expected.locality ?? null, locNode ?? null),
		regMatch: regionMatches(regResolved?.name ?? null, row.expected.region ?? null),
		resolved: !!best,
		err: best ? haversine(best.lat, best.lon, row.lat, row.lon) : null,
		resolvedLoc: locRaw ?? null,
		resolvedLocID: locNode?.id ?? null,
		resolvedReg: regResolved?.name ?? null,
	}
}
