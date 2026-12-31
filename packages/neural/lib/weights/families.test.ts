// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The family registry's own invariants: one family per locale, one family per
 *   routing script and a vocabulary artifact for every encoder.
 *
 *   The `weights-family` repository check reads `FAMILIES` against the checkout's manifests and cannot
 *   reach a branch that mutates `FAMILIES`, so the declaration's internal consistency is asserted here.
 *
 *   The routing assertions are the ones that break silently: `familyForSegment` reads
 *   families in declaration order, so two families claiming one script would let order decide
 *   which graph reads a Han line while every existing router test still passed.
 */

import { isScriptCode } from "@mailwoman/registry/iso15924/codes"
import type { BCP47 } from "@mailwoman/registry/types"
import { describe, expect, it } from "vitest"

import {
	FAMILIES,
	FAMILY_SCRIPTS,
	FAMILY_VOCABULARY_ARTIFACT,
	familyByID,
	FamilyEncoder,
	familyFallbackFor,
	familyForLocale,
	familyForScript,
	routeFamilyForText,
	RouteSource,
} from "#index"
import { scriptFamilyBase } from "#input/char-encoder"

/**
 * A registry script code, or a thrown error for a string the registry lacks.
 */
function scriptCode(code: string): BCP47.ScriptCode {
	if (!isScriptCode(code)) throw new TypeError(`${code} is not a script code`)

	return code
}

describe("the family registry", () => {
	it("gives every locale exactly one family", () => {
		const seen = new Map<string, string>()

		for (const family of FAMILIES) {
			for (const locale of family.locales) {
				expect(seen.get(locale), `\`${locale}\` is claimed twice`).toBeUndefined()

				seen.set(locale, family.family)
			}
		}
	})

	it("gives every declared language exactly one family", () => {
		const seen = new Map<string, string>()

		for (const family of FAMILIES) {
			for (const language of family.languages ?? []) {
				expect(seen.get(language), `\`${language}\` is claimed twice`).toBeUndefined()

				seen.set(language, family.family)
			}
		}
	})

	it("keeps a claimed language clear of another family's packaged locales", () => {
		// The packaged lookup runs first, so a language claimed by one family while another
		// packages a locale in it would make the language claim cover no locale.
		for (const family of FAMILIES) {
			for (const language of family.languages ?? []) {
				for (const other of FAMILIES) {
					if (other.family === family.family) continue

					const clash = other.locales.filter((locale) => locale.split("-")[0] === language)

					expect(clash, `${other.family} packages ${language} while ${family.family} claims it`).toEqual([])
				}
			}
		}
	})

	it("gives every routing script exactly one family", () => {
		const seen = new Map<string, string>()

		for (const family of FAMILIES) {
			for (const script of family.routingScripts ?? []) {
				expect(seen.get(script), `\`${script}\` routes to two families`).toBeUndefined()

				seen.set(script, family.family)
			}
		}
	})

	it("names each family's own id among the locales it serves", () => {
		for (const family of FAMILIES) {
			expect(family.locales).toContain(family.family)
		}
	})

	it("declares a vocabulary artifact entry for every encoder in use", () => {
		for (const family of FAMILIES) {
			expect(family.encoder in FAMILY_VOCABULARY_ARTIFACT).toBe(true)
		}

		expect(FAMILY_VOCABULARY_ARTIFACT[FamilyEncoder.ByteStem]).toBeNull()
		expect(FAMILY_VOCABULARY_ARTIFACT[FamilyEncoder.Char]).toBe("char-vocab.json")
	})

	it("resolves a locale, an id and a script to the same family", () => {
		expect(familyForLocale("en-GB")?.family).toBe("en-us")
		expect(familyForLocale("ja-jp")?.family).toBe("cjk")
		expect(familyByID("cjk")?.encoder).toBe(FamilyEncoder.Char)
		expect(familyByID("en-us")?.encoder).toBe(FamilyEncoder.ByteStem)
		expect(familyForScript(scriptCode("Hang"))?.family).toBe("cjk")
	})

	it("answers undefined for a locale no family serves, rather than defaulting to Latin", () => {
		// A Latin-family interpretation of an undeclared locale would decode its rows
		// on a graph no family declares for them.
		expect(familyForLocale("pt-br")).toBeNull()
		expect(familyForScript(scriptCode("Cyrl"))).toBeNull()
	})

	it("serves a language's unpackaged locales, so ko-KR and zh-TW reach the character family", () => {
		for (const locale of ["ko-KR", "zh-TW", "zh-HK", "ja"]) {
			expect(familyForLocale(locale)?.family, locale).toBe("cjk")
		}
	})
})

describe("familyFallbackFor", () => {
	it("answers the family a locale falls back to when it packages no graph", () => {
		expect(familyFallbackFor("ja-JP")).toBe("cjk")
		expect(familyFallbackFor("ko-KR")).toBe("cjk")
		expect(familyFallbackFor("zh-TW")).toBe("cjk")
	})

	it("answers undefined for the three cases that are not a fallback", () => {
		// A family id resolves to itself, so it has no fallback.
		expect(familyFallbackFor("cjk")).toBeNull()
		expect(familyFallbackFor("en-us")).toBeNull()
		// A Latin overlay identifies its base in its manifest, so resolution follows `mailwoman.baseWeights`
		// rather than a script rule and answering here would give one fact two sources.
		expect(familyFallbackFor("en-GB")).toBeNull()
		expect(familyFallbackFor("fr-FR")).toBeNull()
		// No family claims it.
		expect(familyFallbackFor("pt-BR")).toBeNull()
	})

	it("agrees with scriptFamilyBase, which delegates to it", () => {
		for (const locale of ["ja-JP", "zh-CN", "zh-TW", "zh-HK", "ko-KR", "en-US", "en-GB", "cjk", "ja", "ko", "pt-BR"]) {
			expect(scriptFamilyBase(locale), locale).toBe(familyFallbackFor(locale))
		}
	})

	it("routes no Latin script, because the Latin family declares no predicate", () => {
		expect(FAMILY_SCRIPTS.has(scriptCode("Latn"))).toBe(false)

		// The declaration holds the codes unchecked, because the registry table stays out of the bundle.
		for (const script of FAMILY_SCRIPTS) {
			expect(isScriptCode(script)).toBe(true)
		}
	})
})

describe("routeFamilyForText", () => {
	it("reports the whole-input script reading that named the family", () => {
		expect(routeFamilyForText("富山県中新川郡上市町大岩148-7")).toMatchObject({
			family: "cjk",
			source: RouteSource.Script,
		})
	})

	it("reports the segment reading for a Han line beside Latin segments", () => {
		expect(routeFamilyForText("逊克二分场四队, HEILONGJIANG, CHINA")).toMatchObject({
			family: "cjk",
			source: RouteSource.ScriptSegment,
		})
	})

	it("carries the reason when no family claims the input", () => {
		const decision = routeFamilyForText("1 Riverlight Quay, Nine Elms Lane, London SW11 8AY")

		expect(decision.family).toBeNull()
		expect(decision.source).toBe(RouteSource.Caller)
		expect(decision.abstainedBecause).toBeTruthy()
	})
})
