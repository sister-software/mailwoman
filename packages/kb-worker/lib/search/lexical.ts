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

import { SUPPORTED_KB_LOCALES } from "#r2/cache"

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
 * Minimum character length on the last token before merging prefix-wildcard expansions
 * when exact matching already returned rows (prevents `"sla"` from expanding into `"slash"`).
 */
const MIN_PREFIX_EXPAND_LENGTH = 4

/**
 * `bm25` column weights: a heading match counts ten times a body match.
 */
const HEADINGS_WEIGHT = 10
const CONTENT_WEIGHT = 1

const TABLE_ROW_SCORE_FACTOR = 0.5
const PAGE_ROOT_SCORE_FACTOR = 1.35
const DEEP_SECTION_SCORE_FACTOR = 0.88
const PRIMARY_ROOT_SCORE_FACTOR = 1.15
const HOMEPAGE_SCORE_FACTOR = 0.75
const CLI_SUBCOMMAND_SCORE_FACTOR = 0.7
const COMPARE_ROOT_SCORE_FACTOR = 0.85
const TRAINING_WIDGET_SCORE_FACTOR = 0.65
const RESEARCH_SCORE_FACTOR = 0.55
const LEGAL_ROOT_SCORE_FACTOR = 0.75
const COMPARE_SUBSECTION_SCORE_FACTOR = 0.3
const LEGAL_SUBSECTION_SCORE_FACTOR = 0.3
const QUESTION_EXPLANATION_BOOST = 1.35

interface RecordRow {
	id: number
	url: string
	anchor: string
	hierarchy: string
	content: string
	level: number
	position: number
}

function sqlPath(path: string): string {
	return `r.url = '${path}' OR r.url LIKE '/%${path}'`
}

function sqlPrefix(prefix: string): string {
	return `r.url = '${prefix}' OR r.url LIKE '${prefix}/%' OR r.url LIKE '/%${prefix}' OR r.url LIKE '/%${prefix}/%'`
}

const COMPARE_SQL = sqlPrefix("/compare")
const RESEARCH_SQL = sqlPrefix("/research")
const CLI_REF_SQL = sqlPath("/reference/cli")
const TRAINING_SQL = sqlPrefix("/training")

const LEGAL_SQL = [
	sqlPath("/terms-of-service"),
	sqlPath("/privacy"),
	sqlPath("/copyright-takedown"),
	sqlPath("/data-takedown"),
	sqlPath("/community-guidelines"),
	sqlPrefix("/license/terms"),
].join(" OR ")

const PRIMARY_ROOT_SQL = [
	sqlPath("/start"),
	sqlPath("/pricing"),
	sqlPath("/license"),
	sqlPrefix("/product"),
	sqlPrefix("/deployments"),
	sqlPrefix("/guides"),
	sqlPrefix("/tutorials"),
	sqlPrefix("/explanation"),
	sqlPrefix("/features"),
	sqlPath("/reference/http"),
	sqlPath("/reference/library"),
	sqlPath("/reference/browser-runtime"),
	sqlPath("/reference/packages-and-runtime"),
	sqlPath("/reference/data-and-locales"),
	sqlPath("/reference/schema"),
].join(" OR ")

const EXPLANATION_OR_GUIDE_SQL = [sqlPrefix("/explanation"), sqlPrefix("/guides"), sqlPrefix("/tutorials")].join(" OR ")

const HOMEPAGE_URLS = ["/", ...SUPPORTED_KB_LOCALES.flatMap((locale) => [`/${locale}`, `/${locale}/`])]
	.map((entry) => `'${entry}'`)
	.join(", ")

const HOMEPAGE_SQL = `r.url IN (${HOMEPAGE_URLS})`

const ROUTE_FACTOR_SQL = `(CASE
   WHEN (${COMPARE_SQL}) AND r.position > 0 THEN ${COMPARE_SUBSECTION_SCORE_FACTOR}
   WHEN (${LEGAL_SQL}) AND r.position > 0 THEN ${LEGAL_SUBSECTION_SCORE_FACTOR}
   WHEN (${LEGAL_SQL}) AND r.position = 0 THEN ${LEGAL_ROOT_SCORE_FACTOR}
   WHEN ${RESEARCH_SQL} THEN ${RESEARCH_SCORE_FACTOR}
   WHEN ${TRAINING_SQL} THEN ${TRAINING_WIDGET_SCORE_FACTOR}
   WHEN (${COMPARE_SQL}) AND r.position = 0 THEN ${COMPARE_ROOT_SCORE_FACTOR}
   WHEN (${CLI_REF_SQL}) AND r.position > 0 THEN ${CLI_SUBCOMMAND_SCORE_FACTOR}
   WHEN ${HOMEPAGE_SQL} THEN ${HOMEPAGE_SCORE_FACTOR}
   WHEN (${PRIMARY_ROOT_SQL}) AND r.position = 0 THEN ${PRIMARY_ROOT_SCORE_FACTOR}
   ELSE 1
 END)`

const DEPTH_FACTOR_SQL = `(CASE
   WHEN r.position = 0 THEN ${PAGE_ROOT_SCORE_FACTOR}
   WHEN r.level = ${TABLE_ROW_LEVEL} THEN ${TABLE_ROW_SCORE_FACTOR}
   WHEN r.level >= 3 AND r.level != 4 THEN ${DEEP_SECTION_SCORE_FACTOR}
   ELSE 1
 END)`

function buildLexicalSQL(preferExplanations: boolean): string {
	const explanationBoost = preferExplanations
		? ` * (CASE WHEN ${EXPLANATION_OR_GUIDE_SQL} THEN ${QUESTION_EXPLANATION_BOOST} ELSE 1 END)`
		: ""

	return `SELECT r.rowid AS id, r.url, r.anchor, r.hierarchy, r.content, r.level, r.position
 FROM records_fts JOIN records r ON r.rowid = records_fts.rowid
 WHERE records_fts MATCH ?
 ORDER BY bm25(records_fts, ${HEADINGS_WEIGHT}, ${CONTENT_WEIGHT})
   * ${DEPTH_FACTOR_SQL}
   * ${ROUTE_FACTOR_SQL}${explanationBoost},
   r.position, r.level
 LIMIT ${LEXICAL_ROWS}`
}

const DEFAULT_SQL = buildLexicalSQL(false)
const EXPLANATION_SQL = buildLexicalSQL(true)

const FALLBACK_LIKE_SQL = `SELECT r.rowid AS id, r.url, r.anchor, r.hierarchy, r.content, r.level, r.position
 FROM records r
 WHERE r.headings LIKE ? OR r.content LIKE ?
 ORDER BY
   (CASE WHEN r.headings LIKE ? THEN 0 ELSE 1 END),
   (CASE
     WHEN (${COMPARE_SQL}) OR (${LEGAL_SQL}) THEN 2
     WHEN (${RESEARCH_SQL}) OR (${TRAINING_SQL}) OR ((${CLI_REF_SQL}) AND r.position > 0) THEN 1
     ELSE 0
   END),
   (CASE WHEN r.position = 0 THEN 0 ELSE 1 END),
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
	/**
	 * Boosts `/explanation/*`, `/guides/*`, and `/tutorials/*` pages for question queries.
	 */
	preferExplanations?: boolean
}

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
	const sql = options.preferExplanations ? EXPLANATION_SQL : DEFAULT_SQL

	if (options.prefixAll) {
		const prefixAllExpression = prefixAllMatchExpression(tokens)

		if (!prefixAllExpression) return []

		const rows = await db.query<RecordRow>(sql, [prefixAllExpression])

		return mapRows(rows)
	}

	const exactExpression = exactMatchExpression(tokens)
	const prefixExpression = matchExpression(tokens)

	if (!exactExpression || !prefixExpression) return []

	let rows = await db.query<RecordRow>(sql, [exactExpression])

	const lastTokenLength = [...(tokens.at(-1) ?? "")].length
	const allowPrefixMerge = rows.length === 0 || lastTokenLength >= MIN_PREFIX_EXPAND_LENGTH

	if (allowPrefixMerge && distinctPageCount(rows) < EXACT_SUFFICIENT_PAGES) {
		const prefixRows = await db.query<RecordRow>(sql, [prefixExpression])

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
