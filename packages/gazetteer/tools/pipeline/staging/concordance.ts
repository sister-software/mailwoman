// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Wikidata QID and French INSEE code concordance lookup against Who's On First.
 *
 * Reads `wd:id` (and `fra-insee:code` when present) from `candidate.db`, and supplements
 * `fra-insee:code` (plus any missing `wd:id`) from `admin-global-priority.db` when available.
 */

import { parseJSONStrict } from "@mailwoman/core/values/json"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import type { PathBuilderLike } from "path-ts"

/**
 * Identifier space that matched a staged row to a Who's On First place.
 */
export type WOFConcordanceBasis = "wikidata" | "insee"

/**
 * In-memory lookup maps from external identifiers to Who's On First `spr_id`s.
 */
export interface WOFConcordanceMaps {
	readonly byWikidata: ReadonlyMap<string, number>
	readonly byINSEE: ReadonlyMap<string, number>
}

/**
 * Result of concording one staged row's external identifiers.
 */
export interface WOFConcordanceMatch {
	wofID: number | null
	basis: WOFConcordanceBasis | null
	hasWikidataTag: boolean
	hasINSEETag: boolean
}

/**
 * Inputs for {@link loadWOFConcordances}.
 */
export interface LoadWOFConcordancesOptions {
	candidatePath: PathBuilderLike
	/**
	 * Optional `admin-global-priority.db` supplying `fra-insee:code` concordances
	 * (and any `wd:id` rows absent from `candidate.db`).
	 */
	adminPath?: PathBuilderLike
}

const WIKIDATA_QID_PATTERN = /^Q[1-9]\d*$/i
const INSEE_CODE_PATTERN = /^(?:[0-9]{5}|2[AB][0-9]{3})$/i

/**
 * Normalizes a raw OSM `wikidata` tag (taking the first semicolon-delimited token) to
 * an upper-case QID such as `Q1842`, or `null` when absent or malformed.
 */
export function extractWikidataQID(raw: string | null | undefined): string | null {
	if (typeof raw !== "string") return null

	for (const part of raw.split(";")) {
		const trimmed = part.trim()

		if (WIKIDATA_QID_PATTERN.test(trimmed)) {
			return trimmed.toUpperCase()
		}
	}

	return null
}

/**
 * Extracts a normalized 5-character French INSEE commune code (`ref:INSEE`, `ref:FR:INSEE`, or `insee`)
 * from raw `tags_json`, or `null` when absent or malformed.
 */
export function extractINSEECode(tagsJSON: string | null | undefined): string | null {
	if (typeof tagsJSON !== "string" || !tagsJSON.length) return null

	let parsed: Record<string, unknown>

	try {
		parsed = parseJSONStrict<Record<string, unknown>>(tagsJSON)
	} catch {
		return null
	}

	if (typeof parsed !== "object" || parsed === null) return null

	for (const key of ["ref:INSEE", "ref:FR:INSEE", "insee"]) {
		const raw = parsed[key]

		if (typeof raw !== "string") continue

		const trimmed = raw.trim().toUpperCase()

		if (INSEE_CODE_PATTERN.test(trimmed)) {
			return trimmed
		}
	}

	return null
}

function loadSourceMap(
	db: DatabaseClient<CandidateDatabase>,
	source: "wd:id" | "fra-insee:code",
	target: Map<string, number>,
	normalize: (raw: string) => string | null
): void {
	const rows = db
		.prepare("SELECT id, other_id FROM concordances WHERE other_source = ? ORDER BY id ASC")
		.iterate(source) as Iterable<{ id: number; other_id: string }>

	for (const row of rows) {
		const key = normalize(row.other_id)

		if (key === null || target.has(key)) continue

		target.set(key, Number(row.id))
	}
}

/**
 * Loads `wd:id` and `fra-insee:code` concordance tables from `candidate.db` and optional `adminPath`.
 */
export function loadWOFConcordances(options: LoadWOFConcordancesOptions): WOFConcordanceMaps {
	const byWikidata = new Map<string, number>()
	const byINSEE = new Map<string, number>()

	const normalizeINSEE = (raw: string): string | null => {
		const trimmed = raw.trim().toUpperCase()

		return INSEE_CODE_PATTERN.test(trimmed) ? trimmed : null
	}

	{
		using db = new DatabaseClient<CandidateDatabase>(options.candidatePath, { readOnly: true })

		if (tableExists(db, "concordances")) {
			loadSourceMap(db, "wd:id", byWikidata, extractWikidataQID)
			loadSourceMap(db, "fra-insee:code", byINSEE, normalizeINSEE)
		}
	}

	if (options.adminPath != null) {
		using admin = new DatabaseClient<CandidateDatabase>(options.adminPath, { readOnly: true })

		if (tableExists(admin, "concordances")) {
			loadSourceMap(admin, "fra-insee:code", byINSEE, normalizeINSEE)
			loadSourceMap(admin, "wd:id", byWikidata, extractWikidataQID)
		}
	}

	return { byWikidata, byINSEE }
}

/**
 * Concords one staged row by `wikidata` QID first, then French `ref:INSEE` code.
 */
export function concordPlaceTags(
	wikidata: string | null | undefined,
	tagsJSON: string | null | undefined,
	maps: WOFConcordanceMaps
): WOFConcordanceMatch {
	const qid = extractWikidataQID(wikidata)
	const insee = extractINSEECode(tagsJSON)
	const hasWikidataTag = qid !== null
	const hasINSEETag = insee !== null

	if (qid !== null) {
		const matched = maps.byWikidata.get(qid)

		if (typeof matched === "number") {
			return { wofID: matched, basis: "wikidata", hasWikidataTag, hasINSEETag }
		}
	}

	if (insee !== null) {
		const matched = maps.byINSEE.get(insee)

		if (typeof matched === "number") {
			return { wofID: matched, basis: "insee", hasWikidataTag, hasINSEETag }
		}
	}

	return { wofID: null, basis: null, hasWikidataTag, hasINSEETag }
}
