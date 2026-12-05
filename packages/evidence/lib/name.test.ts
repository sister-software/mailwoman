// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	EpistemicStatus,
	isNameAttestation,
	isNameKind,
	NAME_ATTESTATIONS,
	NameKind,
	NameKindSchema,
	NameMatchSchema,
	TranscriptionCandidateSchema,
} from "#index"

describe("name-variant vocabulary", () => {
	it("covers every name kind specified for gazetteer variants", () => {
		expect(Object.values(NameKind)).toEqual([
			"preferred",
			"variant",
			"exonym",
			"transliteration",
			"transcription",
			"translation",
			"brand",
		])

		for (const kind of Object.values(NameKind)) {
			expect(NameKindSchema.parse(kind)).toBe(kind)
			expect(isNameKind(kind)).toBe(true)
		}

		expect(isNameKind("colloquial")).toBe(false)
		expect(isNameKind(null)).toBe(false)
	})

	it("reuses EpistemicStatus for name attestation without re-declaring values", () => {
		expect(NAME_ATTESTATIONS).toEqual([EpistemicStatus.Designated, EpistemicStatus.Observed, EpistemicStatus.Derived])

		expect(isNameAttestation(EpistemicStatus.Designated)).toBe(true)
		expect(isNameAttestation(EpistemicStatus.Observed)).toBe(true)
		expect(isNameAttestation(EpistemicStatus.Derived)).toBe(true)
		expect(isNameAttestation("official")).toBe(false)
		expect(isNameAttestation("generated")).toBe(false)
	})

	it("validates NameMatch and TranscriptionCandidate shapes", () => {
		const match = NameMatchSchema.parse({
			kind: NameKind.Exonym,
			attestation: EpistemicStatus.Observed,
			script: "Kana",
		})

		expect(match).toEqual({ kind: "exonym", attestation: "observed", script: "Kana" })

		const candidate = TranscriptionCandidateSchema.parse({
			original: "ブロードウェイ",
			candidate: "Broadway",
			mechanism: "katakana-phonetic-match",
			provider: "mailwoman:katakana-phonetic",
			searchedWithin: "postcode:10036",
		})

		expect(candidate.searchedWithin).toBe("postcode:10036")
	})
})
