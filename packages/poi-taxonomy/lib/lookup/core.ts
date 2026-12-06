// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Pure phrase → category matching core, shared by the node entry (`lookup.ts`, `node:fs` loader)
 *   and the browser-safe entry (`table.ts`, injected table).
 *
 *   Holds the index construction and locale-filtering logic, with zero node imports
 *   so it stays bundler-safe.
 *   Not exported via a subpath of its own.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import { oneEditDistance } from "@mailwoman/match/comparators"

import { createPhraseIndex } from "#phrase-index"
import type { AmbiguousPhraseEntry, CategoryRecord, POITaxonomyTable, SynonymEntry } from "#types"

/**
 * A match against an explicitly ambiguous phrase that spans multiple distinct categories.
 *
 * @public
 */
export interface AmbiguousCategoryMatch {
	phrase: string
	categories: CategoryRecord[]
	/**
	 * 1.0 = unrestricted or exact-locale. 0.5 = language-only locale match.
	 */
	confidence: number
	reason: string
}

export interface CategoryMatch {
	category: CategoryRecord
	/**
	 * The lexicon phrase that matched (lowercased).
	 */
	matchedPhrase: string
	/**
	 * 1.0 = unrestricted or exact-locale. 0.5 = language-only locale match.
	 */
	confidence: number
	/**
	 * What put the phrase in the index: a curated synonym row, the category's own id or label
	 * spelled as a phrase, or the label without its trailing `restaurant`, `store` or `shop`.
	 *
	 * At equal confidence a synonym outranks an identity phrase.
	 * A short-label phrase matches only when no synonym or identity phrase does.
	 */
	phraseSource: "synonym" | "identity" | "short-label"
}

export interface POITaxonomyLookup {
	lookupPOICategory(text: string, locale?: string): CategoryMatch[]
	lookupPOICategoryLocaleNormalized(text: string, locale?: string): CategoryMatch[]
	lookupPOICategoryTypo(text: string, locale?: string): CategoryMatch[]
	lookupAmbiguousPOIPhrase(text: string, locale?: string): AmbiguousCategoryMatch | null
	getPOICategory(id: string): CategoryRecord | null
	getAllCategories(): ReadonlyArray<CategoryRecord>
	requiresBuildLocalLayer(category: CategoryRecord): boolean
	resolveOvertureCategories(seedID: string): string[]
}

interface ResolvedAmbiguousEntry {
	phrase: string
	categories: CategoryRecord[]
	locales?: string[]
	reason: string
}

interface PhraseEntry {
	category: CategoryRecord
	phrase: string
	locales?: string[]
	phraseSource: CategoryMatch["phraseSource"]
}

/**
 * A phrase entry that a locale-restricted synonym produced.
 */
interface LocaleRestrictedPhraseEntry extends PhraseEntry {
	locales: string[]
}

/**
 * One phrase of the index with its entries and its insertion position in the index.
 */
interface PositionedPhrase {
	phrase: string
	entries: ReadonlyArray<PhraseEntry>
	position: number
}

/**
 * Below five characters, one edit changes too much of the signal to infer a category safely.
 */
const MIN_TYPO_LENGTH = 5

/**
 * The trailing label words a short-label phrase drops: `sushi restaurant` is also reached as `sushi`.
 */
const SHORT_LABEL_HEADS: ReadonlySet<string> = new Set(["restaurant", "store", "shop"])

/**
 * Builds the matching core over an in-memory {@link POITaxonomyTable}.
 *
 * @throws at construction when a synonym's `categoryID` points at an unknown category.
 * The same integrity check regardless of how the table was loaded.
 */
export function createLookupCore(table: POITaxonomyTable): POITaxonomyLookup {
	const byID: ReadonlyMap<string, CategoryRecord> = new Map(table.categories.map((c) => [c.id, c]))

	/**
	 * Lowercased phrase index.
	 *
	 * Sources, in insertion order: each category's id (underscores as spaces),
	 * its label, then the synonym table.
	 * Multiple entries may share a phrase.
	 */
	const byPhrase: ReadonlyMap<string, ReadonlyArray<PhraseEntry>> = createPhraseIndex<PhraseEntry>((add) => {
		for (const category of table.categories) {
			add(category.id.replaceAll("_", " "), {
				category,
				phrase: category.id.replaceAll("_", " "),
				phraseSource: "identity",
			})

			add(category.label, { category, phrase: category.label.toLowerCase(), phraseSource: "identity" })
		}

		for (const synonym of table.synonyms as SynonymEntry[]) {
			const category = byID.get(synonym.categoryID)

			if (!category) {
				throw new Error(
					`poi-taxonomy: synonym ${stringifyJSON(synonym.phrase)} points at unknown category ${synonym.categoryID}`
				)
			}

			add(synonym.phrase, {
				category,
				phrase: synonym.phrase,
				phraseSource: "synonym",
				...(synonym.locales ? { locales: synonym.locales } : {}),
			})
		}
	})

	/**
	 * Lowercased ambiguous phrase index: phrases intentionally excluded from single-category
	 * matching because they span multiple distinct feature classes without structural context.
	 */
	const byAmbiguousPhrase: ReadonlyMap<
		string,
		ReadonlyArray<ResolvedAmbiguousEntry>
	> = createPhraseIndex<ResolvedAmbiguousEntry>((add) => {
		for (const entry of (table.ambiguousPhrases ?? []) as AmbiguousPhraseEntry[]) {
			const categories: CategoryRecord[] = []
			const seen = new Set<string>()

			for (const categoryID of entry.categoryIDs) {
				const category = byID.get(categoryID)

				if (!category) {
					throw new Error(
						`poi-taxonomy: ambiguous phrase ${stringifyJSON(entry.phrase)} points at unknown category ${categoryID}`
					)
				}

				if (!seen.has(category.id)) {
					seen.add(category.id)
					categories.push(category)
				}
			}

			if (categories.length < 2) {
				throw new Error(
					`poi-taxonomy: ambiguous phrase ${stringifyJSON(entry.phrase)} must list at least two distinct categories`
				)
			}

			const normalized = entry.phrase.trim().toLowerCase()

			if (byPhrase.has(normalized)) {
				throw new Error(
					`poi-taxonomy: ambiguous phrase ${stringifyJSON(entry.phrase)} collides with an unambiguous phrase`
				)
			}

			add(normalized, {
				phrase: normalized,
				categories,
				reason: entry.reason,
				...(entry.locales ? { locales: entry.locales } : {}),
			})
		}
	})

	/**
	 * Each category label of two or more words whose last word is in {@linkcode SHORT_LABEL_HEADS},
	 * keyed by the label without that word, when the shortened phrase is absent from `byPhrase`.
	 *
	 * The typo and locale-normalized lookups never read it.
	 */
	const byShortLabel: ReadonlyMap<string, ReadonlyArray<PhraseEntry>> = createPhraseIndex<PhraseEntry>((add) => {
		for (const category of table.categories) {
			const words = category.label.toLowerCase().split(/\s+/)

			if (words.length < 2 || !SHORT_LABEL_HEADS.has(words.at(-1)!)) continue

			const phrase = words.slice(0, -1).join(" ")

			if (!byPhrase.has(phrase)) {
				add(phrase, { category, phrase, phraseSource: "short-label" })
			}
		}
	})

	/**
	 * Locale-restricted entries keyed by the diacritic-folded phrase, in `byPhrase` order.
	 *
	 * Diacritic-insensitive matching admits only locale-restricted synonyms,
	 * so an unrestricted phrase has no entry here.
	 * One bucket read replaces folding every phrase in the index per lookup.
	 */
	const byFoldedPhrase: ReadonlyMap<
		string,
		ReadonlyArray<LocaleRestrictedPhraseEntry>
	> = createPhraseIndex<LocaleRestrictedPhraseEntry>((add) => {
		for (const [phrase, entries] of byPhrase) {
			const folded = foldDiacritics(phrase)

			for (const entry of entries) {
				if (entry.locales) {
					add(folded, { ...entry, locales: entry.locales })
				}
			}
		}
	})

	/**
	 * Every phrase grouped by its length, each carrying its position in `byPhrase`.
	 *
	 * One edit changes a phrase's length by at most one, so a typo lookup reads
	 * three buckets instead of the whole index.
	 * The position lets the lookup visit the merged buckets in `byPhrase` order,
	 * so it reports the same phrase the full scan reported.
	 */
	const byLength: ReadonlyMap<number, ReadonlyArray<PositionedPhrase>> = (() => {
		const buckets = new Map<number, PositionedPhrase[]>()
		let position = 0

		for (const [phrase, entries] of byPhrase) {
			const bucket = buckets.get(phrase.length) ?? []

			bucket.push({ phrase, entries, position })
			buckets.set(phrase.length, bucket)

			position++
		}

		return buckets
	})()

	/**
	 * Exact-phrase category lookup.
	 *
	 * `locale` selects locale-restricted synonyms with the variant-aliases semantics
	 * (`@mailwoman/variant-aliases`' `resolveLocaleScope` owns that rule. The copies here stay local to
	 * keep this package dependency-free): exact locale 1.0, language-only 0.5, otherwise no match.
	 * Unrestricted phrases always match at 1.0.
	 *
	 * Deduplicated by category (best confidence wins) and sorted by confidence descending.
	 * At equal confidence a curated synonym comes before an identity
	 * phrase ({@link CategoryMatch.phraseSource}).
	 */
	function lookupPOICategory(text: string, locale?: string): CategoryMatch[] {
		const norm = text.trim().toLowerCase()

		if (!norm) return []

		const entries = byPhrase.get(norm) ?? byShortLabel.get(norm)

		if (!entries || !entries.length) return []

		const language = locale?.split(/[-_]/)[0]
		const best = new Map<string, CategoryMatch>()

		for (const entry of entries) {
			let confidence: number

			if (!entry.locales) {
				confidence = 1
			} else if (locale && entry.locales.includes(locale)) {
				confidence = 1
			} else if (language && entry.locales.some((l) => l.split(/[-_]/)[0] === language)) {
				confidence = 0.5
			} else {
				continue
			}

			const existing = best.get(entry.category.id)

			if (!existing || existing.confidence < confidence) {
				best.set(entry.category.id, {
					category: entry.category,
					matchedPhrase: entry.phrase,
					confidence,
					phraseSource: entry.phraseSource,
				})
			}
		}

		return [...best.values()].toSorted(
			(a, b) =>
				b.confidence - a.confidence || Number(b.phraseSource === "synonym") - Number(a.phraseSource === "synonym")
		)
	}

	/**
	 * Diacritic-insensitive matching is deliberately limited to locale-restricted synonyms.
	 *
	 * This lets `hopital` recover the French `hôpital` without turning every English
	 * taxonomy label into a globally fuzzy alias.
	 */
	function lookupPOICategoryLocaleNormalized(text: string, locale?: string): CategoryMatch[] {
		if (!locale) return []

		const lowered = text.trim().toLowerCase()
		const norm = foldDiacritics(lowered)

		if (!norm || byPhrase.has(lowered)) return []

		const entries = byFoldedPhrase.get(norm)

		if (!entries) return []

		const language = locale.split(/[-_]/)[0]!
		const best = new Map<string, CategoryMatch>()

		for (const entry of entries) {
			const exact = entry.locales.includes(locale)
			const languageMatch = entry.locales.some((candidate) => candidate.split(/[-_]/)[0] === language)

			if (!exact && !languageMatch) continue

			const confidence = exact ? 0.94 : 0.78
			const existing = best.get(entry.category.id)

			if (!existing || existing.confidence < confidence) {
				best.set(entry.category.id, {
					category: entry.category,
					matchedPhrase: entry.phrase,
					confidence,
					phraseSource: entry.phraseSource,
				})
			}
		}

		return [...best.values()].toSorted((a, b) => b.confidence - a.confidence)
	}

	/**
	 * One-edit recovery over the same locale-restricted phrase index.
	 *
	 * @returns a result only when the best edit distance maps to exactly one category.
	 * Ambiguity is an abstention.
	 * Short inputs are excluded because one edit is too permissive.
	 */
	function lookupPOICategoryTypo(text: string, locale?: string): CategoryMatch[] {
		const norm = text.trim().toLowerCase()

		if (!locale || norm.length < MIN_TYPO_LENGTH || byPhrase.has(norm)) return []

		const language = locale.split(/[-_]/)[0]!
		let bestDistance = 2
		const best = new Map<string, CategoryMatch>()

		const candidates = [norm.length - 1, norm.length, norm.length + 1]
			.flatMap((length) => byLength.get(length) ?? [])
			.toSorted((a, b) => a.position - b.position)

		for (const { phrase, entries } of candidates) {
			const distance = oneEditDistance(norm, phrase)

			if (distance > bestDistance) continue

			for (const entry of entries) {
				// Category ids and labels come from Overture's English taxonomy.
				// Localized synonyms declare their languages.
				if (!entry.locales && language !== "en") continue

				const allowed =
					!entry.locales || entry.locales.includes(locale) || entry.locales.some((l) => l.split(/[-_]/)[0] === language)

				if (!allowed) continue

				if (distance < bestDistance) {
					bestDistance = distance
					best.clear()
				}

				best.set(entry.category.id, {
					category: entry.category,
					matchedPhrase: entry.phrase,
					confidence: 0.82,
					phraseSource: entry.phraseSource,
				})
			}
		}

		return bestDistance === 1 && best.size === 1 ? [...best.values()] : []
	}

	/**
	 * Looks up a phrase recorded as ambiguous across multiple categories.
	 *
	 * Uses the same locale-scoping rules as {@link lookupPOICategory}: unrestricted
	 * or exact-locale hits score 1.0, language-only hits score 0.5.
	 */
	function lookupAmbiguousPOIPhrase(text: string, locale?: string): AmbiguousCategoryMatch | null {
		const norm = text.trim().toLowerCase()

		if (!norm) return null

		const entries = byAmbiguousPhrase.get(norm)

		if (!entries || !entries.length) return null

		const language = locale?.split(/[-_]/)[0]
		let best: AmbiguousCategoryMatch | null = null

		for (const entry of entries) {
			let confidence: number

			if (!entry.locales) {
				confidence = 1
			} else if (locale && entry.locales.includes(locale)) {
				confidence = 1
			} else if (language && entry.locales.some((l) => l.split(/[-_]/)[0] === language)) {
				confidence = 0.5
			} else {
				continue
			}

			if (!best || best.confidence < confidence) {
				best = {
					phrase: entry.phrase,
					categories: [...entry.categories],
					confidence,
					reason: entry.reason,
				}
			}
		}

		return best
	}

	/**
	 * Fetch a category by id.
	 */
	function getPOICategory(id: string): CategoryRecord | null {
		return byID.get(id) ?? null
	}

	/**
	 * Enumerate the full table (corpus synthesis, builders, docs).
	 */
	function getAllCategories(): ReadonlyArray<CategoryRecord> {
		return table.categories
	}

	/**
	 * True when the category's data exists only in ODbL sources, so answering needs a build-local layer.
	 */
	function requiresBuildLocalLayer(category: CategoryRecord): boolean {
		return category.source === "mailwoman-infra"
	}

	/**
	 * Resolve a canonical seed category id to the Overture `taxonomy.primary` leaf ids
	 * a built `poi.db` stores for it (the missing translation layer).
	 *
	 * @returns the category's `overtureCategories` when it declares a non-empty list,
	 * else `[seedID]` (identity, the default for seeds whose id already equals its Overture leaf).
	 * An unknown seed id resolves to `[]`, a clean miss that mirrors `getPOICategory`'s undefined.
	 */
	function resolveOvertureCategories(seedID: string): string[] {
		const category = byID.get(seedID)

		if (!category) return []

		return category.overtureCategories && category.overtureCategories.length
			? [...category.overtureCategories]
			: [category.id]
	}

	return {
		lookupPOICategory,
		lookupPOICategoryLocaleNormalized,
		lookupPOICategoryTypo,
		lookupAmbiguousPOIPhrase,
		getPOICategory,
		getAllCategories,
		requiresBuildLocalLayer,
		resolveOvertureCategories,
	}
}

function foldDiacritics(text: string): string {
	return text.normalize("NFD").replaceAll(/\p{M}/gu, "")
}
