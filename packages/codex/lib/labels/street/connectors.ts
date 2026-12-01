// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Post-type grammatical connectors for leading-type street names across Romance languages.
 *
 * A connector is stripped only immediately after a recognized leading thoroughfare type
 * and only when at least one proper-name token remains after it.
 */

/**
 * Multi-word post-type connectors matched after a leading thoroughfare type, assuming
 * apostrophes have already been normalized to spaces (`de l'Église` → `["de", "l", "eglise"]`).
 *
 * @public
 */
export const POST_TYPE_MULTI_WORD_CONNECTORS: readonly (readonly [string, string])[] = [
	["de", "la"],
	["de", "los"],
	["de", "las"],
	["de", "les"],
	["de", "el"],
	["de", "l"],
] as const

/**
 * Single-word post-type connectors across Spanish, Catalan, Galician, French, Italian,
 * and Portuguese, including apostrophe-spaced elisions (`d'`, `l'`, `dell'`).
 *
 * @public
 */
export const POST_TYPE_SINGLE_CONNECTORS: readonly string[] = [
	"de",
	"del",
	"dels",
	"da",
	"do",
	"dos",
	"das",
	"di",
	"della",
	"dello",
	"dei",
	"degli",
	"delle",
	"dell",
	"du",
	"des",
	"d",
	"l",
] as const

const SINGLE_CONNECTOR_SET: ReadonlySet<string> = new Set(POST_TYPE_SINGLE_CONNECTORS)

const MULTI_WORD_CONNECTOR_SET: ReadonlySet<string> = new Set(
	POST_TYPE_MULTI_WORD_CONNECTORS.map(([first, second]) => `${first} ${second}`)
)

/**
 * Returns the number of leading connector tokens (`0`, `1`, or `2`) to strip from `tokens`, where
 * `tokens` is the already-folded token list immediately following a recognized leading thoroughfare type.
 *
 * Returns `0` if stripping the matched connector would leave no proper-name tokens.
 *
 * @public
 */
export function leadingStreetConnectorLength(tokens: readonly string[]): number {
	if (tokens.length < 2) return 0

	const pairKey = `${tokens[0]} ${tokens[1]}`

	if (MULTI_WORD_CONNECTOR_SET.has(pairKey)) {
		return tokens.length > 2 ? 2 : 0
	}

	if (SINGLE_CONNECTOR_SET.has(tokens[0]!)) {
		return 1
	}

	return 0
}

/**
 * Strips one leading post-type grammatical connector (multi-word or single-word) from `tokens`,
 * returning a new array only when a connector was removed and at least one token remains.
 *
 * Callers must invoke this only on tokens that follow a recognized leading thoroughfare type,
 * so standalone proper names such as `De Gaulle` keep their leading particle.
 */
export function stripLeadingStreetConnector(tokens: readonly string[]): string[] {
	const skip = leadingStreetConnectorLength(tokens)

	return skip > 0 ? tokens.slice(skip) : [...tokens]
}
