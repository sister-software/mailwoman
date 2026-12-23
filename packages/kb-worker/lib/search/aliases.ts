// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Query-time stopword stripping and domain alias expansions used when exact
 * lexical matching returns sparse results.
 */

/**
 * Common English question and filler words dropped on sparse multi-word queries.
 */
const QUESTION_STOPWORDS: ReadonlySet<string> = new Set([
	"a",
	"an",
	"and",
	"are",
	"can",
	"do",
	"does",
	"for",
	"how",
	"i",
	"in",
	"is",
	"my",
	"of",
	"on",
	"the",
	"to",
	"what",
	"where",
	"why",
	"with",
	"work",
	"works",
])

/**
 * Single-token domain aliases mapping common buyer and developer terms to indexed phrasing.
 */
const TOKEN_ALIASES: Readonly<Record<string, readonly string[]>> = {
	sdk: ["library"],
	soc2: ["soc", "2"],
	standardize: ["normalize"],
	standardization: ["normalize"],
	byod: ["bring", "your", "own"],
	gdpr: ["sovereignty"],
	quickstart: ["start", "install"],
	k8s: ["kubernetes"],
	finetune: ["custom", "models"],
	ts: ["typescript"],
	sla: ["enterprise", "support"],
}

/**
 * Tokens whose Porter stem collides with an unrelated common word (`standardize -> standard`),
 * so alias matches should lead exact lexical matches.
 */
const PRIORITY_ALIAS_TOKENS: ReadonlySet<string> = new Set(["standardize", "standardization"])

/**
 * Multi-token phrase aliases applied when the exact phrase appears in the query.
 */
const PHRASE_ALIASES: readonly { readonly from: readonly string[]; readonly to: readonly string[] }[] = [
	{ from: ["fine", "tune"], to: ["custom", "models"] },
	{ from: ["usps", "cass"], to: ["address", "validation"] },
	{ from: ["rate", "limits"], to: ["rate", "limit"] },
]

/**
 * Initial interrogative tokens that mark a natural-language question query.
 */
const QUESTION_LEADERS: ReadonlySet<string> = new Set([
	"how",
	"what",
	"why",
	"where",
	"when",
	"can",
	"does",
	"do",
	"is",
	"are",
])

/**
 * Minimum token count before treating a leading interrogative as a natural-language question.
 */
const MIN_QUESTION_TOKENS = 3

/**
 * Reports whether `tokens` begins like a natural-language question.
 */
export function isQuestionQuery(tokens: readonly string[]): boolean {
	return tokens.length >= MIN_QUESTION_TOKENS && QUESTION_LEADERS.has(tokens[0]!.toLowerCase())
}

/**
 * Reports whether `tokens` includes a domain alias whose Porter stem collides with an unrelated word.
 */
export function hasPriorityAlias(tokens: readonly string[]): boolean {
	return tokens.some((token) => PRIORITY_ALIAS_TOKENS.has(token.toLowerCase()))
}

/**
 * Removes English question stopwords when at least one content token remains.
 *
 * Returns `null` when every token stays or when stripping leaves zero tokens.
 */
export function stripQuestionStopwords(tokens: readonly string[]): string[] | null {
	if (tokens.length < 2) return null

	const filtered = tokens.filter((token) => !QUESTION_STOPWORDS.has(token.toLowerCase()))

	if (!filtered.length || filtered.length === tokens.length) return null

	return filtered
}

/**
 * Expands known buyer and developer vocabulary aliases into indexed query tokens.
 *
 * Returns `null` when no phrase or token alias applies.
 */
export function expandQueryAliases(tokens: readonly string[]): string[] | null {
	const lowered = tokens.map((token) => token.toLowerCase())

	for (const phrase of PHRASE_ALIASES) {
		if (lowered.length !== phrase.from.length) continue

		if (phrase.from.every((word, index) => lowered[index] === word)) {
			return [...phrase.to]
		}
	}

	let changed = false
	const expanded: string[] = []

	for (const [index, token] of tokens.entries()) {
		const replacement = TOKEN_ALIASES[lowered[index]!]

		if (replacement) {
			expanded.push(...replacement)
			changed = true
		} else {
			expanded.push(token)
		}
	}

	return changed ? expanded : null
}
