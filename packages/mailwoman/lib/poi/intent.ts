// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { LocaleHint, PipelineOpts, PipelineResult, POIIntent, POIQueryResult } from "@mailwoman/core/pipeline"
import type { NormalizedInputLite } from "@mailwoman/core/pipeline/types"
import { NegativeOutcomeKind } from "@mailwoman/evidence"
import { matchPOISubject, type POIPhraseLookup, type POIPhraseMatch } from "@mailwoman/kind-classifier"
import {
	lookupAmbiguousPOIPhrase,
	lookupPOIBrand,
	lookupPOICategory,
	lookupPOICategoryLocaleNormalized,
	lookupPOICategoryTypo,
	resolveBrandName,
} from "@mailwoman/poi-taxonomy"
import { findExitSpans } from "@mailwoman/recognizer/route/exit"
import type { AliasLookupResult, BrandAlias } from "@mailwoman/variant-aliases"
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

import { resolvePOIAnchorCountry } from "#poi/scope"

interface POINameSearch {
	search(query: { name: string; limit?: number }): ReadonlyArray<{ name: string | null; confidence: number }>
}

/**
 * Adapts a POI full-text reader into a phrase lookup that reports a POI name
 * only on a normalized exact match.
 *
 * FTS only supplies candidates, so a fuzzy or token-overlap hit can never reroute an address.
 */
export function createPOINameLookup(searcher: POINameSearch): POIPhraseLookup {
	return (phrase) => {
		const expected = phrase.normalize("NFKC").trim().replaceAll(/\s+/g, " ").toLocaleLowerCase()

		if (!expected) return []

		const hit = searcher.search({ name: phrase, limit: 8 }).find((candidate) => {
			if (!candidate.name) return false

			return candidate.name.normalize("NFKC").trim().replaceAll(/\s+/g, " ").toLocaleLowerCase() === expected
		})

		return hit?.name
			? [
					{
						kind: "name",
						categoryID: hit.name,
						matchedPhrase: hit.name,
						confidence: 1,
						mechanism: "exact",
						inputPhrase: phrase,
						wikidata: null,
						reading: "preference",
						countryScope: null,
					},
				]
			: []
	}
}

/**
 * Looks a phrase up as a POI category (exact, then locale-normalized, then typo-tolerant),
 * then as a brand, then as a locale-restricted brand alias such as "mcdo".
 *
 * A phrase that matches both a category and a brand always resolves as the category.
 * It reads no stopwords. {@link createStopwordPOIPhraseLookup} builds a lookup that does.
 */
export const poiTaxonomyLookup: POIPhraseLookup = (phrase, locale) => lookupPOIPhrase(phrase, locale, EMPTY_STOPWORDS)

const EMPTY_STOPWORDS: ReadonlySet<string> = new Set()

/**
 * Builds {@link poiTaxonomyLookup} with one language's single-word stopwords,
 * as `readLibPostalSingleWordStopwords` reads them.
 *
 * A phrase that misses the category table is retried without a leading stopword,
 * so `an art gallery` and `une pharmacie` reach `art gallery` and `pharmacie`.
 */
export function createStopwordPOIPhraseLookup(leadingStopwords: ReadonlySet<string>): POIPhraseLookup {
	return (phrase, locale) => lookupPOIPhrase(phrase, locale, leadingStopwords)
}

function lookupPOIPhrase(
	phrase: string,
	locale: string | undefined,
	leadingStopwords: ReadonlySet<string>
): POIPhraseMatch[] {
	let categoryHits = lookupPOICategory(phrase, locale)
	const words = phrase.trim().split(/\s+/)

	if (!categoryHits.length && words.length > 1 && leadingStopwords.has(words[0]!.toLowerCase())) {
		words.shift()
		categoryHits = lookupPOICategory(words.join(" "), locale)
	}

	if (!categoryHits.length && (!locale || locale.toLowerCase().startsWith("en"))) {
		const tail = words.at(-1)

		if (tail) {
			let singular: string | null = null

			if (/[^aeiou]ies$/i.test(tail)) {
				singular = tail.slice(0, -3) + "y"
			} else if (/(?:ches|shes|xes|zes)$/i.test(tail)) {
				singular = tail.slice(0, -2)
			} else if (/s$/i.test(tail) && !/ss$/i.test(tail)) {
				singular = tail.slice(0, -1)
			}

			if (singular && !categoryHits.length) {
				words[words.length - 1] = singular
				categoryHits = lookupPOICategory(words.join(" "), locale)
			}
		}
	}

	if (categoryHits.length) {
		return categoryHits.map((m): POIPhraseMatch => ({
			kind: "category",
			categoryID: m.category.id,
			matchedPhrase: m.matchedPhrase,
			confidence: m.confidence,
			mechanism: m.phraseSource === "short-label" ? "short_label" : "exact",
			inputPhrase: phrase,
			wikidata: null,
			reading: "preference",
			countryScope: null,
		}))
	}

	const localeNormalizedHits = lookupPOICategoryLocaleNormalized(phrase, locale)

	if (localeNormalizedHits.length) {
		return localeNormalizedHits.map((m): POIPhraseMatch => ({
			kind: "category",
			categoryID: m.category.id,
			matchedPhrase: m.matchedPhrase,
			confidence: m.confidence,
			mechanism: "locale_normalized",
			inputPhrase: phrase,
			wikidata: null,
			reading: "preference",
			countryScope: null,
		}))
	}

	const typoHits = lookupPOICategoryTypo(phrase, locale)

	if (typoHits.length) {
		return typoHits.map((m): POIPhraseMatch => ({
			kind: "category",
			categoryID: m.category.id,
			matchedPhrase: m.matchedPhrase,
			confidence: m.confidence,
			mechanism: "typo",
			inputPhrase: phrase,
			wikidata: null,
			reading: "preference",
			countryScope: null,
		}))
	}

	const trimmed = phrase.trim()

	const ambiguousHit =
		lookupAmbiguousPOIPhrase(trimmed, locale) ??
		(!locale || locale.toLowerCase().startsWith("en") ? lookupAmbiguousPOIPhrase(words.join(" "), locale) : null)

	if (ambiguousHit) {
		return ambiguousHit.categories.map((category): POIPhraseMatch => ({
			kind: "category",
			categoryID: category.id,
			matchedPhrase: ambiguousHit.phrase,
			confidence: ambiguousHit.confidence,
			mechanism: "ambiguous",
			inputPhrase: phrase,
			wikidata: null,
			reading: "set",
			countryScope: null,
		}))
	}

	const exitHits = findExitSpans(trimmed)
	const wholeExit = exitHits.find((span) => span.start === 0 && span.end === trimmed.length)

	if (wholeExit) {
		return [
			{
				kind: "category",
				categoryID: wholeExit.categoryID,
				matchedPhrase: wholeExit.text,
				confidence: 1,
				mechanism: "exact",
				inputPhrase: phrase,
				wikidata: null,
				reading: "preference",
				countryScope: null,
			},
		]
	}

	const brandHits = lookupPOIBrand(phrase)

	if (brandHits.length) {
		return brandHits.map((m): POIPhraseMatch => ({
			kind: "brand",
			categoryID: m.brand.name,
			wikidata: m.brand.wikidata,
			matchedPhrase: m.matchedPhrase,
			confidence: m.confidence,
			mechanism: "exact",
			inputPhrase: phrase,
			reading: "preference",
			countryScope: null,
		}))
	}

	if (!locale) return []

	const isBrandAlias = (hit: AliasLookupResult): hit is AliasLookupResult & { alias: BrandAlias } =>
		hit.alias.kind === "brand"

	const aliasHits = lookupVariantAliases(phrase, locale).filter(isBrandAlias)

	return aliasHits.map(({ alias, confidence }): POIPhraseMatch => {
		const brand = resolveBrandName(alias.brand)

		return {
			kind: "brand",
			categoryID: alias.brand,
			wikidata: brand?.wikidata ?? null,
			matchedPhrase: alias.variant,
			confidence,
			mechanism: "locale_normalized",
			inputPhrase: phrase,
			reading: "preference",
			countryScope: null,
		}
	})
}

/**
 * Supplies {@link createPOIIntentStage} with its phrase lookup, the parser for the anchor
 * remainder and an optional executor that turns an intent into a result.
 */
export interface POIIntentStageDeps {
	lookup: POIPhraseLookup

	/**
	 * Parses the anchor remainder, such as "Springfield IL", through the address pipeline.
	 *
	 * The pipeline must not include the POI stage, or parsing recurses.
	 * `createRuntimePipeline` supplies one without it.
	 */
	parseAnchor: (text: string, opts?: PipelineOpts) => Promise<PipelineResult>

	/**
	 * The executor, such as one from `createPOIExecutor`, that turns a matched
	 * intent into results or an abstention.
	 *
	 * Without it, the stage returns the intent unexecuted.
	 */
	execute?: (intent: POIIntent) => POIQueryResult
}

/**
 * Build the `stages.poiIntent` implementation.
 */
export function createPOIIntentStage(
	deps: POIIntentStageDeps
): (input: NormalizedInputLite, locale: LocaleHint, opts?: PipelineOpts) => Promise<POIQueryResult | null> {
	return async (input, locale, opts) => {
		const matched = matchPOISubject(input.normalized, locale.locale, deps.lookup)

		if (!matched) return null

		const intent: POIIntent = {
			subject:
				matched.match.kind === "name"
					? { kind: "name", text: matched.match.categoryID }
					: (matched.match.kind ?? "category") === "brand"
						? {
								kind: "brand",
								name: matched.match.categoryID,
								wikidata: matched.match.wikidata,
								matched: matched.match.matchedPhrase,
							}
						: {
								kind: "category",

								categoryIDs: [...new Set(matched.matches.map((hit) => hit.categoryID))],
								matched: matched.match.matchedPhrase,
								countryBinding: null,
							},
			relation: matched.relation ?? null,
			anchor: null,
			limit: opts?.poi?.limit ?? null,
			...(typeof opts?.poi?.offset === "number" ? { offset: opts.poi.offset } : {}),
		}

		if (matched.remainder) {
			const anchor = await deps.parseAnchor(matched.remainder, opts)

			intent.anchor = {
				text: matched.remainder,
				tree: anchor.tree,
				biasPoint: null,
				radiusM: opts?.poi?.radiusM ?? null,
			}
		}

		if (intent.subject.kind === "category") {
			const binding = bindCountryScope(matched.matches, resolvePOIAnchorCountry(intent))

			if (binding) {
				intent.subject.countryBinding = {
					anchorCountry: binding.anchorCountry,
					excludedCategoryIDs: binding.excludedCategoryIDs,
				}

				if (!binding.categoryIDs.length) {
					return { type: "abstain", reason: "country_scope_excluded", negativeOutcome: NegativeOutcomeKind.Refusal }
				}

				intent.subject.categoryIDs = binding.categoryIDs
			}
		}

		return deps.execute ? deps.execute(intent) : { type: "intent", intent, results: null }
	}
}

/**
 * Splits the categories a phrase reached into those whose hits hold in the anchor's country
 * and those excluded, or returns null when no hit is country-scoped.
 *
 * A null anchor country admits no scoped hit, because a curator's scoped claim
 * cannot be checked without knowing the place.
 */
export function bindCountryScope(
	matches: ReadonlyArray<POIPhraseMatch>,
	anchorCountry: string | null
): { anchorCountry: string | null; categoryIDs: string[]; excludedCategoryIDs: string[] } | null {
	if (!matches.some((hit) => hit.countryScope)) return null

	const reached: string[] = []
	const admitted = new Set<string>()

	for (const hit of matches) {
		if (!reached.includes(hit.categoryID)) {
			reached.push(hit.categoryID)
		}

		const scope = hit.countryScope

		if (!scope || (anchorCountry && scope.some((country) => country.toUpperCase() === anchorCountry))) {
			admitted.add(hit.categoryID)
		}
	}

	return {
		anchorCountry,
		categoryIDs: reached.filter((id) => admitted.has(id)),
		excludedCategoryIDs: reached.filter((id) => !admitted.has(id)),
	}
}
