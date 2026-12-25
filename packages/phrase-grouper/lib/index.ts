// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `@mailwoman/phrase-grouper` — Stage 2.7 of the runtime pipeline.
 *
 *   Proposes coherent input units (boundary discovery) with a structural kind hypothesis + confidence.
 *   Decouples boundary discovery from type classification: Stage 3 conditions on
 *   these proposals so it answers the simpler "what type is this proposed span?"
 *   rather than jointly discovering boundaries and types.
 *
 *   Stage 5 consumes the proposals as boundary candidates for joint decoding.
 *
 *   The rules use only universal structural cues (proximity, punctuation, capitalization,
 *   hyphenation, format-shape repetition) — never place-name dictionaries. v0.5.0 ships
 *   the rule-based v1, and a learned 1-2M-parameter span proposer is reserved for v0.5.1.
 *
 *   See `docs/records/site-2026-08/understanding/our-approach/the-knowledge-ladder.mdx` § Phrase
 *   grouper for the design rationale and `docs/records/plan/phases/PHASE_8_v0_5_0_fresh_slate.mdx`
 *   § E for the v0.5.0 thread.
 */

export { groupPhrases, groupPhrasesSync } from "#group"

export {
	scoreHyphenatedCompound,
	scoreLocalityPhrase,
	scoreNumeric,
	scorePostcodePhrase,
	scoreRegionAbbreviation,
	scoreStreetPhrase,
	scoreVenuePhrase,
	tokenizeSegment,
} from "#rules"

export type { SegmentToken } from "#rules"

export type { GroupPhrasesOpts } from "#types"
