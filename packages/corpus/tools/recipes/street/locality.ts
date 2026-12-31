// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `street-locality` recipe (`fragment-street-locality`) for street-only queries without a house number.
 *
 * Most address corpus rows include a house number, while most 2- and 3-segment rows without
 * a house number come from administrative gazetteers (`locality, region, country`).
 * Without street-only training rows, queries such as `Biraghigasse, Wien, Austria`,
 * `Liveoak Trail, Dothan, AL`, `Johar Boulevard, Islamabad, Pakistan`, and bare conjunction
 * streets (`Hammersmith and Fulham Road`, `Sheikh Jaber Al-Ahmad Al-Sabah Causeway`)
 * are mislabeled as `locality`, `dependent_locality`, or `venue`.
 *
 * This recipe admits only streets that state a recognized thoroughfare generic
 * (via the libpostal street-type lexicon, codex street-type tables, fused Germanic/Nordic
 * thoroughfare suffixes, or a numbered street form such as `Street 92` or `Road 4`),
 * so ambiguous place-like names stay excluded.
 *
 * Run: mailwoman corpus recipe street-locality --input <tuples.jsonl> --count N --seed S
 */

import { isGermanStreetToken } from "@mailwoman/codex/de/street-type"
import { isBritishStreetWord } from "@mailwoman/codex/gb/street-type"
import { streetTypeWordTestFor } from "@mailwoman/codex/labels/street/type"
import { isStreetSuffixToken } from "@mailwoman/codex/us/street/suffix"
import { mulberry32 as makeMulberry32 } from "@mailwoman/core/utils"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { defaultRecipeSource } from "@mailwoman/source-register/source-names"
import { OSM_LICENSE } from "@mailwoman/source-register/sources/osm"

import { alignAndWrite, type CorpusRecipe, readTuples, type RecipeOptions, recipeSourceID } from "#recipes/scaffold"
import { SourceRegister } from "#registers"
import { withTrailingCountry } from "#sdk/adapters/osm/adapter"
import { withConventionStreet } from "#sdk/adapters/street/convention"
import { loadStreetTypeLexicon, type StreetTypeLexicon, streetTypeOf } from "#tools/variety-sample"
import { type CanonicalRow, SurfaceOrigin } from "#types"

/**
 * Share of multi-word or conjunction streets emitted bare without a locality tail (#1750).
 */
const P_BARE_CONJUNCTION_STREET = 0.45
const P_BARE_GENERIC_STREET = 0.08

/**
 * Share of rows with a postcode that include it in the rendered line.
 */
const P_INCLUDE_POSTCODE = 0.35

/**
 * Minimum word count for a bare street without a conjunction.
 */
const MIN_BARE_STREET_WORDS = 2

const FUSED_THOROUGHFARE_SUFFIX =
	/(?:stra(?:ß|ss)e|gasse|allee|platz|chaussee|damm|ring|steg|steig|weg|straat|laan|gracht|plein|kade|dreef|gatan|vägen|gränd|torget|stigen|allén|veien|gata|plassen|vej|gade|allé|vænget|katu|tie|kuja|polku|raitti|väylä)$/iu

const NUMBERED_THOROUGHFARE =
	/^(?:street|st\.?|road|rd\.?|lane|ln\.?|avenue|ave\.?|highway|hwy\.?|route|rte\.?|gali|اسٹریٹ)\s+\d+[a-z]?$/iu

const CONJUNCTION_TOKEN = /\b(?:and|&|et|und|y|e|og|och|en)\b/iu

/**
 * Input tuple for {@link streetLocalityRecipe}.
 */
interface StreetLocalityTuple {
	street?: string | null
	locality?: string | null
	dependent_locality?: string | null
	region?: string | null
	postcode?: string | null
	postcode_placement?: "leading" | "after_locality" | "after_region" | null
	country?: string | null
	locale?: string | null
	sourceID?: string | null
}

type StreetLocalityForm = "street-locality" | "street-bare"

interface StreetLocalityRendering {
	raw: string
	components: CanonicalRow["components"]
	form: StreetLocalityForm
}

/**
 * Reports whether `street` includes an explicit thoroughfare generic or numbered-street form.
 */
function hasExplicitStreetGeneric(street: string, country: string, lexicon?: StreetTypeLexicon | null): boolean {
	const trimmed = street.trim()

	if (!trimmed) return false

	if (NUMBERED_THOROUGHFARE.test(trimmed)) return true

	if (lexicon && streetTypeOf(trimmed, lexicon) !== null) return true

	const words = trimmed
		.split(/\s+/u)
		.map((word) => word.replaceAll(/^[\p{P}\p{S}]+|[,;:]+$/gu, ""))
		.filter((word) => word.length > 0)

	if (!words.length) return false

	const first = words[0]!
	const last = words.at(-1)!
	const countryTest = streetTypeWordTestFor(country)

	if (countryTest(first) || countryTest(last)) return true

	if (isStreetSuffixToken(last) || isBritishStreetWord(last)) return true

	if (isGermanStreetToken(last) || FUSED_THOROUGHFARE_SUFFIX.test(last)) return true

	return false
}

function formatAdminTail(
	tuple: StreetLocalityTuple,
	components: CanonicalRow["components"],
	includePostcode: boolean
): string {
	const locality = tuple.locality?.trim() ?? ""
	const dependent = tuple.dependent_locality?.trim() ?? ""
	const region = tuple.region?.trim() ?? ""
	const postcode = includePostcode ? (tuple.postcode?.trim() ?? "") : ""
	const placement = tuple.postcode_placement ?? "leading"

	if (dependent) {
		components.dependent_locality = dependent
	}

	components.locality = locality

	if (region) {
		components.region = region
	}

	if (postcode) {
		components.postcode = postcode
	}

	const parts: string[] = []

	if (dependent) {
		parts.push(dependent)
	}

	if (postcode && placement === "leading") {
		parts.push(`${postcode} ${locality}`)

		if (region) {
			parts.push(region)
		}
	} else if (postcode && placement === "after_locality") {
		parts.push(`${locality} ${postcode}`)

		if (region) {
			parts.push(region)
		}
	} else if (postcode && placement === "after_region" && region) {
		parts.push(locality, `${region} ${postcode}`)
	} else {
		parts.push(locality)

		if (region) {
			parts.push(region)
		}

		if (postcode) {
			parts.push(postcode)
		}
	}

	return parts.join(", ")
}

/**
 * Render one street-only line (either `street, locality[, region]` or a bare street with a generic).
 */
function renderStreetLocalityRow(
	tuple: StreetLocalityTuple,
	random: () => number,
	lexicon?: StreetTypeLexicon | null,
	forcedForm?: StreetLocalityForm
): StreetLocalityRendering | null {
	const street = tuple.street?.trim() ?? ""
	const locality = tuple.locality?.trim() ?? ""
	const country = tuple.country?.trim().toUpperCase() ?? ""

	if (!street || !country) return null

	if (!hasExplicitStreetGeneric(street, country, lexicon)) return null

	const wordCount = street.split(/\s+/u).length
	const hasConjunction = CONJUNCTION_TOKEN.test(street)
	let form: StreetLocalityForm

	if (forcedForm) {
		form = forcedForm
	} else if (!locality) {
		if (wordCount < MIN_BARE_STREET_WORDS) return null

		form = "street-bare"
	} else if (hasConjunction && random() < P_BARE_CONJUNCTION_STREET) {
		form = "street-bare"
	} else if (wordCount >= MIN_BARE_STREET_WORDS && random() < P_BARE_GENERIC_STREET) {
		form = "street-bare"
	} else {
		form = "street-locality"
	}

	if (form === "street-bare") {
		const components = withConventionStreet({ street }, country)

		return { raw: street, components, form: "street-bare" }
	}

	if (!locality) return null

	const components: CanonicalRow["components"] = { street }
	const includePostcode = Boolean(tuple.postcode?.trim()) && random() < P_INCLUDE_POSTCODE
	const tail = formatAdminTail(tuple, components, includePostcode)
	const shaped = withConventionStreet(components, country)

	return { raw: `${street}, ${tail}`, components: shaped, form: "street-locality" }
}

const STREET_LOCALITY_SOURCE = defaultRecipeSource("synth-street-locality")

/**
 * Multilingual street-only recipe (`fragment-street-locality`) for `S8_street_no_hn` and `#1750`.
 */
export const streetLocalityRecipe: CorpusRecipe = {
	name: "street-locality",
	description:
		"Street-only queries without house numbers across countries (explicit street-type generics only): `<street>, <locality>[, <region>]` and bare conjunction/named streets",
	mode: "tuples",
	options: [
		{ flag: "--count", description: "Rows to emit (default: every eligible input tuple once)" },
		{ flag: "--input", description: "JSONL tuples with street, locality, country (and optional region, postcode)" },
	],
	async run(opts: RecipeOptions, write) {
		if (!opts.input) {
			throw new Error("street-locality: --input <tuples.jsonl> is required")
		}

		const random = makeMulberry32(opts.seed)
		const sourceName = opts.sourceName ?? STREET_LOCALITY_SOURCE
		const lexicons = new Map<string, StreetTypeLexicon>()
		const forms: Record<string, number> = {}
		let read = 0
		let emitted = 0
		let skipped = 0
		let quarantined = 0

		for await (const rawTuple of readTuples(opts.input)) {
			read++

			if (opts.count && emitted >= opts.count) break

			const tuple = rawTuple as StreetLocalityTuple
			const country = tuple.country?.trim().toUpperCase() ?? ""

			if (!country) {
				skipped++

				continue
			}

			let lexicon = lexicons.get(country)

			if (!lexicon) {
				lexicon = await loadStreetTypeLexicon(country)
				lexicons.set(country, lexicon)
			}

			const rendering = renderStreetLocalityRow(tuple, random, lexicon)

			if (!rendering) {
				skipped++

				continue
			}

			const locale = tuple.locale?.trim() || `und-${country}`
			const sourceID = recipeSourceID(sourceName, { country, raw: rendering.raw })

			const { raw, components: withCountry } =
				rendering.form === "street-bare"
					? { raw: rendering.raw, components: rendering.components }
					: withTrailingCountry(rendering.raw, rendering.components, country, sourceID)

			if (opts.golden) {
				write(stringifyJSON({ raw, components: withCountry, country, locale }))

				emitted++
				forms[rendering.form] = (forms[rendering.form] ?? 0) + 1

				continue
			}

			const ok = alignAndWrite(
				write,
				{
					raw,
					components: withCountry,
					country,
					locale,
					source: sourceName,
					source_id: sourceID,
					license: OSM_LICENSE,
				},
				`street-locality:${rendering.form}`,
				{
					register: SourceRegister.OpenStreetMap,
					surface: SurfaceOrigin.Composed,
					baseSourceID: tuple.sourceID ?? null,
				}
			)

			if (ok) {
				emitted++
				forms[rendering.form] = (forms[rendering.form] ?? 0) + 1
			} else {
				quarantined++
			}
		}

		console.error(
			`  street-locality: ${emitted} emitted (${Object.entries(forms)
				.map(([k, v]) => `${k} ${v}`)
				.join(", ")}), ${skipped} skipped, ${quarantined} quarantined of ${read} read`
		)

		return { read, emitted, skipped }
	},
}
