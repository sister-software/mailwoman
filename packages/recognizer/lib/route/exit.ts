// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Structured transit-egress, terminal-departure, and highway-junction span recognition.
 *
 *   Separates OpenStreetMap's egress feature classes instead of collapsing them under bare `exit`:
 *
 *   - `station_exit` (`railway=subway_entrance` / `entrance=exit`): transit station exits carrying a
 *     ref or directional label (`Exit B`, `Subway Exit 3`, `Ausgang Nord`, `Sortie 2`, `出口B`).
 *   - `highway_exit` (`highway=motorway_junction`): numbered junctions paired with a recognized
 *     highway route (`Exit 123 off I-95`, `Junction 4 M1`, `Ausfahrt 42 Autobahn A7`)
 *     or an unambiguous motorway designator (`Highway Exit 123`, `Ausfahrt 42`).
 *   - `terminal_egress`: airport terminal boarding points carrying an explicit boarding
 *     qualifier or paired with an airport, terminal, or concourse anchor.
 *
 *   Bare unanchored `exit` produces no span here so callers handle its ambiguity explicitly.
 */

export { extractCompoundExit, findExitSpans } from "#route/exit/find"

export {
	type CompoundExitSpan,
	type ExitCategoryID,
	ExitKind,
	type ExitOSMTag,
	type ExitSpan,
	exitSpans,
	extractCompoundExitFromSpans,
} from "#route/exit/match"
