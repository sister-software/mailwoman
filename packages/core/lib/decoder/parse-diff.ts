// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Diff two parses of the same input, over spans rather than over the component map.
 *
 *   A map keyed by tag cannot represent a span that slid one token left.
 *   It looks identical to a span that was replaced.
 *
 *   Two arms that both emit `locality` do not show whether the locality moved.
 *   The diff matches spans by overlap first and tag second.
 *   This distinguishes four events:
 *
 *   - `retagged` — same text, different tag.
 *   - `moved` — same tag, different span.
 *   - `removed` / `added` — a span with no counterpart at all.
 *   - `confidence` — same tag, same span, only the model's confidence changed.
 *
 *   The diff stores confidence changes per span instead of as a headline.
 *   A row can keep its answer while losing confidence on the deciding span.
 *
 *   That row may be about to flip.
 *   An aggregate cannot show the change.
 */

import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

import { flattenTreeNodes } from "#decoder/tree/shape"
/**
 * What happened to one span between the two arms.
 *
 * `unchanged` is emitted rather than dropped so a renderer can show context lines.
 * A caller wanting only the changes filters on {@linkcode isChange}.
 */
export type SpanDeltaKind = "added" | "removed" | "retagged" | "moved" | "confidence" | "unchanged"

/**
 * A span-level change, carrying both sides where both exist.
 */
export interface SpanDelta {
	kind: SpanDeltaKind
	/**
	 * The tag on each side: equal unless `kind` is `retagged`, and one side is `null` for `added`/`removed`.
	 */
	tagBefore: string | null
	tagAfter: string | null
	valueBefore: string | null
	valueAfter: string | null
	spanBefore: [number, number] | null
	spanAfter: [number, number] | null
	confidenceBefore: number | null
	confidenceAfter: number | null
	/**
	 * `after - before`, `null` unless both sides are present.
	 * Negative means the arm under test is less sure.
	 */
	confidenceDelta: number | null
	/**
	 * Where the assertion came from — `rule`, `neural`, `resolver`.
	 *
	 * A span can keep its tag while its source moves from `resolver` to `neural`.
	 * That change removes its gazetteer backing.
	 * A tag-level diff cannot show it.
	 */
	sourceBefore: string | null
	sourceAfter: string | null
	sourceIDBefore: string | null
	sourceIDAfter: string | null
}

/**
 * Whether a delta represents an actual change, as opposed to a context line.
 */
export function isChange(delta: SpanDelta): boolean {
	return delta.kind !== "unchanged"
}

/**
 * One input's parse on both sides, plus the span-level account of how they differ.
 */
export interface ParseDiff {
	input: string
	spans: SpanDelta[]
	/**
	 * The locale/country call and how sure each arm was of it.
	 *
	 * A parse that changed no other component but moved its country confidence across
	 * the scope threshold will geocode somewhere else entirely.
	 */
	localeCountryBefore: { country: string; confidence: number } | null
	localeCountryAfter: { country: string; confidence: number } | null
	/**
	 * True when no span changed and the locale call is identical — the arms agree on this input.
	 */
	identical: boolean
}

interface Flat {
	tag: string
	value: string
	start: number
	end: number
	confidence: number
	source: string | null
	sourceID: string | null
}

function toFlat(tree: AddressTree | null | undefined): Flat[] {
	return flattenTreeNodes(tree).map((node) => ({
		tag: node.tag,
		value: node.value,
		start: node.start,
		end: node.end,
		confidence: node.confidence,
		source: node.source ?? null,
		sourceID: node.sourceID ?? null,
	}))
}

/**
 * How much of the shorter span the two share, in [0, 1].
 *
 * The overlap measure handles failures that move a boundary by one or two tokens.
 * An equality-keyed match reports those failures as a deletion plus an insertion.
 */
function overlap(a: Flat, b: Flat): number {
	const lo = Math.max(a.start, b.start)
	const hi = Math.min(a.end, b.end)

	if (hi <= lo) return 0

	return (hi - lo) / Math.min(a.end - a.start, b.end - b.start)
}

/**
 * The share of overlap below which two spans are treated as unrelated rather than moved:
 * half the shorter span, so a boundary that slid by a token still matches
 * while two spans that merely touch at their edges do not.
 */
const RELATED_OVERLAP = 0.5

/**
 * Diff two parses of the same input.
 *
 * The matcher processes the strongest overlap first and uses tag equality to break ties,
 * so a span that kept its tag is preferred over one that merely sits in the same place.
 */
export function diffParse(
	input: string,
	before: AddressTree | null | undefined,
	after: AddressTree | null | undefined,
	locale?: {
		before?: { country: string; confidence: number }
		after?: { country: string; confidence: number }
	}
): ParseDiff {
	const a = toFlat(before)
	const b = toFlat(after)
	const pairs: Array<{ i: number; j: number; score: number }> = []

	for (const [i, left] of a.entries()) {
		for (const [j, right] of b.entries()) {
			const share = overlap(left, right)

			if (share >= RELATED_OVERLAP) {
				pairs.push({ i, j, score: share + (left.tag === right.tag ? 1 : 0) })
			}
		}
	}

	pairs.sort((x, y) => y.score - x.score)

	const takenA = new Set<number>()
	const takenB = new Set<number>()
	const spans: SpanDelta[] = []

	for (const { i, j } of pairs) {
		if (takenA.has(i) || takenB.has(j)) continue

		takenA.add(i)
		takenB.add(j)

		const left = a[i]!
		const right = b[j]!
		const sameSpan = left.start === right.start && left.end === right.end

		const kind: SpanDeltaKind =
			left.tag !== right.tag
				? "retagged"
				: sameSpan
					? left.confidence === right.confidence
						? "unchanged"
						: "confidence"
					: "moved"

		spans.push({
			kind,
			tagBefore: left.tag,
			tagAfter: right.tag,
			valueBefore: left.value,
			valueAfter: right.value,
			spanBefore: [left.start, left.end],
			spanAfter: [right.start, right.end],
			confidenceBefore: left.confidence,
			confidenceAfter: right.confidence,
			confidenceDelta: right.confidence - left.confidence,
			sourceBefore: left.source,
			sourceAfter: right.source,
			sourceIDBefore: left.sourceID,
			sourceIDAfter: right.sourceID,
		})
	}

	for (const [i, left] of a.entries()) {
		if (takenA.has(i)) continue

		spans.push({
			kind: "removed",
			tagBefore: left.tag,
			tagAfter: null,
			valueBefore: left.value,
			valueAfter: null,
			spanBefore: [left.start, left.end],
			spanAfter: null,
			confidenceBefore: left.confidence,
			confidenceAfter: null,
			confidenceDelta: null,
			sourceBefore: left.source,
			sourceAfter: null,
			sourceIDBefore: left.sourceID,
			sourceIDAfter: null,
		})
	}

	for (const [j, right] of b.entries()) {
		if (takenB.has(j)) continue

		spans.push({
			kind: "added",
			tagBefore: null,
			tagAfter: right.tag,
			valueBefore: null,
			valueAfter: right.value,
			spanBefore: null,
			spanAfter: [right.start, right.end],
			confidenceBefore: null,
			confidenceAfter: right.confidence,
			confidenceDelta: null,
			sourceBefore: null,
			sourceAfter: right.source,
			sourceIDBefore: null,
			sourceIDAfter: right.sourceID,
		})
	}

	// Document order, so the rendering reads left-to-right across the address rather than in match order.
	spans.sort((x, y) => (x.spanBefore?.[0] ?? x.spanAfter?.[0] ?? 0) - (y.spanBefore?.[0] ?? y.spanAfter?.[0] ?? 0))

	const localeMoved =
		locale?.before?.country !== locale?.after?.country || locale?.before?.confidence !== locale?.after?.confidence

	return {
		input,
		spans,
		localeCountryBefore: locale?.before ?? null,
		localeCountryAfter: locale?.after ?? null,
		identical: !spans.some(isChange) && !localeMoved,
	}
}

/**
 * Confidence movement below which a same-tag same-span pair gets no line of its own:
 * two hundredths, because the decoder's aggregate is a mean over a span's tokens,
 * so a one-token re-scoring moves a long span by a hair.
 */
export const CONFIDENCE_NOISE_FLOOR = 0.02

/**
 * Render a diff the way a reader reads one — the address first, then the spans that moved under it,
 * because an aggregate that reports "18 regressed" without the strings hides which spans moved.
 */
export function renderParseDiff(diff: ParseDiff, options: { context?: boolean } = {}): string {
	const lines: string[] = [diff.input]

	if (diff.identical) {
		lines.push("  (identical)")

		return lines.join("\n")
	}

	const conf = (value: number | null): string => (value === null ? "—" : value.toFixed(2))

	for (const span of diff.spans) {
		if (span.kind === "unchanged" && !options.context) continue

		if (span.kind === "confidence") {
			const delta = span.confidenceDelta ?? 0

			if (Math.abs(delta) < CONFIDENCE_NOISE_FLOOR && !options.context) continue

			lines.push(
				`  ~ ${span.tagAfter}="${span.valueAfter}"  confidence ${conf(span.confidenceBefore)} → ${conf(span.confidenceAfter)} (${delta >= 0 ? "+" : ""}${delta.toFixed(2)})`
			)

			continue
		}

		if (span.kind === "unchanged") {
			lines.push(`    ${span.tagAfter}="${span.valueAfter}"  ${conf(span.confidenceAfter)}`)

			continue
		}

		if (span.kind === "removed") {
			lines.push(
				`  - ${span.tagBefore}="${span.valueBefore}"  ${conf(span.confidenceBefore)}${span.sourceBefore ? `  [${span.sourceBefore}]` : ""}`
			)

			continue
		}

		if (span.kind === "added") {
			lines.push(
				`  + ${span.tagAfter}="${span.valueAfter}"  ${conf(span.confidenceAfter)}${span.sourceAfter ? `  [${span.sourceAfter}]` : ""}`
			)

			continue
		}

		const what = span.kind === "retagged" ? `${span.tagBefore} → ${span.tagAfter}` : `${span.tagAfter} moved`
		const where = span.kind === "moved" ? `  [${span.spanBefore?.join()}] → [${span.spanAfter?.join()}]` : ""
		const delta = span.confidenceDelta ?? 0

		lines.push(`  ! ${what}  "${span.valueBefore}" → "${span.valueAfter}"${where}`)

		lines.push(
			`      confidence ${conf(span.confidenceBefore)} → ${conf(span.confidenceAfter)} (${delta >= 0 ? "+" : ""}${delta.toFixed(2)})`
		)

		if (span.sourceBefore !== span.sourceAfter) {
			lines.push(`      source ${span.sourceBefore ?? "—"} → ${span.sourceAfter ?? "—"}`)
		}
	}

	const lb = diff.localeCountryBefore
	const la = diff.localeCountryAfter

	if (lb || la) {
		const moved = lb?.country !== la?.country || lb?.confidence !== la?.confidence

		if (moved) {
			lines.push(
				`  ! locale country ${lb?.country ?? "—"} (${conf(lb?.confidence ?? null)}) → ${la?.country ?? "—"} (${conf(la?.confidence ?? null)})`
			)
		}
	}

	return lines.join("\n")
}
