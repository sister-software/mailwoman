// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { bareBIOTag } from "@mailwoman/codex/component"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { softmax } from "@mailwoman/neural/decode/viterbi"
import type { CaseShape, TokenizedPiece, UnitBoundary } from "@mailwoman/neural/input/byte-units"

import type { GeocodeApplied, GeocodeTrace } from "#geocode/session"

// #region Shared

/**
 * What a row shows where the datum doesn't exist, kept as a single constant
 * so every kind of absence reads the same.
 */
export const ABSENT = "—"

const FIELD_GAP = "  "

function fields(parts: Array<string | null>): string {
	return parts.filter((part) => part != null && part.length).join(FIELD_GAP)
}

// #endregion

// #region Rows

/**
 * Three entries fit beside each other because the head's axis is nine countries wide.
 * The head's axis has the rest of the row on a narrow pane.
 */
const LOCALE_HEAD_ENTRIES = 3

/**
 * `systemSource` appears in parentheses to separate three reasons for the same
 * system code: `auto` means the locale head chose it.
 *
 * `pinned` means the bundle or caller supplied it.
 * `off` means conventions never ran.
 */
export function systemRow(trace: GeocodeTrace | null): string {
	if (!trace) return ABSENT

	const system = trace.parse.detectedSystem ?? "none"
	const formats = trace.queryShape.knownFormats.map((known) => known.format)

	return fields([
		`${system} (${trace.parse.systemSource})`,
		`mode ${trace.inputMode}`,
		`format ${formats.length ? formats.join(",") : ABSENT}`,
	])
}

/**
 * The locale and the country scope the answer was computed under, each with its source in parentheses.
 *
 * `scope none` means the resolver searched every country.
 * A `withheld` field gives the locale's country that didn't filter, and why.
 */
export function appliedRow(applied: GeocodeApplied | null): string {
	if (!applied) return ABSENT

	const { locale, countryScope } = applied

	if (!countryScope) return fields([`locale ${locale.locale} (${locale.source})`, `scope ${ABSENT} not resolved`])

	const { resolver, withheld } = countryScope

	return fields([
		`locale ${locale.locale} (${locale.source})`,
		resolver ? `scope ${resolver.country} ${resolver.strength} (${resolver.source})` : "scope none",
		withheld ? `withheld ${withheld.country} (${withheld.reason})` : null,
	])
}

/**
 * The locale head's top classes as probabilities, ordered by the `localeCountries`
 * axis that accompanies the logits rather than by a hardcoded order.
 */
export function localeHeadRow(trace: GeocodeTrace | null): string {
	if (!trace) return ABSENT

	const { localeLogits, localeCountries } = trace.parse

	if (!localeLogits?.length || !localeCountries?.length) return `${ABSENT} no locale head in this bundle`

	const probabilities = softmax(localeLogits)

	return localeCountries
		.map((country, index) => ({ country, probability: probabilities[index] ?? 0 }))
		.toSorted((a, b) => b.probability - a.probability)
		.slice(0, LOCALE_HEAD_ENTRIES)
		.map((entry) => `${entry.country} ${entry.probability.toFixed(2)}`)
		.join(FIELD_GAP)
}

/**
 * Options controlling how {@link tokensRow} displays unit boundaries and case shape.
 */
interface TokensRowOptions {
	/**
	 * Show explicit boundary markers (`␣`, `↵`, `‿`) when true, or plain spaces when false.
	 * Defaults to true.
	 */
	showBoundaryMarkers?: boolean
	/**
	 * Append a compact case-shape badge (`[l]`, `[U]`, `[T]`, `[M]`, `[·]`) to each unit when true.
	 * Defaults to false.
	 */
	showCaseShape?: boolean
}

const BOUNDARY_GLYPH: Readonly<Record<UnitBoundary, string>> = {
	edge: "",
	attached: "‿",
	space: "␣",
	newline: "↵",
}

const PLAIN_BOUNDARY: Readonly<Record<UnitBoundary, string>> = {
	edge: "",
	attached: "",
	space: " ",
	newline: " ",
}

const CASE_SHAPE_BADGE: Readonly<Record<CaseShape, string>> = {
	caseless: "[·]",
	lower: "[l]",
	upper: "[U]",
	title: "[T]",
	mixed: "[M]",
}

function stripLegacySpaceMarker(text: string): string {
	return text.replaceAll("▁", "")
}

function inferLegacyLeftBoundary(pieces: readonly TokenizedPiece[], index: number, rawText: string): UnitBoundary {
	if (index === 0) return "edge"

	const current = pieces[index]!
	const previous = pieces[index - 1]!

	if (previous.end < current.start) {
		const gap = rawText.slice(previous.end, current.start)

		return /[\r\n\u0085\u2028\u2029]/u.test(gap) ? "newline" : "space"
	}

	if (current.piece.startsWith("▁")) return "space"

	return "attached"
}

function formatTokenStream(pieces: readonly TokenizedPiece[], rawText: string, opts?: TokensRowOptions): string {
	const showBoundaryMarkers = opts?.showBoundaryMarkers ?? true
	const showCaseShape = opts?.showCaseShape ?? false
	const separatorFor = showBoundaryMarkers ? BOUNDARY_GLYPH : PLAIN_BOUNDARY
	const parts: string[] = []
	let previousWasEmptyLegacy = false

	for (let i = 0; i < pieces.length; i++) {
		const item = pieces[i]!
		const text = stripLegacySpaceMarker(item.piece)

		if (!text.length && item.piece.includes("▁")) {
			if (!previousWasEmptyLegacy) {
				parts.push(showBoundaryMarkers ? BOUNDARY_GLYPH.space : PLAIN_BOUNDARY.space)
			}

			previousWasEmptyLegacy = true

			continue
		}

		const leftBoundary = item.leftBoundary ?? inferLegacyLeftBoundary(pieces, i, rawText)

		if (i > 0 && !previousWasEmptyLegacy) {
			const sep = separatorFor[leftBoundary]

			if (sep.length) {
				parts.push(sep)
			}
		}

		previousWasEmptyLegacy = false

		const caseBadge = showCaseShape && item.caseShape != null ? CASE_SHAPE_BADGE[item.caseShape] : ""

		parts.push(`${text}${caseBadge}`)
	}

	return parts.join("")
}

/**
 * The unit stream as fed, leading with the unit count so it survives the caller's truncation.
 *
 * When `showBoundaryMarkers` is true (default), transitions render as `␣`, `↵`, and `‿`.
 * When false, spaces and newlines render as plain spaces and attached units join directly.
 */
export function tokensRow(trace: GeocodeTrace | null, opts?: TokensRowOptions): string {
	if (!trace) return ABSENT

	const { pieces, text } = trace.parse

	if (!pieces.length) return ABSENT

	return `${pieces.length}${FIELD_GAP}${formatTokenStream(pieces, text, opts)}`
}

/**
 * Per channel, the count of pieces that contributed a nonzero clue and which ones:
 * `not fed` is an unwired source while `0/12` is a wired channel that matched no entry.
 */
export function channelsRow(trace: GeocodeTrace | null): string {
	if (!trace) return ABSENT

	const { pieces, anchor, gazetteer, country, streetType, localitySurface, inputMode, channelPins } = trace.parse
	const pins = channelPins ?? {}

	const channels = (
		[
			["anchor", anchor],
			["gazetteer", gazetteer],
			["country", country],
			["street_type", streetType ?? null],
			["locality_surface", localitySurface ?? null],
		] as const
	).map(([name, channel]) => {
		if (!channel) return `${name} not fed`

		const fired = channel.confidence
			.map((confidence, index) => ({ confidence, piece: pieces[index]?.piece ?? `#${index}` }))
			.filter((entry) => entry.confidence > 0)

		const detail = fired.length ? ` [${fired.map((entry) => stripLegacySpaceMarker(entry.piece)).join(" ")}]` : ""
		// A pinned channel reads 0/n by construction, and the suffix states the pin as the cause.
		const pin = pins[name] === "off" ? " (pinned off)" : ""

		return `${name} ${fired.length}/${pieces.length}${detail}${pin}`
	})

	return fields([...channels, `mode ${inputMode ?? "fragmented"}`])
}

/**
 * What the decode did: algorithm, mean per-token confidence, component sequence,
 * priors that contributed a nonzero bias and repair passes that changed a label.
 */
export function decodeRow(trace: GeocodeTrace | null): string {
	if (!trace) return ABSENT

	const { tokens, decode, priors, repairs } = trace.parse
	const applied = priors.filter((prior) => prior.applied).map((prior) => prior.kind)
	const rewrites = rewriteRows(trace.stages)

	const meanConfidence = tokens.length ? tokens.reduce((sum, token) => sum + token.confidence, 0) / tokens.length : null

	const sequence: string[] = []

	for (const token of tokens) {
		const label = bareBIOTag(token.label)

		if (label !== "O" && sequence.at(-1) !== label) {
			sequence.push(label)
		}
	}

	return fields([
		decode,
		meanConfidence == null ? null : `conf ${meanConfidence.toFixed(2)}`,
		sequence.length ? sequence.join(" ") : null,
		// The field appears only when a pass after the decode changed the tree,
		// so every other input keeps its row.
		// It precedes the priors so a frame of 120 columns shows it whole.
		rewrites.length ? `rewrites ${rewrites.map((rewrite) => rewrite.pass).join(",")}` : null,
		`priors ${applied.length ? applied.join(",") : ABSENT}`,
		`repairs ${repairs.length ? repairs.map((repair) => repair.pass).join(",") : ABSENT}`,
	])
}

/**
 * One row per resolve pass: the address-point source the first resolve read
 * and the country it was picked for, then the second resolve's country, source
 * and the inputs that country changed, when one ran.
 */
export function rooftopRows(stages: GeocodeTrace["stages"]): string[] {
	return stages
		.filter((record) => record.kind === "rooftop-selection")
		.map(({ first, second }) =>
			fields([
				`${first.source ?? ABSENT} for ${first.country ?? ABSENT}`,
				second
					? `second resolve for ${second.country}: ${second.source ?? ABSENT}, changed ${second.changed.join(",")}`
					: null,
			])
		)
}

/**
 * One entry per pass that rewrote the tree after the decode: the pass,
 * the nodes it removed and the nodes it added.
 *
 * A node reads as it does in the tree outline, `tag [start, end): "value"`, with its metadata after it.
 * An empty list means every pass left the decoded tree as it was.
 */
export function rewriteRows(stages: GeocodeTrace["stages"]): Array<{ pass: string; change: string }> {
	const side = (lines: readonly string[]): string =>
		lines.length ? lines.map((line) => line.trim()).join(" / ") : ABSENT

	return stages
		.filter((record) => record.kind === "tree-rewrite")
		.map((record) => ({ pass: record.stage, change: `${side(record.removed)} → ${side(record.added)}` }))
}

function signed(value: number): string {
	return `${value >= 0 ? "+" : ""}${value.toFixed(2)}`
}

function changeList(changes: ReadonlyArray<{ text: string; from: string; to: string }>): string {
	return changes.map((change) => `${stripLegacySpaceMarker(change.text)} ${change.from}→${change.to}`).join(" ")
}

/**
 * The nonzero objective terms of a margin, largest first.
 */
function termBreakdown(values: Readonly<Record<string, number>>): string {
	const terms = Object.entries(values)
		.filter(([, value]) => value !== 0)
		.toSorted((a, b) => Math.abs(b[1]) - Math.abs(a[1]))

	return terms.length ? terms.map(([term, value]) => `${term} ${signed(value)}`).join(", ") : "no term differs"
}

/**
 * One row per decoded span: the runner-up reading that labels the span differently
 * and the margin to it split by objective term, followed by one row per applied prior
 * with what it added to the decoded reading and the labels that change without it.
 */
export function explanationRows(trace: GeocodeTrace | null): string[] {
	if (!trace?.parse.explanation) return [`runner-up: ${ABSENT} no decode explanation in this trace`]

	const { explanation, pieces } = trace.parse

	const spanRows = explanation.spans.map((span) => {
		// A lone word-start piece covers no characters, so the row prints the pieces instead of an empty string.
		const surface = span.text.trim()
			? stringifyJSON(span.text)
			: `pieces ${stringifyJSON(
					pieces
						.slice(span.pieceStart, span.pieceEnd)
						.map((piece) => piece.piece)
						.join("")
				)}`

		const decoded = `${span.tag} ${surface}`

		if (!span.runnerUp || span.margin == null || !span.termMargins) return `runner-up ${decoded}: no alternative label`

		return `runner-up ${decoded}: [${changeList(span.runnerUp.changes)}] margin ${span.margin.toFixed(2)} = ${termBreakdown(span.termMargins)}`
	})

	const ledgerRows = explanation.ledger.map((entry) => {
		const changed = entry.changes.length ? `without it: ${changeList(entry.changes)}` : "without it: no label changes"

		return `ledger ${entry.prior}: ${signed(entry.decodedPathContribution)} on the decoded reading, ${entry.cells.length} cells; ${changed}`
	})

	return [...spanRows, ...ledgerRows]
}

// #endregion
