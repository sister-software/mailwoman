// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Typo correction against the index vocabulary.
 *
 * The trigram table over `terms` proposes candidates sharing character windows with a token.
 * Edit distance selects the closest candidate, breaking ties by highest document
 * frequency so common domain stems beat rare stems.
 */

import type { SearchDatabase } from "./database.ts"
import { quoteTerm } from "./lexical.ts"

const MIN_TOKEN = 3
const CANDIDATES = 64
const SHORT_TOKEN = 6
const MAX_EDITS = 2
const MAX_EDITS_SHORT = 1
const TRIGRAM = 3

const CANDIDATE_SQL = `SELECT t.term, t.documents FROM terms_trigram JOIN terms t ON t.rowid = terms_trigram.rowid
 WHERE terms_trigram MATCH ? ORDER BY bm25(terms_trigram), t.documents DESC LIMIT ${CANDIDATES}`

const TOKEN_EXISTS_SQL = `SELECT 1 AS hit FROM records_fts WHERE records_fts MATCH ? LIMIT 1`

/**
 * Edit distance counting insertions, deletions, substitutions, and adjacent transpositions as one edit each.
 */
export function typoEditDistance(a: string, b: string): number {
	const rows = a.length + 1
	const cols = b.length + 1

	const d: number[][] = Array.from({ length: rows }, (_row, i) =>
		Array.from({ length: cols }, (_column, j) => (i === 0 ? j : j === 0 ? i : 0))
	)

	for (let i = 1; i < rows; i++) {
		for (let j = 1; j < cols; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1

			d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost)

			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1)
			}
		}
	}

	return d[rows - 1]![cols - 1]!
}

function trigramExpression(token: string): string | null {
	const windows = new Set<string>()
	const characters = [...token.toLowerCase()]

	for (let start = 0; start + TRIGRAM <= characters.length; start++) {
		windows.add(characters.slice(start, start + TRIGRAM).join(""))
	}

	return windows.size ? [...windows].map(quoteTerm).join(" OR ") : null
}

async function tokenMatchesIndex(db: SearchDatabase, token: string): Promise<boolean> {
	const rows = await db.query<{ hit: number }>(TOKEN_EXISTS_SQL, [quoteTerm(token)])

	return rows.length > 0
}

async function correctToken(db: SearchDatabase, token: string): Promise<string | null> {
	const length = [...token].length

	if (length < MIN_TOKEN) return null

	// Leave tokens that already match indexed text untouched so valid unstemmed words
	// like "geocode" are not rewritten alongside a misspelled neighbor.
	if (await tokenMatchesIndex(db, token)) return null

	const expression = trigramExpression(token)

	if (!expression) return null

	const candidates = await db.query<{ term: string; documents: number }>(CANDIDATE_SQL, [expression])
	const lower = token.toLowerCase()
	const allowed = length < SHORT_TOKEN ? MAX_EDITS_SHORT : MAX_EDITS
	let best: { term: string; distance: number; documents: number } | null = null

	for (const { term, documents } of candidates) {
		const distance = typoEditDistance(lower, term)

		if (distance === 0) return null

		if (
			distance <= allowed &&
			(!best || distance < best.distance || (distance === best.distance && documents > best.documents))
		) {
			best = { term, distance, documents }
		}
	}

	return best?.term ?? null
}

/**
 * Returns tokens with each misspelled token replaced by its nearest vocabulary term,
 * or `null` when no token changed.
 */
export async function correctTokens(db: SearchDatabase, tokens: readonly string[]): Promise<string[] | null> {
	const corrected = await Promise.all(tokens.map(async (token) => (await correctToken(db, token)) ?? token))

	return corrected.some((token, index) => token !== tokens[index]) ? corrected : null
}
