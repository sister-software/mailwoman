// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Knowledge-base query orchestration: exact and prefix lexical lookup, alias and stopword fallback on
 * sparse queries, trigram typo correction, page-level section collapse, and snippet highlighting.
 */

import { queryTokens } from "@mailwoman/react/search/tokens"
import type { SearchRecord, SearchResponse } from "@mailwoman/react/search/types"

import { expandQueryAliases, hasPriorityAlias, isQuestionQuery, stripQuestionStopwords } from "#search/aliases"
import { correctTokens } from "#search/correct"
import type { SearchDatabase } from "#search/database"
import { lexicalRows } from "#search/lexical"
import { snippet } from "#search/snippet"

/**
 * Default hit count returned when the caller specifies no limit.
 */
export const DEFAULT_LIMIT = 8

/**
 * Maximum hits a caller may request.
 */
export const MAX_LIMIT = 20

/**
 * Maximum sections of one page returned in a single response.
 */
export const HITS_PER_PAGE = 3

/**
 * Minimum distinct pages before trying alias expansion or stopword relaxation.
 */
const SPARSE_RESULT_THRESHOLD = 3

/**
 * Shows each matching page once before secondary sections, capped at {@link HITS_PER_PAGE} hits per page.
 */
export function collapseBySection(ranked: readonly SearchRecord[], limit: number): SearchRecord[] {
	const sections = new Set<string>()
	const perPage = new Map<string, number>()
	const firstByPage: SearchRecord[] = []
	const furtherSections: SearchRecord[] = []

	for (const record of ranked) {
		const section = `${record.url}#${record.anchor}`
		const onPage = perPage.get(record.url) ?? 0

		if (sections.has(section) || onPage >= HITS_PER_PAGE) continue

		sections.add(section)
		perPage.set(record.url, onPage + 1)

		if (onPage === 0) {
			firstByPage.push(record)
		} else {
			furtherSections.push(record)
		}
	}

	return [...firstByPage, ...furtherSections].slice(0, limit)
}

/**
 * Picks the most frequent surface word in `rows` that starts with the stemmed `stem`.
 */
export function surfaceWord(stem: string, rows: readonly SearchRecord[]): string {
	const lower = stem.toLowerCase()
	const counts = new Map<string, number>()

	for (const row of rows) {
		const text = `${row.hierarchy.filter((entry) => entry !== null).join(" ")} ${row.content}`

		for (const word of text.match(/[\p{L}\p{N}'-]+/gu) ?? []) {
			const folded = word.toLowerCase()

			if (folded.startsWith(lower)) {
				counts.set(folded, (counts.get(folded) ?? 0) + 1)
			}
		}
	}

	let best = stem
	let bestCount = 0

	for (const [word, count] of counts) {
		if (count > bestCount || (count === bestCount && word.length < best.length)) {
			best = word
			bestCount = count
		}
	}

	return best
}

function appendUniqueRecords(primary: readonly SearchRecord[], extra: readonly SearchRecord[]): SearchRecord[] {
	const seen = new Set(primary.map((row) => row.id))
	const merged = [...primary]

	for (const row of extra) {
		if (seen.has(row.id)) continue

		seen.add(row.id)
		merged.push(row)
	}

	return merged
}

function distinctPages(rows: readonly SearchRecord[]): number {
	return new Set(rows.map((row) => row.url)).size
}

/**
 * Executes a knowledge-base search query against `db`.
 */
export async function searchKnowledgeBase(
	db: SearchDatabase,
	text: string,
	limit = DEFAULT_LIMIT
): Promise<SearchResponse> {
	const bounded = Math.min(Math.max(1, Math.trunc(limit)), MAX_LIMIT)
	const typed = queryTokens(text)
	let tokens = typed

	if (!tokens.length) return { query: text, corrected: null, hits: [] }

	const question = isQuestionQuery(typed)
	let rows = await lexicalRows(db, tokens, { preferExplanations: question })
	let replacement: string[] | null = null

	const aliased = expandQueryAliases(typed)

	if (aliased) {
		const aliasRows = await lexicalRows(db, aliased, { preferExplanations: question })

		if (aliasRows.length) {
			const aliasLeads = hasPriorityAlias(typed) || distinctPages(rows) < SPARSE_RESULT_THRESHOLD

			rows = aliasLeads ? appendUniqueRecords(aliasRows, rows) : appendUniqueRecords(rows, aliasRows)
			tokens = [...tokens, ...aliased]
		}
	}

	if (question || distinctPages(rows) < SPARSE_RESULT_THRESHOLD) {
		const stripped = stripQuestionStopwords(typed)

		if (stripped) {
			const strippedRows = await lexicalRows(db, stripped, { preferExplanations: question })

			if (strippedRows.length) {
				// Keep full-query hits first when the exact phrasing already matched well,
				// and place stripped content hits first when filler words dominated a question.
				rows =
					distinctPages(rows) <= SPARSE_RESULT_THRESHOLD
						? appendUniqueRecords(strippedRows, rows)
						: appendUniqueRecords(rows, strippedRows)
			}
		}
	}

	if (!rows.length) {
		replacement = await correctTokens(db, typed)

		if (replacement) {
			tokens = replacement
			rows = await lexicalRows(db, tokens, { preferExplanations: question })

			if (!rows.length) {
				rows = await lexicalRows(db, tokens, { prefixAll: true, preferExplanations: question })
			}
		}
	}

	const hits = collapseBySection(rows, bounded).map((record) => ({
		url: record.url,
		anchor: record.anchor,
		hierarchy: record.hierarchy,
		...snippet(record.content, tokens),
	}))

	const corrected =
		replacement && rows.length
			? replacement.map((token, index) => (token === typed[index] ? token : surfaceWord(token, rows))).join(" ")
			: null

	return { query: text, corrected, hits }
}
