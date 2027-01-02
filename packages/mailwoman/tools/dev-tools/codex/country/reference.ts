// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Regenerates the committed Wikidata (`CC0-1.0`) country calling-code, currency,
 * and dependency table in `@mailwoman/registry/lib/artifacts/iso3166-1/reference.fixture.json`.
 */

import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { APIClient, pluckResponseData } from "@mailwoman/transport"

const ENDPOINT = "https://query.wikidata.org/sparql"

const DEFAULT_OUT = resolvePackagePath("@mailwoman/registry", "lib", "artifacts", "iso3166-1", "reference.fixture.json")

const SPARQL_QUERY = `
SELECT ?iso ?item ?callingCode ?currencyCode ?currencyLabel ?currencySymbol ?symbolLang ?isSovereign ?rank ?part WHERE {
  ?item p:P297 ?isoStmt .
  ?isoStmt ps:P297 ?iso .
  FILTER(STRLEN(?iso) = 2)
  FILTER NOT EXISTS { ?isoStmt pq:P582 ?isoEnd }
  FILTER NOT EXISTS { ?item wdt:P576 ?dissolved }
  OPTIONAL {
    ?item p:P474 ?ccStmt .
    ?ccStmt ps:P474 ?callingCode .
    FILTER NOT EXISTS { ?ccStmt pq:P582 ?ccEnd }
  }
  OPTIONAL {
    ?item p:P38 ?curStmt .
    ?curStmt ps:P38 ?currency .
    ?curStmt wikibase:rank ?rank .
    FILTER(?rank != wikibase:DeprecatedRank)
    FILTER NOT EXISTS { ?curStmt pq:P582 ?curEnd }
    OPTIONAL { ?curStmt pq:P518 ?part . }
    OPTIONAL { ?currency wdt:P498 ?currencyCode . }
    OPTIONAL {
      ?currency p:P5061 ?symStmt .
      ?symStmt ps:P5061 ?currencySymbol .
      ?symStmt wikibase:rank ?symRank .
      FILTER(?symRank != wikibase:DeprecatedRank)
      BIND(LANG(?currencySymbol) AS ?symbolLang)
    }
    OPTIONAL { ?currency rdfs:label ?currencyLabel . FILTER(LANG(?currencyLabel) = "en") }
  }
  BIND(EXISTS { ?item wdt:P31 wd:Q3624078 } AS ?isSovereign)
}
ORDER BY ?iso
`

interface SPARQLBinding {
	iso: { value: string }
	callingCode?: { value: string }
	currencyCode?: { value: string }
	currencyLabel?: { value: string }
	currencySymbol?: { value: string }
	symbolLang?: { value: string }
	isSovereign?: { value: string }
	rank?: { value: string }
	part?: { value: string }
}

interface CountryReferenceEntry {
	callingCode?: number
	currency?: { isoCode: string; name?: string; symbol?: string }
	dependency?: true
}

/**
 * Configures {@linkcode generateCountryReference}.
 */
export interface GenerateCountryReferenceOptions {
	/**
	 * Overrides the output path.
	 *
	 * @defaultValue `@mailwoman/registry`'s committed `reference.fixture.json`.
	 */
	out?: string
}

/**
 * Summarizes a {@linkcode generateCountryReference} run.
 */
export interface GenerateCountryReferenceSummary {
	countries: number
	outPath: string
}

/**
 * E.164 digit count of NANP area-code strings such as `1787` (`+1-787`) that collapse to zone `1`.
 */
const NANP_AREA_CODE_DIGIT_LENGTH = 4

/**
 * Maximum length of a terse English currency symbol (`$`, `£`, `US$`, `NT$`) preferred over long names.
 */
const SHORT_SYMBOL_MAX_LENGTH = 3

function normalizeCallingCode(raw: string | undefined): number | null {
	if (!raw) return null

	const cleaned = raw.trim().replace(/^\+/u, "")

	if (cleaned === "1" || cleaned.startsWith("1-") || cleaned.startsWith("1 ")) return 1

	const digits = cleaned.replaceAll(/\D/gu, "")

	if (!digits) return null

	// NANP 4-digit area-code numbers (+1-787, +1-939, +1-721, etc.) map to E.164 zone 1.
	if (digits.length === NANP_AREA_CODE_DIGIT_LENGTH && digits.startsWith("1")) return 1

	const parsed = Number(digits)

	return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function symbolScore(sym: string | null, lang: string): number {
	if (!sym) return -1

	if (sym === "$") return 100

	if (lang === "en" && sym.length <= SHORT_SYMBOL_MAX_LENGTH) return 80

	if (lang === "mul" || lang === "") return 75

	if (lang === "en") return 60

	return 10
}

function rankScore(rankURI: string | undefined): number {
	if (!rankURI) return 0

	if (rankURI.endsWith("#PreferredRank")) return 2

	if (rankURI.endsWith("#NormalRank")) return 1

	return 0
}

/**
 * Queries Wikidata (`CC0-1.0`) and regenerates `@mailwoman/registry`'s `reference.fixture.json`.
 */
export async function generateCountryReference(
	options: GenerateCountryReferenceOptions = {},
	report?: (line: string) => void
): Promise<GenerateCountryReferenceSummary> {
	const outPath = options.out ?? DEFAULT_OUT

	const payload = await new APIClient({ displayName: "wikidata-sparql", retry: true })
		.fetch<{ results: { bindings: SPARQLBinding[] } }>({
			url: `${ENDPOINT}?query=${encodeURIComponent(SPARQL_QUERY)}`,
			headers: { Accept: "application/sparql-results+json" },
		})
		.then(pluckResponseData)

	const byISO = new Map<
		string,
		{
			callingCodes: Set<number>
			currencies: Map<
				string,
				{ isoCode: string; name: string | null; symbol: string | null; score: number; sScore: number }
			>
			isSovereign: boolean
		}
	>()

	for (const row of payload.results.bindings) {
		const iso = row.iso.value.toUpperCase()

		if (!/^[A-Z]{2}$/u.test(iso)) continue

		let group = byISO.get(iso)

		if (!group) {
			group = { callingCodes: new Set(), currencies: new Map(), isSovereign: false }
			byISO.set(iso, group)
		}

		if (row.isSovereign?.value === "true") {
			group.isSovereign = true
		}

		const code = normalizeCallingCode(row.callingCode?.value)

		if (code != null) {
			group.callingCodes.add(code)
		}

		if (row.currencyCode?.value) {
			const isoCode = row.currencyCode.value
			const score = rankScore(row.rank?.value) * 10 + (row.part ? 0 : 5)
			const sym = row.currencySymbol?.value ?? null
			const sScore = symbolScore(sym, row.symbolLang?.value ?? "")
			const existing = group.currencies.get(isoCode)

			if (!existing) {
				group.currencies.set(isoCode, {
					isoCode,
					name: row.currencyLabel?.value ?? null,
					symbol: sym,
					score,
					sScore,
				})
			} else {
				if (score > existing.score) {
					existing.score = score
				}

				if (!existing.name && row.currencyLabel?.value) {
					existing.name = row.currencyLabel.value
				}

				if (sScore > existing.sScore) {
					existing.symbol = sym
					existing.sScore = sScore
				}
			}
		}
	}

	const rows: Record<string, CountryReferenceEntry> = {}

	for (const iso of [...byISO.keys()].toSorted()) {
		const group = byISO.get(iso)!
		const entry: CountryReferenceEntry = {}

		if (group.callingCodes.size) {
			entry.callingCode = [...group.callingCodes].toSorted((a, b) => a - b)[0]
		}

		if (group.currencies.size) {
			const best = [...group.currencies.values()].toSorted(
				(a, b) => b.score - a.score || a.isoCode.localeCompare(b.isoCode)
			)[0]!

			entry.currency = {
				isoCode: best.isoCode,
				...(best.name ? { name: best.name } : {}),
				...(best.symbol ? { symbol: best.symbol } : {}),
			}
		}

		if (!group.isSovereign) {
			entry.dependency = true
		}

		rows[iso] = entry
	}

	await writeLocalJSONFile(rows, outPath)
	report?.(`wrote ${Object.keys(rows).length} Wikidata country reference entries to ${outPath}`)

	return { countries: Object.keys(rows).length, outPath }
}
