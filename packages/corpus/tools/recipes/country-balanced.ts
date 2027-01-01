// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds country-label training rows from OpenAddresses tuples and codex country names.
 *
 *   The mix includes rows with no country and contrasts between country names and US place names.
 *   `--golden` reads held-out sources.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import { COUNTRY_SURFACE_FORMS, CountryNames, countryRenderForms } from "@mailwoman/codex/country"
import { sample } from "@mailwoman/core/math/random"
import { mulberry32 as makeMulberry32 } from "@mailwoman/core/utils"
import { isPresent } from "@mailwoman/core/values/objects"
import { currentSourcePath } from "@mailwoman/platform-node/data-root"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { defaultRecipeSource } from "@mailwoman/source-register/source-names"
import type { PathBuilderLike } from "path-ts"

import { stableSourceID } from "#adapters/source-id"
import { readOATuples, requireRegister, type CorpusRecipe } from "#recipes/scaffold"
import { usAbbrevRegions, type USAbbrevRegion } from "#tools/us/abbrev/regions"
import { US_SKELETON_EVAL_SOURCE, US_SKELETON_TRAIN_SOURCES } from "#tools/us/recipes/skeleton-sources"
import { SurfaceOrigin } from "#types"
import type { CanonicalRow } from "#types"
import { alignRow } from "#utils"

// Country names are drawn without regard to the address's own country.
const COUNTRY_FORM_POOL = (() => {
	// `surface` holds curated endonyms and abbreviations, without the two-letter codes.
	// `names` holds canonical English names.
	const surface = Object.keys(COUNTRY_SURFACE_FORMS).flatMap((iso2) => countryRenderForms(iso2))
	const names = [...CountryNames]

	return { surface, names }
})()

/**
 * The share of address rows rendered with no country.
 */
const COUNTRY_ABSENT_PROB = 0.3

/**
 * One OA-layout archive and how to render its rows.
 */
interface CountrySource {
	zip: PathBuilderLike
	csv: string
	iso2: string
	region: string
	order: string
	/**
	 * The register the archive's rows come from, when it differs from the invocation's `--register`.
	 */
	register?: string
}

/**
 * The training sources, in two groups that {@linkcode readSourcePool} gives equal halves of the read budget.
 *
 * The first group is the shared US skeletons.
 * They take the half that the four OpenAddresses US state files held before `us/il/cook` was withdrawn.
 *
 * The number of US files therefore leaves the pool's country mix unchanged.
 */
const SOURCE_GROUPS: readonly (readonly CountrySource[])[] = [
	US_SKELETON_TRAIN_SOURCES.map(({ zip, csv, region, register }) => ({
		zip,
		csv,
		iso2: "US",
		region,
		order: "us",
		register,
	})),
	[
		{
			zip: currentSourcePath("openaddresses", "de__sn__statewide.zip"),
			csv: "de/sn/statewide.csv",
			iso2: "DE",
			region: "",
			order: "eu",
		},
		{
			zip: currentSourcePath("openaddresses", "fr__countrywide.zip"),
			csv: "fr/countrywide.csv",
			iso2: "FR",
			region: "",
			order: "fr",
		},
		{
			zip: currentSourcePath("openaddresses", "it__countrywide.zip"),
			csv: "it/countrywide.csv",
			iso2: "IT",
			region: "",
			order: "eu",
		},
		{
			zip: currentSourcePath("openaddresses", "nl__countrywide.zip"),
			csv: "nl/countrywide.csv",
			iso2: "NL",
			region: "",
			order: "eu",
		},
	],
]

/**
 * The held-out sources that `--golden` reads, one per group.
 */
const EVAL_SOURCE_GROUPS: readonly (readonly CountrySource[])[] = [
	[
		{
			zip: US_SKELETON_EVAL_SOURCE.zip,
			csv: US_SKELETON_EVAL_SOURCE.csv,
			iso2: "US",
			region: US_SKELETON_EVAL_SOURCE.region,
			order: "us",
		},
	],
	[
		{
			zip: currentSourcePath("openaddresses", "de__berlin.zip"),
			csv: "de/berlin.csv",
			iso2: "DE",
			region: "",
			order: "eu",
		},
	],
]

/**
 * An address tuple with its source country and rendering order.
 */
interface CountryTuple {
	house_number: string
	street: string
	locality: string
	region: string
	postcode: string
	iso2: string
	order: string
	register?: string
}

/**
 * Reads up to `limit` tuples from one source archive.
 */
async function readCountryTuples(source: CountrySource, limit: number): Promise<CountryTuple[]> {
	return readOATuples(source, {
		limit,
		extra: (fields, row) => ({
			...fields,
			region: row.region || source.region,
			iso2: source.iso2,
			order: source.order,
			...(source.register ? { register: source.register } : {}),
		}),
	})
}

/**
 * Reads three times the target from the tuple pool to produce `count` rows.
 * The extra rows leave room for skipped rows.
 *
 * Each group takes an equal share of that read, split evenly between its sources.
 */
async function readSourcePool(groups: readonly (readonly CountrySource[])[], count: number): Promise<CountryTuple[]> {
	const pool: CountryTuple[] = []

	for (const group of groups) {
		const perSource = Math.ceil((count * 3) / groups.length / group.length)

		for (const s of group) {
			const t = await readCountryTuples(s, perSource)

			console.error(`  ${s.csv} (${s.iso2}): ${t.length} tuples`)

			for (const x of t) {
				pool.push(x)
			}
		}
	}

	return pool
}

// The share of country draws taken from the curated surface forms instead of canonical names.
const SURFACE_FORM_SHARE = 0.6

/**
 * Picks a country name, or returns `null` for a row with no country.
 */
function pickCountry(random: () => number): string | null {
	if (random() < COUNTRY_ABSENT_PROB) return null
	const pool = random() < SURFACE_FORM_SHARE ? COUNTRY_FORM_POOL.surface : COUNTRY_FORM_POOL.names

	return sample(pool, random)
}

// A draw below `FULL_CUTOFF` selects the comma form.
// A draw below `FULL_NEWLINE_CUTOFF` selects the newline form.
// A higher draw selects the bare form without region or postcode.
const FULL_CUTOFF = 0.8
const FULL_NEWLINE_CUTOFF = 0.92

/**
 * Renders an address in its source order, followed by the country when one is given.
 */
function renderCountry(
	random: () => number,
	t: CountryTuple,
	country: string | null
): { fmt: string; raw: string; components: Partial<Record<ComponentTag, string>> } {
	const { house_number: hn, street, locality: loc, region: reg, postcode: pc, order } = t
	const components: Partial<Record<ComponentTag, string>> = { house_number: hn, street, locality: loc }

	if (reg) {
		components.region = reg
	}

	if (pc) {
		components.postcode = pc
	}

	let body: string

	if (order === "us") {
		const regPc = [reg, pc].filter(isPresent).join(" ")
		body = `${hn} ${street}, ${loc}${regPc ? ", " + regPc : ""}`
	} else if (order === "fr") {
		// France uses number, street, postcode, locality.
		body = `${hn} ${street}, ${[pc, loc].filter(isPresent).join(" ")}`
	} else {
		// Germany, Italy and the Netherlands use street, number, postcode, locality.
		const pcCity = [pc, loc].filter(isPresent).join(" ")
		body = `${street} ${hn}, ${pcCity}`
	}

	if (!country) {
		return { fmt: "negative", raw: body, components }
	}

	const withC: Partial<Record<ComponentTag, string>> = { ...components, country }
	const r = random()

	if (r < FULL_CUTOFF) return { fmt: "full", raw: `${body}, ${country}`, components: withC }

	if (r < FULL_NEWLINE_CUTOFF) return { fmt: "full-nl", raw: `${body}\n${country}`, components: withC }
	const bareBody = order === "us" || order === "fr" ? `${hn} ${street}, ${loc}` : `${street} ${hn}, ${loc}`

	return {
		fmt: "bare",
		raw: `${bareBody}, ${country}`,
		components: { house_number: hn, street, locality: loc, country },
	}
}

// A name shared by a country and a US state or locality.
interface Homograph {
	surface: string
	iso2: string
	cities: readonly string[]
	us: { role: "region" | "locality"; locality: string; region: string; postcodes: readonly string[] }
}

const HOMOGRAPHS: readonly Homograph[] = [
	{
		surface: "Georgia",
		iso2: "GE",
		cities: ["Tbilisi", "Batumi", "Kutaisi", "Rustavi"],
		us: { role: "region", locality: "Atlanta", region: "Georgia", postcodes: ["30309", "31401", "30601", "31201"] },
	},
	{
		surface: "Jordan",
		iso2: "JO",
		cities: ["Amman", "Irbid", "Zarqa", "Aqaba"],
		us: { role: "locality", locality: "Jordan", region: "MN", postcodes: ["55352"] },
	},
	{
		surface: "Lebanon",
		iso2: "LB",
		cities: ["Beirut", "Tripoli", "Sidon", "Byblos"],
		us: { role: "locality", locality: "Lebanon", region: "TN", postcodes: ["37087", "03766", "17042", "45036"] },
	},
	{
		surface: "Mexico",
		iso2: "MX",
		cities: ["Guadalajara", "Monterrey", "Puebla", "Oaxaca"],
		us: { role: "locality", locality: "Mexico", region: "MO", postcodes: ["65265"] },
	},
	{
		surface: "Peru",
		iso2: "PE",
		cities: ["Cusco", "Arequipa", "Trujillo", "Iquitos"],
		us: { role: "locality", locality: "Peru", region: "IL", postcodes: ["61354", "46970"] },
	},
	{
		surface: "Turkey",
		iso2: "TR",
		cities: ["Ankara", "Izmir", "Bursa", "Antalya"],
		us: { role: "locality", locality: "Turkey", region: "TX", postcodes: ["79261", "28393"] },
	},
]

/**
 * US street names for the US side of the contrasts.
 *
 * They're American English vocabulary, so no row in another country takes one.
 */
const STREET_POOL: readonly string[] = [
	"Main Street",
	"Oak Avenue",
	"Park Road",
	"Elm Street",
	"Hill Road",
	"Market Street",
	"Church Street",
	"King Street",
	"2nd Avenue",
	"Maple Drive",
]

const houseNo = (random: () => number): string => String(1 + Math.floor(random() * 998))

// The share of US-reading homograph rows that include a street address.
const HOMOGRAPH_WITH_STREET_SHARE = 0.6

/**
 * Renders a homograph as either the country or the US place, with the matching country code.
 *
 * The country reading writes the city and the country only.
 * The recipe holds no street of Tbilisi, Amman or Beirut.
 *
 * A US street name in front of one (`289 Main Street, Rustavi, Georgia`) writes
 * an address no such country has.
 * The US reading writes the bare form on the share without a street.
 * A street then isn't what tells the two readings apart.
 */
function renderHomograph(random: () => number): {
	fmt: string
	raw: string
	components: Partial<Record<ComponentTag, string>>
	iso2: string
} {
	const h = sample(HOMOGRAPHS, random)

	if (random() < 0.5) {
		const city = sample(h.cities, random)

		return {
			fmt: "homograph-country",
			raw: `${city}, ${h.surface}`,
			components: { locality: city, country: h.surface },
			iso2: h.iso2,
		}
	}

	const pc = sample(h.us.postcodes, random)
	const withStreet = random() < HOMOGRAPH_WITH_STREET_SHARE
	const hn = houseNo(random)
	const street = sample(STREET_POOL, random)
	const lead = withStreet ? `${hn} ${street}, ` : ""
	const streetComponents: Partial<Record<ComponentTag, string>> = withStreet ? { house_number: hn, street } : {}

	if (h.us.role === "region") {
		return {
			fmt: "homograph-us-region",
			raw: `${lead}${h.us.locality}, ${h.surface} ${pc}`,
			components: { ...streetComponents, locality: h.us.locality, region: h.surface, postcode: pc },
			iso2: "US",
		}
	}

	return {
		fmt: "homograph-us-locality",
		raw: `${lead}${h.surface}, ${h.us.region} ${pc}`,
		components: { ...streetComponents, locality: h.surface, region: h.us.region, postcode: pc },
		iso2: "US",
	}
}

/**
 * Renders a US address whose state code is also a country code.
 *
 * The locality and the postcode are drawn as a pair, so the row keeps a postcode that lies in that locality.
 */
function renderAbbrevRegion(
	random: () => number,
	regions: readonly USAbbrevRegion[]
): {
	fmt: string
	raw: string
	components: Partial<Record<ComponentTag, string>>
	iso2: string
} {
	const a = sample(regions, random)
	const pair = Math.floor(random() * a.localities.length)

	const hn = houseNo(random),
		street = sample(STREET_POOL, random),
		locality = a.localities[pair]!,
		postcode = a.postcodes[pair]!

	return {
		fmt: "abbrev-region",
		raw: `${hn} ${street}, ${locality}, ${a.code} ${postcode}`,
		components: { house_number: hn, street, locality, region: a.code, postcode },
		iso2: "US",
	}
}

/**
 * The share of rows that are homograph contrasts.
 */
const HOMOGRAPH_FRAC = 0.22
/**
 * The share of rows that are state-code contrasts.
 */
const ABBREV_FRAC = 0.08

/**
 * The country-balanced recipe registered with the corpus builder.
 */
export const countryBalancedRecipe: CorpusRecipe = {
	name: "country-balanced",
	description: "Balanced model-first country rows (#464): OA skeletons + ISO surface forms + homograph contrast pairs",
	mode: "generate",
	options: [{ flag: "--golden", description: "Emit the held-out VT+Berlin eval set" }],
	async run(opts, write) {
		if (opts.count == null) throw new Error("country-balanced recipe requires --count <N>")
		const count = opts.count
		const random = makeMulberry32(opts.seed)
		const source = opts.sourceName ?? defaultRecipeSource("synth-country")
		const pool = await readSourcePool(opts.golden ? EVAL_SOURCE_GROUPS : SOURCE_GROUPS, count)
		const abbrevRegions = usAbbrevRegions()

		if (!pool.length) {
			throw new Error(`No tuples — are the cached OA zips present in ${currentSourcePath("openaddresses")}?`)
		}

		let emitted = 0
		let skipped = 0
		let guard = 0
		const N = pool.length

		while (emitted < count && guard++ < count * 8) {
			const roll = random()
			let rendered: { fmt: string; raw: string; components: Partial<Record<ComponentTag, string>> }
			let rowISO2: string
			let rowRegister: string | undefined

			if (roll < HOMOGRAPH_FRAC) {
				const h = renderHomograph(random)
				rendered = h
				rowISO2 = h.iso2
			} else if (roll < HOMOGRAPH_FRAC + ABBREV_FRAC) {
				const a = renderAbbrevRegion(random, abbrevRegions)
				rendered = a
				rowISO2 = a.iso2
			} else {
				const t = pool[Math.floor(random() * N)]!
				const country = pickCountry(random)
				rendered = renderCountry(random, t, country)
				rowISO2 = t.iso2
				rowRegister = t.register

				if (country && !rendered.raw.includes(country)) {
					skipped++

					continue
				}
			}

			const { raw, components } = rendered
			// country-branch: a US row takes the `en-US` tag, and every other row a tag built from its own code.
			// The codex's language table for each country would replace both halves.
			const localeTag = rowISO2 === "US" ? "en-US" : `${rowISO2.toLowerCase()}-${rowISO2}`

			if (opts.golden) {
				write(stringifyJSON({ raw, components, country: rowISO2 }))

				emitted++

				continue
			}

			const canonical: CanonicalRow = {
				raw,
				components,
				country: rowISO2,
				locale: localeTag,
				source,
				source_id: stableSourceID(source, components),
				license:
					"OpenAddresses multi-locale and National Address Database US skeletons + injected ISO-3166 country surface forms (codex)",
			}

			const aligned = alignRow(canonical)

			if (aligned.kind !== "labeled" || !aligned.row) {
				skipped++

				continue
			}

			write(
				stringifyJSON({
					...aligned.row,
					base_source_id: null,
					register: rowRegister ?? requireRegister(opts, "country-balanced"),
					surface: SurfaceOrigin.Composed,
				})
			)

			emitted++
		}

		return { emitted, skipped }
	},
}
