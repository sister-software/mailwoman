// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The lexical query over SQLite FTS5.
 *
 * Every user token becomes a quoted FTS5 term so user text never reaches the FTS5
 * parser as an operator, column filter, or bare wildcard.
 */

import { parseJSONStrict } from "@mailwoman/core/values/json"
import { type SearchRecord, TABLE_ROW_LEVEL } from "@mailwoman/react/search/types"

import type { SearchDatabase } from "./database.ts"

/**
 * The maximum rows one lexical query reads before section collapse.
 */
export const LEXICAL_ROWS = 40

/**
 * Minimum distinct pages from exact matching before also merging prefix-wildcard rows.
 */
const EXACT_SUFFICIENT_PAGES = 3

/**
 * `bm25` column weights: a heading match counts ten times a body match.
 */
const HEADINGS_WEIGHT = 10
const CONTENT_WEIGHT = 1

/**
 * The share of its `bm25` score a table row keeps.
 *
 * A row's headings column is short, so length normalization inflates its score.
 * This factor keeps matching pages and sections above matching option names.
 */
const TABLE_ROW_SCORE_FACTOR = 0.5

/**
 * The share of its `bm25` score a comparison or legal-terms subsection keeps.
 *
 * Comparison cards and dated agreement clauses repeat product terms inside short headings.
 * Page roots (`anchor = ''`) keep full weight so competitor and agreement queries
 * still land on their target page first.
 */
const SUBSECTION_DEMOTE_SCORE_FACTOR = 0.35

interface RecordRow {
	id: number
	url: string
	anchor: string
	hierarchy: string
	content: string
	level: number
	position: number
}

const DEMOTED_SUBSECTION_SQL =
	"(r.url = '/compare' OR r.url LIKE '/compare/%' OR r.url LIKE '/%/compare' OR r.url LIKE '/%/compare/%' OR r.url LIKE '/license/terms/%' OR r.url LIKE '/%/license/terms/%') AND r.anchor != ''"

const SQL = `SELECT r.rowid AS id, r.url, r.anchor, r.hierarchy, r.content, r.level, r.position
 FROM records_fts JOIN records r ON r.rowid = records_fts.rowid
 WHERE records_fts MATCH ?
 ORDER BY bm25(records_fts, ${HEADINGS_WEIGHT}, ${CONTENT_WEIGHT})
   * (CASE WHEN r.level = ${TABLE_ROW_LEVEL} THEN ${TABLE_ROW_SCORE_FACTOR} ELSE 1 END)
   * (CASE WHEN ${DEMOTED_SUBSECTION_SQL} THEN ${SUBSECTION_DEMOTE_SCORE_FACTOR} ELSE 1 END),
   r.level, r.position
 LIMIT ${LEXICAL_ROWS}`

/**
 * Quotes one token for safe inclusion in an FTS5 `MATCH` expression.
 */
export function quoteTerm(text: string): string {
	return `"${text.replaceAll('"', '""')}"`
}

/**
 * Builds an exact FTS5 `MATCH` expression where every token must match without a wildcard.
 */
export function exactMatchExpression(tokens: readonly string[]): string | null {
	if (!tokens.length) return null

	return tokens.map(quoteTerm).join(" ")
}

/**
 * Builds a prefix FTS5 `MATCH` expression with a trailing `*` on the last token.
 */
export function matchExpression(tokens: readonly string[]): string | null {
	if (!tokens.length) return null

	return tokens
		.map((token, index) => (index === tokens.length - 1 ? `${quoteTerm(token)}*` : quoteTerm(token)))
		.join(" ")
}

/**
 * Builds a prefix FTS5 `MATCH` expression with a trailing `*` on every token.
 *
 * Used when querying Porter-stemmed terms returned by typo correction, because passing an
 * already-stemmed word like `"revers"` without `*` causes Porter to stem it a second time.
 */
export function prefixAllMatchExpression(tokens: readonly string[]): string | null {
	if (!tokens.length) return null

	return tokens.map((token) => `${quoteTerm(token)}*`).join(" ")
}

/**
 * Options controlling lexical query matching behavior.
 */
export interface LexicalQueryOptions {
	/**
	 * Applies a trailing `*` prefix wildcard to every token instead of exact-first matching.
	 */
	prefixAll?: boolean
}

const FALLBACK_LIKE_SQL = `SELECT r.rowid AS id, r.url, r.anchor, r.hierarchy, r.content, r.level, r.position
 FROM records r
 WHERE r.headings LIKE ? OR r.content LIKE ?
 ORDER BY (CASE WHEN r.headings LIKE ? THEN 0 ELSE 1 END), r.level, r.position
 LIMIT ${LEXICAL_ROWS}`

const CJK_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

function mapRows(rows: readonly RecordRow[]): SearchRecord[] {
	return rows.map((row) => ({
		...row,
		id: String(row.id),
		hierarchy: parseJSONStrict<(string | null)[]>(row.hierarchy),
	}))
}

function distinctPageCount(rows: readonly RecordRow[]): number {
	return new Set(rows.map((row) => row.url)).size
}

function mergeUniqueRows(primary: readonly RecordRow[], secondary: readonly RecordRow[]): RecordRow[] {
	const seen = new Set(primary.map((row) => row.id))
	const merged = [...primary]

	for (const row of secondary) {
		if (seen.has(row.id)) continue

		seen.add(row.id)
		merged.push(row)

		if (merged.length >= LEXICAL_ROWS) break
	}

	return merged
}

/**
 * Runs a lexical search for `tokens`, preferring exact matches ahead of prefix expansions.
 */
export async function lexicalRows(
	db: SearchDatabase,
	tokens: readonly string[],
	options: LexicalQueryOptions = {}
): Promise<SearchRecord[]> {
	if (options.prefixAll) {
		const prefixAllExpression = prefixAllMatchExpression(tokens)

		if (!prefixAllExpression) return []

		const rows = await db.query<RecordRow>(SQL, [prefixAllExpression])

		return mapRows(rows)
	}

	const exactExpression = exactMatchExpression(tokens)
	const prefixExpression = matchExpression(tokens)

	if (!exactExpression || !prefixExpression) return []

	let rows = await db.query<RecordRow>(SQL, [exactExpression])

	if (distinctPageCount(rows) < EXACT_SUFFICIENT_PAGES) {
		const prefixRows = await db.query<RecordRow>(SQL, [prefixExpression])
		rows = mergeUniqueRows(rows, prefixRows)
	}

	// FTS5 `trigram` requires at least three codepoints per term.
	// Short CJK queries fall back to LIKE.
	if (!rows.length && tokens.some((token) => CJK_SCRIPT.test(token))) {
		const pattern = `%${tokens.join("%")}%`
		rows = await db.query<RecordRow>(FALLBACK_LIKE_SQL, [pattern, pattern, pattern])
	}

	return mapRows(rows)
}
