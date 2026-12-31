// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Name-variant metadata and query-time transcription candidate schemas.
 *
 * A gazetteer name variant records its ISO 15924 script, its {@link NameKind}, and its attestation
 * on the shared {@link EpistemicStatus} axis rather than declaring a second trust vocabulary:
 *
 * - `designated` — an official form assigned in an official language or postal authority.
 * - `observed` — a name recorded by an identified source (WOF, Overture, GeoNames, OSM).
 * - `derived` — a form produced by a rule or generator (romanization, bare-admin strip, transcription).
 */

import * as z from "zod"

import { EpistemicStatus, EpistemicStatusSchema } from "#status"

/**
 * The relationship between a stored or matched name surface and the place it names.
 */
export const NameKind = {
	Preferred: "preferred",
	Variant: "variant",
	Exonym: "exonym",
	Transliteration: "transliteration",
	Transcription: "transcription",
	Translation: "translation",
	Brand: "brand",
} as const

/**
 * {@link NameKind} as a schema.
 */
export const NameKindSchema = z
	.enum(NameKind)
	.meta({ id: "NameKind", description: "How a name variant relates to the entity it names." })

export type NameKind = z.infer<typeof NameKindSchema>

/**
 * The {@link EpistemicStatus} values that attest a stored or generated name variant.
 *
 * Reuses {@link EpistemicStatus} directly so name attestation stays on the same axis as coordinate evidence.
 */
export const NAME_ATTESTATIONS = [
	EpistemicStatus.Designated,
	EpistemicStatus.Observed,
	EpistemicStatus.Derived,
] as const

/**
 * Provenance metadata describing the name variant that matched a query.
 */
export const NameMatchSchema = z
	.object({
		/**
		 * How the matched name surface relates to the entity (`preferred`, `variant`, `exonym`, etc.).
		 */
		kind: NameKindSchema,
		/**
		 * What the evidence licenses about the matched name on the shared {@link EpistemicStatus} axis.
		 */
		attestation: EpistemicStatusSchema,
		/**
		 * ISO 15924 script code of the matched name (such as `Latn`, `Hani`, `Kana`, `Cyrl`), or `null` when unknown.
		 */
		script: z.string().nullable(),
	})
	.meta({ id: "NameMatch", description: "Kind, epistemic attestation and ISO 15924 script of a matched name variant." })

export type NameMatch = z.infer<typeof NameMatchSchema>

/**
 * A query-time transcription candidate proposed inside a geographically narrowed area.
 *
 * Candidates stay transient.
 * They're never written back to the gazetteer's `names` table without corroboration.
 */
export const TranscriptionCandidateSchema = z
	.object({
		/**
		 * The original query span before transcription.
		 */
		original: z.string(),
		/**
		 * The proposed target-script surface searched inside {@link searchedWithin}.
		 */
		candidate: z.string(),
		/**
		 * The rule or matching strategy that produced {@link candidate}.
		 */
		mechanism: z.string(),
		/**
		 * Identifier of the provider that generated the candidate.
		 */
		provider: z.string(),
		/**
		 * The narrowed geographic scope (postcode, locality, or hierarchy anchor) searched before proposing.
		 */
		searchedWithin: z.string(),
	})
	.meta({
		id: "TranscriptionCandidate",
		description: "A query-time transcription candidate proposed inside a narrowed geographic area.",
	})

export type TranscriptionCandidate = z.infer<typeof TranscriptionCandidateSchema>

const NAME_KIND_VALUES: ReadonlySet<string> = new Set(Object.values(NameKind))
const NAME_ATTESTATION_VALUES: ReadonlySet<string> = new Set(NAME_ATTESTATIONS)

/**
 * Reports whether `value` is a valid {@link NameKind}.
 */
export function isNameKind(value: unknown): value is NameKind {
	return typeof value === "string" && NAME_KIND_VALUES.has(value)
}

/**
 * Reports whether `value` is one of the {@link EpistemicStatus} values used for name attestation.
 */
export function isNameAttestation(value: unknown): value is EpistemicStatus {
	return typeof value === "string" && NAME_ATTESTATION_VALUES.has(value)
}
