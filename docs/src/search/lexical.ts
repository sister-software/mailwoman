// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The lexical query.
 *
 *   Every token of the user's text becomes a quoted FTS5 string, so the text never
 *   reaches the FTS5 parser as an operator, a column filter or a bare `*`.
 */

import { parseJSONStrict } from "@mailwoman/core/values/json"
import { type SearchRecord, TABLE_ROW_LEVEL } from "@mailwoman/react/search/types"

import type { SearchDatabase } from "./database.ts"

/**
 * The most rows one lexical query reads, before the rows collapse to one hit per page.
 */
export const LEXICAL_ROWS = 40

/**
 * `bm25` column weights: a match in the heading path counts ten times a match in the content.
 */
const HEADINGS_WEIGHT = 10
const CONTENT_WEIGHT = 1

/**
 * The share of its `bm25` score a table row keeps.
 *
 * A row's headings column is a few words, so its score is large under length normalization.
 * The factor keeps a matching page or section heading above a matching option name.
 */
const TABLE_ROW_SCORE_FACTOR = 0.5

/**
 * The share of its `bm25` score a comparison-page subsection keeps.
 *
 * Comparison cards repeat product terms inside short headings that otherwise outrank core documentation.
 * Page roots (`anchor = ''`) keep full weight so competitor queries still land
 * on their comparison page first.
 */
const COMPARE_SUBSECTION_SCORE_FACTOR = 0.5

interface RecordRow {
	id: number
	url: string
	anchor: string
	hierarchy: string
	content: string
	level: number
	position: number
}

const SQL = `SELECT r.rowid AS id, r.url, r.anchor, r.hierarchy, r.content, r.level, r.position
 FROM records_fts JOIN records r ON r.rowid = records_fts.rowid
 WHERE records_fts MATCH ?
 ORDER BY bm25(records_fts, ${HEADINGS_WEIGHT}, ${CONTENT_WEIGHT})
   * (CASE WHEN r.level = ${TABLE_ROW_LEVEL} THEN ${TABLE_ROW_SCORE_FACTOR} ELSE 1 END)
   * (CASE WHEN (r.url = '/compare' OR r.url LIKE '/compare/%' OR r.url LIKE '/%/compare' OR r.url LIKE '/%/compare/%') AND r.anchor != '' THEN ${COMPARE_SUBSECTION_SCORE_FACTOR} ELSE 1 END),
   r.level, r.position
 LIMIT ${LEXICAL_ROWS}`

export function quoteTerm(text: string): string {
	return `"${text.replaceAll('"', '""')}"`
}

export function matchExpression(tokens: readonly string[]): string | null {
	if (!tokens.length) return null

	return tokens
		.map((token, index) => (index === tokens.length - 1 ? `${quoteTerm(token)}*` : quoteTerm(token)))
		.join(" ")
}

const FALLBACK_LIKE_SQL = `SELECT r.rowid AS id, r.url, r.anchor, r.hierarchy, r.content, r.level, r.position
 FROM records r
 WHERE r.headings LIKE ? OR r.content LIKE ?
 ORDER BY (CASE WHEN r.headings LIKE ? THEN 0 ELSE 1 END), r.level, r.position
 LIMIT ${LEXICAL_ROWS}`

const CJK_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

export async function lexicalRows(db: SearchDatabase, tokens: readonly string[]): Promise<SearchRecord[]> {
	const expression = matchExpression(tokens)

	if (!expression) return []

	let rows = await db.query<RecordRow>(SQL, [expression])

	// FTS5 `trigram` requires at least three codepoints per term.
	// Short CJK queries fall back to LIKE.
	if (!rows.length && tokens.some((token) => CJK_SCRIPT.test(token))) {
		const pattern = `%${tokens.join("%")}%`
		rows = await db.query<RecordRow>(FALLBACK_LIKE_SQL, [pattern, pattern, pattern])
	}

	return rows.map((row) => ({
		...row,
		id: String(row.id),
		hierarchy: parseJSONStrict<(string | null)[]>(row.hierarchy),
	}))
}
