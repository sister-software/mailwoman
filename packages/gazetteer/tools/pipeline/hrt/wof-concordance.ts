// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds `wof-wikidata.csv` for `hrt`'s `WofLookup` from Mailwoman's Who's On First database.
 *
 *   Each emitted row stores `wikidata,wof_id,placetype` for an active, unambiguous concordance.
 *   When two active rows at the same highest placetype rank share a Wikidata QID, the QID is omitted.
 */

import { replaceFileAtomically, stagingSiblingPath, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder, type PathBuilderLike } from "path-ts"

const WIKIDATA_ID_PATTERN = /^Q\d+$/u

/**
 * Administrative precedence order used when one Wikidata QID links to both a broader
 * administrative unit and a nested unit (for example a city-state country and its locality).
 */
const PLACETYPE_PRIORITY: Readonly<Record<string, number>> = {
	country: 11,
	macroregion: 10,
	region: 9,
	macrocounty: 8,
	county: 7,
	localadmin: 6,
	locality: 5,
	borough: 4,
	macrohood: 3,
	neighbourhood: 2,
	microhood: 1,
}

/**
 * Options for {@link buildHRTWOFConcordance}.
 */
export interface BuildHRTWOFConcordanceOptions {
	/**
	 * Output path for the generated `wof-wikidata.csv`.
	 */
	out: PathBuilderLike
	/**
	 * Who's On First admin SQLite database (`spr` and `concordances`).
	 *
	 * @defaultValue `wofDatabasePath("admin-global-priority.db")`
	 */
	adminDB?: PathBuilderLike
	onProgress?: (detail: string) => void
}

/**
 * One resolved Wikidata-to-WOF concordance row.
 */
export interface HRTWOFConcordanceRow {
	wikidata: string
	wofID: number
	placetype: string
}

/**
 * Counts and per-placetype breakdown returned by {@link buildHRTWOFConcordance}.
 */
export interface BuildHRTWOFConcordanceResult {
	out: string
	total: number
	byPlacetype: Record<string, number>
	resolvedByRank: number
	droppedAmbiguous: number
}

interface RawConcordanceRow {
	id: number
	wikidata: string
	placetype: string
}

interface BucketEntry {
	wofID: number
	placetype: string
	priority: number
	ambiguous: boolean
}

/**
 * Selects unambiguous Wikidata-to-WOF rows from raw active concordance entries.
 *
 * When a Wikidata QID maps to multiple active WOF rows, the highest-priority placetype wins.
 * A tie at the highest priority marks the QID ambiguous and omits it.
 */
export function selectHRTWOFConcordanceRows(entries: Iterable<RawConcordanceRow>): {
	rows: HRTWOFConcordanceRow[]
	byPlacetype: Record<string, number>
	resolvedByRank: number
	droppedAmbiguous: number
} {
	const bestByWikidata = new Map<string, BucketEntry>()
	let resolvedByRank = 0

	for (const entry of entries) {
		const wikidata = typeof entry.wikidata === "string" ? entry.wikidata.trim().toUpperCase() : ""

		if (!WIKIDATA_ID_PATTERN.test(wikidata)) continue

		const priority = PLACETYPE_PRIORITY[entry.placetype]

		if (priority == null) continue

		const wofID = Number(entry.id)

		if (!Number.isSafeInteger(wofID) || wofID <= 0) continue

		const existing = bestByWikidata.get(wikidata)

		if (!existing) {
			bestByWikidata.set(wikidata, { wofID, placetype: entry.placetype, priority, ambiguous: false })

			continue
		}

		if (existing.wofID === wofID) continue

		if (priority > existing.priority) {
			bestByWikidata.set(wikidata, { wofID, placetype: entry.placetype, priority, ambiguous: false })

			resolvedByRank++
		} else if (priority === existing.priority) {
			existing.ambiguous = true
		} else {
			resolvedByRank++
		}
	}

	const rows: HRTWOFConcordanceRow[] = []
	const byPlacetype: Record<string, number> = {}
	let droppedAmbiguous = 0

	for (const [wikidata, entry] of bestByWikidata) {
		if (entry.ambiguous) {
			droppedAmbiguous++

			continue
		}

		rows.push({ wikidata, wofID: entry.wofID, placetype: entry.placetype })
		byPlacetype[entry.placetype] = (byPlacetype[entry.placetype] ?? 0) + 1
	}

	rows.sort((a, b) => a.wikidata.localeCompare(b.wikidata))

	return { rows, byPlacetype, resolvedByRank, droppedAmbiguous }
}

/**
 * Formats concordance rows into the CSV layout read by `WofLookup::from_csv` in `hrt-profile`.
 */
export function formatHRTWOFConcordanceCSV(rows: readonly HRTWOFConcordanceRow[]): string {
	const lines = ["wikidata,wof_id,placetype"]

	for (const row of rows) {
		lines.push(`${row.wikidata},${row.wofID},${row.placetype}`)
	}

	return `${lines.join("\n")}\n`
}

/**
 * Generates `wof-wikidata.csv` for `hrt` from Mailwoman's Who's On First admin database.
 */
export async function buildHRTWOFConcordance(
	options: BuildHRTWOFConcordanceOptions
): Promise<BuildHRTWOFConcordanceResult> {
	const adminDB = options.adminDB ?? wofDatabasePath("admin-global-priority.db")
	const out = PathBuilder.from(options.out).toString()

	options.onProgress?.(`reading active Wikidata concordances from ${adminDB}`)

	let selection: ReturnType<typeof selectHRTWOFConcordanceRows>

	{
		using db = new DatabaseClient<WOFDatabase>(adminDB, { readOnly: true })

		const rows = db
			.prepare(
				`SELECT
					s.id AS id,
					c.other_id AS wikidata,
					s.placetype AS placetype
				 FROM spr s
				 JOIN concordances c ON c.id = s.id AND c.other_source = 'wd:id'
				 WHERE s.is_current != 0
				   AND s.is_deprecated = 0
				   AND s.is_superseded = 0
				   AND s.is_ceased = 0`
			)
			.iterate() as Iterable<RawConcordanceRow>

		selection = selectHRTWOFConcordanceRows(rows)
	}

	options.onProgress?.(
		`writing ${selection.rows.length.toLocaleString()} WOF concordances (${selection.droppedAmbiguous.toLocaleString()} ambiguous omitted)`
	)

	const csv = formatHRTWOFConcordanceCSV(selection.rows)
	const staging = stagingSiblingPath(out)

	await writeLocalTextFile(csv, staging)
	await replaceFileAtomically(staging, out)

	return {
		out,
		total: selection.rows.length,
		byPlacetype: selection.byPlacetype,
		resolvedByRank: selection.resolvedByRank,
		droppedAmbiguous: selection.droppedAmbiguous,
	}
}
