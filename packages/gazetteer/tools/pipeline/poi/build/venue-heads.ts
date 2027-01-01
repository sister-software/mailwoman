// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds `@mailwoman/poi-taxonomy/data/venue-heads.json` from three name
 *   populations per country: venue names from an Overture places names file,
 *   place names from the Who's On First candidate database with postal codes excluded,
 *   and street spans from the train split of a corpus manifest.
 *
 *   Names are split on whitespace and each word is normalized with `normalizeFSTToken`,
 *   the form the decoder's word groups use, so a table key matches the word the prior reads.
 *
 *   A head's bias is the natural log of its venue rate over the higher of its place rate and street rate.
 *   Each rate adds half a name to its count, so a head absent from a population has a finite rate.
 *
 *   A head that's the complete name of an admin place in the country is excluded,
 *   because a city name ends venue names such as `Hotel Adlon Berlin` without marking them.
 *   The exclusion reads the candidate database's admin names, every language's name
 *   for each admin place in the Who's On First admin database together with its
 *   abbreviations, and the country's names in every ICU locale, so `Deutschland`,
 *   `Bayern`, `NSW` and `DC` are excluded with `Germany`, `Bavaria`, `New South Wales`
 *   and `Washington` for every country the admin database covers.
 *
 *   A suffix is counted from the last word of every name, with admin words left out,
 *   and it needs several distinct words ending in it: a suffix that ends one word only is
 *   that word rather than a morpheme, so `ondon` is `London` and `galerie` is a head.
 */

import { countryDisplayNames } from "@mailwoman/codex/country/display-names"
import { officialLanguagesAlpha3 } from "@mailwoman/codex/country/region-languages"
import { compareByCodePoint } from "@mailwoman/core/strings/compare"
import { baseManifestFiles } from "@mailwoman/corpus/overlay/manifest"
import { normalizeFSTToken } from "@mailwoman/neural/prior/fst"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import type {
	VenueHeadBiases,
	VenueHeadCountry,
	VenueHeadEntries,
	VenueHeadPosition,
	VenueHeadTable,
} from "@mailwoman/poi-taxonomy/venue-heads"
import { isSpacelessScriptWord } from "@mailwoman/poi-taxonomy/venue-heads"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"

/**
 * The minimum number of distinct venue names in which a head must appear before it gets an entry.
 */
export const MIN_SUPPORT = 30

/**
 * The minimum bias of an entry.
 *
 * A head below twice its comparison rate adds less than `ln 2` logits
 * and is omitted to keep the packaged table small.
 */
export const MIN_BIAS = Math.LN2

/**
 * The minimum number of distinct venue names that a country needs for its own entries.
 *
 * A smaller country contributes to its language aggregates only.
 */
export const MIN_COUNTRY_VENUE_NAMES = 10_000

/**
 * A suffix entry that differs from the next shorter kept suffix by less than this number of logits
 * is dropped, because the runtime falls back to that shorter suffix with nearly the same bias.
 */
export const SUFFIX_PRUNE_DELTA = 0.5

/**
 * The minimum number of distinct last words that must end in a suffix before it gets an entry.
 *
 * A suffix that ends fewer words is a fragment of those words rather than a morpheme.
 */
export const MIN_SUFFIX_STEMS = 3

const MAX_SUFFIX_LENGTH = 8
const MIN_ALPHABETIC_SUFFIX_LENGTH = 4

/**
 * The placetypes whose single-word names are excluded as first-word
 * and last-word heads, whatever their population.
 *
 * A venue name may put its town's name at either end (`Croydon Dental Practice`, `Hotel Adlon London`),
 * and in a large city those venues outnumber the place names ending in the city's name,
 * so without the exclusion the rates would admit `london` as a head.
 * Who's On First leaves population and importance empty on most localities, so neither
 * field can tell a town from a hamlet, and a hamlet called `Palace` removes that word too.
 *
 * A head word that's also a place name is then left to the model rather than the prior.
 */
const ADMIN_PLACETYPES = [
	"country",
	"region",
	"macroregion",
	"county",
	"macrocounty",
	"locality",
	"localadmin",
	"borough",
]

/**
 * Splits a name on whitespace into `normalizeFSTToken` words, dropping words
 * that normalize to the empty string.
 */
export function nameWords(name: string): string[] {
	return name
		.split(/\s+/u)
		.map(normalizeFSTToken)
		.filter((w) => w !== "")
}

/**
 * Returns the suffixes of `word` that the table counts: shorter than the word, at most eight characters,
 * and at least four characters unless the suffix is written in a script without spaces between words.
 */
export function wordSuffixes(word: string): string[] {
	const characters = [...word]
	const out: string[] = []

	for (let length = 1; length < characters.length && length <= MAX_SUFFIX_LENGTH; length++) {
		const suffix = characters.slice(-length).join("")

		if (length >= MIN_ALPHABETIC_SUFFIX_LENGTH || isSpacelessScriptWord(suffix)) {
			out.push(suffix)
		}
	}

	return out
}

/**
 * Head counts for one population of one country.
 *
 * `first` and `last` count names of two or more words.
 * `lastWords` counts the last word of every name, single-word names included,
 * and is the source of the suffix counts.
 *
 * `words` counts the names that contain a word at any position, once per name, and is the
 * comparison rate for a first-word or last-word head: a word that's common anywhere in
 * place names, such as `on` in `Walton on the Naze`, is weak evidence wherever it sits.
 */
export class HeadCounts {
	names = 0
	readonly first = new Map<string, number>()
	readonly last = new Map<string, number>()
	readonly lastWords = new Map<string, number>()
	readonly words = new Map<string, number>()

	/**
	 * Counts one name at each position.
	 */
	add(name: string): void {
		const words = nameWords(name)

		if (!words.length) return

		this.names++
		const lastWord = words.at(-1)!

		if (words.length >= 2) {
			increment(this.first, words[0]!)
			increment(this.last, lastWord)
		}

		increment(this.lastWords, lastWord)

		for (const word of new Set(words)) {
			increment(this.words, word)
		}
	}
}

function increment(map: Map<string, number>, key: string): void {
	map.set(key, (map.get(key) ?? 0) + 1)
}

/**
 * A suffix's name count and the number of distinct words that end in it.
 */
export interface SuffixCount {
	count: number
	stems: number
}

/**
 * Sums last-word counts into suffix counts, skipping the words in `excluded`.
 */
export function suffixCounts(
	lastWords: ReadonlyMap<string, number>,
	excluded?: ReadonlySet<string>
): Map<string, SuffixCount> {
	const out = new Map<string, SuffixCount>()

	for (const [word, count] of lastWords) {
		if (excluded?.has(word)) continue

		for (const suffix of wordSuffixes(word)) {
			const entry = out.get(suffix) ?? { count: 0, stems: 0 }
			entry.count += count

			entry.stems++
			out.set(suffix, entry)
		}
	}

	return out
}

/**
 * Returns the single-word names of a country held by the codex: the country's name in every ICU locale.
 *
 * Subdivision names and codes come from the admin database.
 * That database covers every country.
 */
export function codexAdminWords(country: string): Set<string> {
	const words = new Set<string>()

	for (const name of countryDisplayNames(country)) {
		const parts = nameWords(name)

		if (parts.length === 1) {
			words.add(parts[0]!)
		}
	}

	return words
}

/**
 * The three populations of one country, and its admin place names written as one word.
 */
export interface CountryCounts {
	venue: HeadCounts
	place: HeadCounts
	street: HeadCounts
	adminWords: Set<string>
}

function rate(count: number, names: number): number {
	return (count + 0.5) / (names + 0.5)
}

const POSITIONS = ["first", "last", "suffix"] as const satisfies readonly VenueHeadPosition[]
const WORD_POSITIONS = ["first", "last"] as const satisfies readonly VenueHeadPosition[]

/**
 * Whether a head is a word of a spaced script with one character, an initial
 * or an article rather than a head.
 */
function isSingleLetter(head: string): boolean {
	return [...head].length === 1 && !isSpacelessScriptWord(head)
}

/**
 * Scores one country's heads.
 *
 * A head needs {@link MIN_SUPPORT} venue names and a bias of at least {@link MIN_BIAS}.
 * A first-word or last-word head is compared with the word's rate at any
 * position in place names and street names.
 *
 * An admin place name is excluded at those positions and contributes no suffix.
 * A suffix needs {@link MIN_SUFFIX_STEMS} distinct venue last words, and in a
 * spaced script it must itself end {@link MIN_SUPPORT} venue names as a whole word,
 * so `galerie` is a suffix and `ções` is an inflection.
 */
export function scoreVenueCountry(counts: CountryCounts): VenueHeadEntries {
	const entries: VenueHeadEntries = { first: {}, last: {}, suffix: {} }

	const score = (venueCount: number, placeCount: number, streetCount: number): number | null => {
		const venueRate = rate(venueCount, counts.venue.names)
		const placeRate = rate(placeCount, counts.place.names)
		const streetRate = counts.street.names ? rate(streetCount, counts.street.names) : 0
		const bias = Math.log(venueRate / Math.max(placeRate, streetRate))

		return bias >= MIN_BIAS ? round(bias) : null
	}

	for (const position of WORD_POSITIONS) {
		for (const [head, venueCount] of counts.venue[position]) {
			if (venueCount < MIN_SUPPORT || counts.adminWords.has(head) || isSingleLetter(head)) continue

			const bias = score(venueCount, counts.place.words.get(head) ?? 0, counts.street.words.get(head) ?? 0)

			if (bias !== null) {
				entries[position][head] = bias
			}
		}
	}

	const placeSuffixes = suffixCounts(counts.place.lastWords)
	const streetSuffixes = suffixCounts(counts.street.lastWords)

	for (const [suffix, { count, stems }] of suffixCounts(counts.venue.lastWords, counts.adminWords)) {
		if (count < MIN_SUPPORT || stems < MIN_SUFFIX_STEMS) continue

		if (!isSpacelessScriptWord(suffix) && (counts.venue.lastWords.get(suffix) ?? 0) < MIN_SUPPORT) continue

		const bias = score(count, placeSuffixes.get(suffix)?.count ?? 0, streetSuffixes.get(suffix)?.count ?? 0)

		if (bias !== null) {
			entries.suffix[suffix] = bias
		}
	}

	entries.suffix = pruneSuffixes(entries.suffix)

	return entries
}

/**
 * Drops a suffix whose bias is within {@link SUFFIX_PRUNE_DELTA} of the next
 * shorter kept suffix it ends with.
 */
export function pruneSuffixes(suffixes: VenueHeadBiases): VenueHeadBiases {
	const byLength = Object.keys(suffixes).toSorted((a, b) => [...a].length - [...b].length || compareByCodePoint(a, b))
	const kept: VenueHeadBiases = {}

	for (const suffix of byLength) {
		const characters = [...suffix]
		let shorter: number | undefined

		for (let start = 1; start < characters.length && !shorter; start++) {
			shorter = kept[characters.slice(start).join("")]
		}

		if (!shorter || Math.abs(suffixes[suffix]! - shorter) >= SUFFIX_PRUNE_DELTA) {
			kept[suffix] = suffixes[suffix]!
		}
	}

	return kept
}

/**
 * The fewest member countries whose tables must list a head before it enters a language aggregate.
 *
 * A head that only one or two country tables list belongs to those countries' own tables.
 */
export const MIN_LANGUAGE_CARRIERS = 3

/**
 * Averages country entries into one language aggregate over the countries whose tables list each head.
 *
 * A country without a head is left out of that head's mean.
 * Most of a language's countries have too few venue names to score any head,
 * so counting them as zero would erase nearly every head.
 *
 * Heads with fewer carriers than {@link MIN_LANGUAGE_CARRIERS}, or than the language's
 * scoring countries when it has fewer, and means below {@link MIN_BIAS} are omitted.
 */
export function aggregateLanguage(members: readonly VenueHeadEntries[]): VenueHeadEntries {
	const out: VenueHeadEntries = { first: {}, last: {}, suffix: {} }

	for (const position of POSITIONS) {
		const sums = new Map<string, { total: number; carriers: number }>()

		for (const member of members) {
			for (const [head, bias] of Object.entries(member[position])) {
				const entry = sums.get(head) ?? { total: 0, carriers: 0 }

				entry.total += bias
				entry.carriers += 1
				sums.set(head, entry)
			}
		}

		// A language with fewer scoring countries than the minimum requires every one of them,
		// so a language one country speaks keeps that country's heads.
		const scoring = members.filter((member) => Object.keys(member[position]).length > 0).length
		const required = Math.min(MIN_LANGUAGE_CARRIERS, scoring)

		for (const [head, { total, carriers }] of sums) {
			if (carriers < required) continue

			const mean = total / carriers

			if (mean >= MIN_BIAS) {
				out[position][head] = round(mean)
			}
		}
	}

	out.suffix = pruneSuffixes(out.suffix)

	return out
}

function round(value: number): number {
	return Math.round(value * 100) / 100
}

function sorted(biases: VenueHeadBiases): VenueHeadBiases {
	return Object.fromEntries(Object.entries(biases).toSorted(([a], [b]) => compareByCodePoint(a, b)))
}

function sortedEntries<T extends VenueHeadEntries>(entries: T): T {
	return { ...entries, first: sorted(entries.first), last: sorted(entries.last), suffix: sorted(entries.suffix) }
}

/**
 * Inputs to {@link buildVenueHeadTable}.
 */
export interface BuildVenueHeadOptions {
	/**
	 * An Overture place-names Parquet file with `name` and `country` columns.
	 */
	venueNames: string
	/**
	 * The Who's On First candidate database.
	 */
	candidateDB: string
	/**
	 * The Who's On First admin database, read for every language's name of each admin
	 * place (`names`) and the abbreviations (`place_abbr`), so a region's endonyms
	 * and codes are excluded as heads in every country.
	 */
	adminDB: string
	/**
	 * A corpus `MANIFEST.json` whose train files supply street spans.
	 */
	corpusManifest: string
	/**
	 * Rewrites a manifest file path to a local path.
	 */
	filePath?: (path: string) => string
	/**
	 * Output path.
	 * Defaults to the package's `data/venue-heads.json`.
	 */
	out?: string
	onProgress?: (line: string) => void
	/**
	 * Receives each country's counts beside its scored entries, for inspection of what the floors refused.
	 */
	onCountryScored?: (country: string, counts: CountryCounts, scored: VenueHeadEntries) => void
}

/**
 * Counts the three populations, scores each country, aggregates languages and writes the table.
 */
export async function buildVenueHeadTable(
	opts: BuildVenueHeadOptions
): Promise<{ path: string; table: VenueHeadTable }> {
	const progress = opts.onProgress ?? (() => {})
	const { DuckDBInstance } = await import("@duckdb/node-api")
	const db = await (await DuckDBInstance.create()).connect()

	for (const statement of ["INSTALL sqlite; LOAD sqlite;", "SET threads=8;", "SET memory_limit='16GB';"]) {
		await db.run(statement)
	}

	await db.run(`ATTACH '${opts.candidateDB}' AS wof (TYPE sqlite, READ_ONLY)`)
	const counts = new Map<string, CountryCounts>()

	const countryCounts = (country: string): CountryCounts => {
		let entry = counts.get(country)

		if (!entry) {
			entry = { venue: new HeadCounts(), place: new HeadCounts(), street: new HeadCounts(), adminWords: new Set() }
			counts.set(country, entry)
		}

		return entry
	}

	const stream = async (label: string, sql: string, visit: (row: Record<string, unknown>) => void): Promise<void> => {
		const result = await db.stream(sql)
		const columns = result.columnNames()
		let rows = 0

		for (let chunk = await result.fetchChunk(); chunk && chunk.rowCount > 0; chunk = await result.fetchChunk()) {
			for (const row of chunk.getRowObjects(columns)) {
				visit(row as Record<string, unknown>)

				rows++
			}
		}

		progress(`${label}: ${rows.toLocaleString()} distinct names`)
	}

	const adminList = ADMIN_PLACETYPES.map((p) => `'${p}'`).join(",")
	const placeFilter = `p.placetype <> 'postalcode' AND k.name IS NOT NULL`

	const placeJoin = `FROM wof.candidate k
		JOIN wof.country_codes c ON c.id = k.country_id
		JOIN wof.placetype_codes p ON p.id = k.placetype_id`

	await stream(
		"admin",
		`SELECT DISTINCT c.code AS country, k.name AS name ${placeJoin} WHERE ${placeFilter} AND p.placetype IN (${adminList})`,
		(row) => {
			const words = nameWords(String(row.name))

			if (words.length === 1) {
				countryCounts(String(row.country)).adminWords.add(words[0]!)
			}
		}
	)

	await db.run(`ATTACH '${opts.adminDB}' AS admin (TYPE sqlite, READ_ONLY)`)

	const addAdminWord = (row: Record<string, unknown>): void => {
		const words = nameWords(String(row.name))

		if (words.length === 1) {
			countryCounts(String(row.country)).adminWords.add(words[0]!)
		}
	}

	// Every language's name for an admin place, so an endonym or a translation such
	// as `Bayern` or `Baviera` is excluded as the primary name is.
	await stream(
		"admin names in every language",
		`SELECT DISTINCT country, name FROM admin.names WHERE placetype IN (${adminList}) AND name IS NOT NULL AND country IS NOT NULL`,
		addAdminWord
	)

	await stream(
		"admin abbreviations",
		`SELECT DISTINCT s.country AS country, a.abbr AS name FROM admin.place_abbr a JOIN admin.spr s ON s.id = a.id WHERE s.country IS NOT NULL`,
		addAdminWord
	)

	await stream(
		"place",
		`SELECT DISTINCT c.code AS country, k.name AS name ${placeJoin} WHERE ${placeFilter}`,
		(row) => {
			const country = countryCounts(String(row.country))
			country.place.add(String(row.name))
		}
	)

	await stream(
		"venue",
		`SELECT DISTINCT country, name FROM read_parquet('${opts.venueNames}') WHERE length(country) = 2 AND name IS NOT NULL`,
		(row) => {
			const country = countryCounts(String(row.country))
			country.venue.add(String(row.name))
		}
	)

	const manifest = parseJSONStrict<{ files: { split: string; path: string }[] }>(
		await readLocalTextFile(opts.corpusManifest)
	)

	const filePath = opts.filePath ?? ((path: string) => path)

	const files = baseManifestFiles<(typeof manifest)["files"][number]>(manifest)
		.filter((s) => s.split === "train")
		.map((s) => `'${filePath(s.path)}'`)

	// Span offsets count UTF-16 code units and DuckDB's substring counts code points.
	// The two agree on every row without a character outside the Basic Multilingual
	// Plane, so those rows are skipped.
	// The table ships in a published package, so rows under ODbL or naming OpenStreetMap
	// in their license, and rows with no recorded license, contribute no street names.
	await stream(
		"street",
		`SELECT DISTINCT country, substring(raw, s + 1, e - s) AS name FROM (
			SELECT country, raw, unnest(span_tags) AS tag, unnest(span_starts) AS s, unnest(span_ends) AS e
			FROM read_parquet([${files.join(",")}], union_by_name = true)
			WHERE NOT regexp_matches(raw, '[\\x{10000}-\\x{10FFFF}]')
				AND license IS NOT NULL
				AND NOT regexp_matches(license, 'odbl|openstreetmap', 'i')
		) WHERE tag = 'street'`,
		(row) => {
			const country = countryCounts(String(row.country))
			country.street.add(String(row.name))
		}
	)

	db.closeSync()

	const countries: Record<string, VenueHeadCountry> = {}
	const countryLanguages: Record<string, string[]> = {}
	const languageMembers = new Map<string, VenueHeadEntries[]>()

	for (const [country, entry] of [...counts].toSorted(([a], [b]) => compareByCodePoint(a, b))) {
		if (!entry.venue.names) continue
		const languages = [...officialLanguagesAlpha3(country)]
		countryLanguages[country] = languages

		for (const word of codexAdminWords(country)) {
			entry.adminWords.add(word)
		}

		const scored = scoreVenueCountry(entry)
		opts.onCountryScored?.(country, entry, scored)

		for (const language of languages) {
			const members = languageMembers.get(language) ?? []
			members.push(scored)
			languageMembers.set(language, members)
		}

		if (entry.venue.names >= MIN_COUNTRY_VENUE_NAMES) {
			countries[country] = {
				names: { venue: entry.venue.names, place: entry.place.names, street: entry.street.names },
				...sortedEntries(scored),
			}
		}
	}

	const languages: Record<string, VenueHeadEntries> = {}

	for (const [language, members] of [...languageMembers].toSorted(([a], [b]) => compareByCodePoint(a, b))) {
		languages[language] = sortedEntries(aggregateLanguage(members))
	}

	const table: VenueHeadTable = {
		version: 1,
		provenance: {
			venueSource: opts.venueNames,
			placeSource: opts.candidateDB,
			adminSource: opts.adminDB,
			streetSource: opts.corpusManifest,
			minSupport: MIN_SUPPORT,
			minSuffixStems: MIN_SUFFIX_STEMS,
			minBias: round(MIN_BIAS),
			minCountryVenueNames: MIN_COUNTRY_VENUE_NAMES,
		},
		countries,
		languages,
		countryLanguages,
	}

	const path = opts.out ?? resolvePackagePath("@mailwoman/poi-taxonomy", "data", "venue-heads.json")
	await writeLocalJSONFile(table, path)

	return { path, table }
}
