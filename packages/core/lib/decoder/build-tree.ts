// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   BIO-stream → AddressTree.
 *
 *   Two passes:
 *
 *   1. Span emission — walk the token stream, group `B-X` followed by `I-X*` into one span. Lenient on
 *        hanging `I-X` (treat as new span). A `B-X` that's whitespace-adjacent to an already-open
 *        `X` span is also folded in (spurious-boundary repair for multi-word values the model
 *        fragments, e.g. "Saint Paul" → B-locality B-locality); a comma/separator between them
 *        keeps them distinct. Span `value` is taken from `raw` by [start, end), not concatenated
 *        from `piece` — this avoids SentencePiece's synthetic leading-space markers in the output.
 *   2. Parent attachment — for each span, find the nearest labeled span whose tag is the
 *      highest-priority entry in this span's list in the containment map `containmentFor`
 *      returns for the address system (`WESTERN_PARENT_OF` or `SETTLEMENT_PARENT_OF`).
 *      Distance is the tiebreaker only.
 *      Spans with no found parent become roots.
 *
 *   The "nearest" rule (vs "most-recent-prior") is intentional: it makes the decoder independent of
 *   source ordering — e.g. "75004 Paris" attaches postcode to locality even though postcode came first.
 *   The `start`/`end` fields preserve source order.
 *   The XML serializer exposes those fields as attributes.
 */

import type { BIOLabel, ComponentTag } from "@mailwoman/codex/component"
import type { AddressNode, AddressSystem, AddressTree } from "@mailwoman/sdk/wire/geocode"

import type { Calibrator } from "#decoder/calibration"
import { containmentFor } from "#decoder/containment"
import { type DecoderToken, INTERPRETATION_MARGIN } from "#decoder/types"
/**
 * Optional caller-supplied attribution stamped on every emitted node.
 *
 * The BIO stream comes from a single model, so there's no per-span variation —
 * one source for the whole tree.
 *
 * Phase 4.3 may overlay a resolver-derived attribution per node on top of this baseline.
 */
export interface BuildTreeOpts {
	source?: string
	sourceID?: string
	/**
	 * Address system to decode under, selecting the containment hierarchy via `containmentFor`.
	 *
	 * Stamped onto the returned `AddressTree.system`.
	 * Omit for the default Western hierarchy.
	 */
	system?: AddressSystem
	/**
	 * The ISO 3166-1 alpha-2 country of the address, when the caller knows it.
	 *
	 * It selects the country's containment through `containmentFor` and is stamped onto `AddressTree.country`.
	 */
	country?: string | null
	/**
	 * Optional confidence calibrator.
	 *
	 * When provided, each span's mean-of-token-softmax confidence is mapped through it before
	 * being stamped on the node, so `conf=` reports a calibrated probability of correctness.
	 * Omit for the byte-stable default.
	 *
	 * Build one via `createCalibrator` (`./calibration.ts`).
	 */
	calibrate?: Calibrator
	/**
	 * When true, a span whose closest other tag scores within `INTERPRETATION_MARGIN`
	 * of its own stores that tag in its node's `interpretations`.
	 *
	 * Off by default so legacy serialized parses keep their single-role output.
	 * Pass {@link V14_BUILD_TREE_OPTS} or `{ runnerUpInterpretations: true }`
	 * for v14 runner-up interpretations.
	 */
	runnerUpInterpretations?: boolean
}

/**
 * First-class v14 decoder options enabling runner-up interpretations while leaving
 * `buildAddressTree`'s default `runnerUpInterpretations` option `false` when omitted.
 *
 * @public
 */
export const V14_BUILD_TREE_OPTS: Readonly<Pick<BuildTreeOpts, "runnerUpInterpretations">> = Object.freeze({
	runnerUpInterpretations: true,
})

interface OpenSpan {
	tag: ComponentTag
	start: number
	end: number
	confidences: number[]
	/**
	 * The span's closest runner-up of another tag, over every piece the span holds.
	 */
	runnerUp: { tag: ComponentTag; margin: number } | null
}

/**
 * Folds one piece's runner-up into a span's, keeping the smallest lead to another tag.
 */
function foldRunnerUp(open: OpenSpan, tok: DecoderToken): void {
	if (!tok.runnerUp) return
	const { tag } = bioParts(tok.runnerUp.label)

	if (!tag || tag === open.tag) return

	if (!open.runnerUp || tok.runnerUp.margin < open.runnerUp.margin) {
		open.runnerUp = { tag, margin: tok.runnerUp.margin }
	}
}

function bioParts(label: BIOLabel): { prefix: "B" | "I" | "O"; tag: ComponentTag | null } {
	if (label === "O") return { prefix: "O", tag: null }
	const dash = label.indexOf("-")

	return { prefix: label.slice(0, dash) as "B" | "I", tag: label.slice(dash + 1) as ComponentTag }
}

// Unicode-aware boundary trim: shrink (start, end) past leading/trailing chars
// that aren't letters or numbers.
// The model's tag attribution is correct, only the boundary is fuzzy: BIO span boundaries
// occasionally include a preceding comma and space or a trailing punctuation token.
// The trim produces a clean canonical value and clean start/end offsets so downstream
// consumers slicing raw[start:end] get the same string as node.value.
//
// Exception: a trailing period directly adjacent to a word character is an
// abbreviation marker ("Str." / "St." / "Ave.").
// The model includes these in the span correctly.
// The output loses the abbreviation suffix if it strips those characters.
// We preserve the period when it is immediately preceded by \p{L}\p{N} and not separated by whitespace.
// The slip pattern we guard against is ", 22220" / "Paris 75004," / wrapping quotes,
// where the punctuation is isolated from the word body.
/**
 * The opening character of each closing bracket or quote a span may end on.
 */
const CLOSER_OPENERS: Readonly<Record<string, string>> = {
	")": "(",
	"]": "[",
	'"': '"',
	"”": "“",
	"»": "«",
}

/**
 * The apostrophes a possessive name ends on.
 */
const APOSTROPHES = new Set(["'", "’"])

function trimBoundary(raw: string, start: number, end: number): { start: number; end: number } {
	let s = start
	let e = end
	// A combining mark belongs to the letter before it: the Devanagari vowel sign of `दिल्ली`
	// and Thai tone marks are `\p{M}`, so a letters-and-digits test would trim them off a span's end.
	const isWordChar = (i: number): boolean => /[\p{L}\p{M}\p{N}]/u.test(raw[i] ?? "")

	// The start trim skips punctuation outside an abbreviation prefix.
	// The code preserves a leading "." before a word character, a rare symmetric case.
	while (s < e && !isWordChar(s)) {
		if (raw[s] === "." && s + 1 < e && isWordChar(s + 1)) {
			// Abbreviation-dot prefix: ".com" style — preserve.
			break
		}

		s++
	}

	// The end trim skips punctuation but preserves a final abbreviation period.
	while (e > s && !isWordChar(e - 1)) {
		const last = raw[e - 1]!

		if (last === "." && e - 2 >= s && isWordChar(e - 2)) {
			// Abbreviation-dot suffix: "Str." / "Ave." — adjacent to the last word char, preserve.
			break
		}

		// A closer whose opener sits inside the span belongs to it: `Lübben (Spreewald)`, `микрорайон "Восход"`.
		// A span wrapped in quotes has lost its opener to the start trim, so its closer is trimmed.
		const opener = CLOSER_OPENERS[last]

		if (opener && raw.slice(s, e - 1).includes(opener)) break

		// A possessive apostrophe after a word character belongs to the name (`Bojangles'`).
		// A matching quote at the span's start marks a wrapping quote instead.
		if (APOSTROPHES.has(last) && e - 2 >= s && isWordChar(e - 2) && raw[s - 1] !== last) break

		e--
	}

	return { start: s, end: e }
}

function flush(open: OpenSpan | null, raw: string, out: AddressNode[], attribution: BuildTreeOpts): null {
	if (!open) return null
	const { start, end } = trimBoundary(raw, open.start, open.end)

	// A span that trims to empty (all-punctuation) is meaningless — drop it.
	// Confidence is moot.
	if (start >= end) return null
	const value = raw.slice(start, end)
	const rawConfidence = open.confidences.reduce((a, b) => a + b, 0) / open.confidences.length
	const confidence = attribution.calibrate ? attribution.calibrate(rawConfidence) : rawConfidence
	const node: AddressNode = { tag: open.tag, start, end, value, confidence, children: [] }

	// A span whose closest other tag is within the margin has two readings,
	// and the resolver's outcome ordering reads the second from here.
	if (attribution.runnerUpInterpretations && open.runnerUp && open.runnerUp.margin <= INTERPRETATION_MARGIN) {
		node.interpretations = [{ tag: open.runnerUp.tag }]
	}

	if (attribution.source) {
		node.source = attribution.source
	}

	if (attribution.sourceID) {
		node.sourceID = attribution.sourceID
	}

	out.push(node)

	return null
}

function emitSpans(raw: string, tokens: DecoderToken[], attribution: BuildTreeOpts): AddressNode[] {
	const out: AddressNode[] = []
	let open: OpenSpan | null = null

	for (const tok of tokens) {
		const { prefix, tag } = bioParts(tok.label)

		if (prefix === "O") {
			// A zero-width or whitespace-only `O` piece is a tokenizer artifact — SentencePiece
			// emits a standalone `▁` word-boundary marker between words and the model labels it
			// `O` (e.g. "Saint Paul" → "▁Saint"[B-loc], "▁"[O, zero-width], "Paul"[B-loc]).
			// It isn't a real component boundary, so it must not flush the open span.
			// The span stays open so the following same-tag `B-` token can merge in
			// (see the spurious-boundary repair below).
			// A non-whitespace `O` (comma, slash, …) is a real separator and still flushes.
			if (open && /^\s*$/.test(raw.slice(tok.start, tok.end))) continue
			open = flush(open, raw, out, attribution)

			continue
		}

		if (prefix === "B" || !open || open.tag !== tag) {
			// Spurious-boundary repair: a `B-X` token that's whitespace-adjacent to an already-open
			// `X` span is the model fragmenting a multi-word value, e.g. "Saint Paul" emitted
			// as B-locality B-locality, where the second tag continues the first.
			// Fold it into the open span.
			//
			// Guard: only merge when the text in `raw` between the two spans is whitespace-only.
			// A comma or any other separator keeps them distinct.
			// An intervening O or different-tag token already nulls or replaces `open` above.
			// Two separate same-tag spans (e.g. "Springfield, Chicago") are never merged.
			if (prefix === "B" && open && open.tag === tag && /^\s*$/.test(raw.slice(open.end, tok.start))) {
				open.end = tok.end
				open.confidences.push(tok.confidence)
				foldRunnerUp(open, tok)

				continue
			}

			flush(open, raw, out, attribution)
			open = { tag: tag!, start: tok.start, end: tok.end, confidences: [tok.confidence], runnerUp: null }
			foldRunnerUp(open, tok)

			continue
		}

		open.end = tok.end
		open.confidences.push(tok.confidence)
		foldRunnerUp(open, tok)
	}

	flush(open, raw, out, attribution)

	return out
}

function distance(a: AddressNode, b: AddressNode): number {
	if (a.end <= b.start) return b.start - a.end

	if (b.end <= a.start) return a.start - b.end

	return 0
}

function findParent(
	span: AddressNode,
	all: AddressNode[],
	parentOf: Partial<Record<ComponentTag, ComponentTag[]>>
): AddressNode | null {
	const candidates = parentOf[span.tag] ?? []

	for (const parentTag of candidates) {
		const matches = all.filter((s) => s !== span && s.tag === parentTag)

		if (!matches.length) continue

		let closest = matches[0]!

		for (const candidate of matches) {
			if (distance(candidate, span) < distance(closest, span)) {
				closest = candidate
			}
		}

		return closest
	}

	return null
}

function sortByStart(nodes: AddressNode[]): void {
	nodes.sort((a, b) => a.start - b.start)

	for (const n of nodes) {
		sortByStart(n.children)
	}
}

/**
 * Build an `AddressTree` from a raw input string and the token stream produced by the model.
 *
 * @param raw The original input as fed to the tokenizer.
 * @param tokens Model output: one entry per piece with predicted BIO label + confidence.
 * @param opts Optional attribution stamped on every emitted node. Callers in the neural pipeline pass `{ source:
 *   "neural", sourceID: <model-card-version> }` to mark provenance for the XML serializer's `src` attribute.
 */
export function buildAddressTree(raw: string, tokens: DecoderToken[], opts: BuildTreeOpts = {}): AddressTree {
	const spans = emitSpans(raw, tokens, opts)
	const roots: AddressNode[] = []
	const parentOf = containmentFor(opts.system, opts.country)

	const parentBySpan = new Map<AddressNode, AddressNode>()

	const wouldCycle = (child: AddressNode, candidate: AddressNode): boolean => {
		let cur: AddressNode | undefined = candidate

		while (cur) {
			if (cur === child) return true
			cur = parentBySpan.get(cur)
		}

		return false
	}

	for (const span of spans) {
		const parent = findParent(span, spans, parentOf)

		if (parent && !wouldCycle(span, parent)) {
			parentBySpan.set(span, parent)
			parent.children.push(span)
		} else {
			roots.push(span)
		}
	}

	sortByStart(roots)
	const tree: AddressTree = { raw, roots }

	if (opts.system) {
		tree.system = opts.system
	}

	if (opts.country) {
		tree.country = opts.country
	}

	return tree
}
