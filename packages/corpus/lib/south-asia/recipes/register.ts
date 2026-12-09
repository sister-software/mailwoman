// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `pk-register` and `bd-register` recipes for typed Pakistan and Bangladesh forms.
 *
 * They read the OpenStreetMap corpus JSONL that the `osm` adapter reads.
 *
 * The adapter writes country templates (`4 38th Street, DHA Phase 6, Karachi`, `24 Road 104, Dhaka - 1207`).
 * These two recipes emit three typed registers:
 *
 * - premise lines (`House 4, Street 25, F-7/2, Islamabad`, `Plot # 96 Street 4, H-8/1, Islamabad`,
 *   `shop # 6 Montgomery Rd, Lahore`, `Building No 69 Khayaban-e-Iqbal, Lahore`,
 *   `House 34, Road 4, Sector 9, Uttara, Dhaka 1230`) with an untagged designator ahead of the house number
 * - scheme-first lines in Pakistan (`Phase 6 Muslim Commercial Street 2, Karachi`,
 *   `Sector H 12 Street 25, Islamabad`), where a phase, sector, scheme, or block precedes the street
 * - plain lines with a trailing postcode and no dash (`58 Kalabagan 1st Ln, Dhaka 1205`)
 *
 * Islamabad's sector grid (`F-7/2`, `H-8/1`, `G-12/3`, `Sector H 12`) is the
 * one synthesized dependent-locality family.
 * An Islamabad row without a scheme draws one from that grid.
 *
 * Every other value comes from the row itself through `componentsForOSMRow`.
 * Thirty percent of emitted rows include a trailing country name through
 * `withTrailingCountry`, matching the `osm` adapter.
 *
 * ODbL: the rows inherit OpenStreetMap's share-alike license.
 * A corpus build run under `LicensePolicy.ShareAlikeFree` refuses them.
 *
 * Run: mailwoman corpus recipe pk-register --input <osm-pk.corpus.jsonl> --count N --seed S
 */

import { mulberry32 as makeMulberry32 } from "@mailwoman/core/utils"
import { stringifyJSON } from "@mailwoman/core/values/json"

import { componentsForOSMRow, sameName, withTrailingCountry } from "#adapters/osm/adapter"
import { OSM_LICENSE } from "#adapters/osm/license"
import { alignAndWrite, type CorpusRecipe, readTuples, type RecipeOptions, recipeSourceID } from "#recipes/scaffold"
import { defaultRecipeSource } from "#recipes/sources"
import { SourceRegister } from "#registers"
import { type CanonicalRow, SurfaceOrigin } from "#types"

/**
 * Islamabad's sector grid across rows E through I and columns 6 through 12.
 * Each sector splits into four sub-sectors.
 */
const ISLAMABAD_SECTOR_ROWS = ["E", "F", "G", "H", "I"] as const
const ISLAMABAD_SECTOR_COLUMNS = [6, 7, 8, 9, 10, 11, 12] as const
const ISLAMABAD_SUB_SECTORS = [1, 2, 3, 4] as const

/**
 * Share of premise designators and leading schemes written in lowercase.
 * Examples: `plot # 13/a` and `phase 6`.
 */
const P_LOWERCASE_DESIGNATOR = 0.3
const P_LOWERCASE_SCHEME = 0.35

/**
 * Share of Islamabad sector-trailing lines that attach the sector without a comma.
 * Example: `Street 100 G-11/3, Islamabad`.
 */
const P_UNCOMMAD_TRAILING_SECTOR = 0.3

/**
 * Cumulative style thresholds for leading Islamabad sector strings
 * (`Sector H 12`, `Sector H-12`, `Sector H-12/1`, and `H-12/1`).
 */
const P_LEADING_SECTOR_SPACED = 0.35
const P_LEADING_SECTOR_HYPHEN = 0.7
const P_LEADING_SECTOR_SUB = 0.85

/**
 * Share of scheme-first lines that omit the comma between the scheme and the street.
 */
const P_SCHEME_FIRST_SPACE_SEP = 0.75

/**
 * Share of `DHA Phase N` rows whose leading scheme drops the `DHA ` prefix.
 */
const P_STRIP_DHA_PREFIX = 0.5

const ISLAMABAD_SECTOR_CODE = /^[EFGHI]-?\d{1,2}\/[1-4]$/iu
const DHA_PHASE_PREFIX = /^DHA\s+(Phase\s+\d+[A-Za-z]?)$/iu

interface WeightedChoice<T> {
	value: T
	weight: number
}

interface SouthAsiaRegisterProfile {
	designators: readonly WeightedChoice<string>[]
	pHouse: number
	pSchemeFirst: number
	pSpaceAfterNumber: number
	supportsSchemeFirst: boolean
}

const PK_DESIGNATORS: readonly WeightedChoice<string>[] = [
	{ value: "House", weight: 0.38 },
	{ value: "Plot", weight: 0.24 },
	{ value: "Shop", weight: 0.14 },
	{ value: "Building", weight: 0.09 },
	{ value: "Villa", weight: 0.07 },
	{ value: "Office", weight: 0.05 },
	{ value: "Flat", weight: 0.03 },
]

const BD_DESIGNATORS: readonly WeightedChoice<string>[] = [
	{ value: "House", weight: 0.65 },
	{ value: "Plot", weight: 0.2 },
	{ value: "Holding", weight: 0.15 },
]

const REGISTER_PROFILES: Record<SouthAsiaCountry, SouthAsiaRegisterProfile> = {
	PK: {
		designators: PK_DESIGNATORS,
		pHouse: 0.52,
		pSchemeFirst: 0.2,
		pSpaceAfterNumber: 0.5,
		supportsSchemeFirst: true,
	},
	BD: {
		designators: BD_DESIGNATORS,
		pHouse: 0.55,
		pSchemeFirst: 0,
		pSpaceAfterNumber: 0.25,
		supportsSchemeFirst: false,
	},
}

const DEFAULT_REGISTER_PROFILE = REGISTER_PROFILES.PK

const DESIGNATOR_CONNECTORS: readonly WeightedChoice<string>[] = [
	{ value: " ", weight: 0.45 },
	{ value: " # ", weight: 0.22 },
	{ value: " No. ", weight: 0.14 },
	{ value: " No ", weight: 0.14 },
	{ value: "# ", weight: 0.05 },
]

const VILLA_CONNECTORS: readonly WeightedChoice<string>[] = [
	{ value: " ", weight: 0.75 },
	{ value: " No. ", weight: 0.1 },
	{ value: " No ", weight: 0.1 },
	{ value: " # ", weight: 0.05 },
]

export type SouthAsiaCountry = "PK" | "BD"

export type SouthAsiaRegister = "house" | "plain" | "scheme-first"

export interface SouthAsiaRendering {
	raw: string
	components: Record<string, string>
	register: SouthAsiaRegister
}

function drawWeighted<T>(choices: readonly WeightedChoice<T>[], random: () => number): T {
	let target = random()

	for (const choice of choices) {
		target -= choice.weight

		if (target < 0) return choice.value
	}

	return choices.at(-1)!.value
}

/**
 * Draw one Islamabad sector code, `F-7/2` or `H-8/1`.
 */
export function drawIslamabadSector(random: () => number): string {
	const row = ISLAMABAD_SECTOR_ROWS[Math.floor(random() * ISLAMABAD_SECTOR_ROWS.length)]!
	const column = ISLAMABAD_SECTOR_COLUMNS[Math.floor(random() * ISLAMABAD_SECTOR_COLUMNS.length)]!
	const sub = ISLAMABAD_SUB_SECTORS[Math.floor(random() * ISLAMABAD_SUB_SECTORS.length)]!

	return `${row}-${column}/${sub}`
}

function drawIslamabadLeadingSector(random: () => number): string {
	const row = ISLAMABAD_SECTOR_ROWS[Math.floor(random() * ISLAMABAD_SECTOR_ROWS.length)]!
	const column = ISLAMABAD_SECTOR_COLUMNS[Math.floor(random() * ISLAMABAD_SECTOR_COLUMNS.length)]!
	const sub = ISLAMABAD_SUB_SECTORS[Math.floor(random() * ISLAMABAD_SUB_SECTORS.length)]!
	const roll = random()

	if (roll < P_LEADING_SECTOR_SPACED) return `Sector ${row} ${column}`

	if (roll < P_LEADING_SECTOR_HYPHEN) return `Sector ${row}-${column}`

	if (roll < P_LEADING_SECTOR_SUB) return `Sector ${row}-${column}/${sub}`

	return `${row}-${column}/${sub}`
}

function formatPremisePrefix(profile: SouthAsiaRegisterProfile, random: () => number): string {
	const noun = drawWeighted(profile.designators, random)
	const connector = drawWeighted(noun === "Villa" ? VILLA_CONNECTORS : DESIGNATOR_CONNECTORS, random)
	const combined = `${noun}${connector}`

	return random() < P_LOWERCASE_DESIGNATOR ? combined.toLowerCase() : combined
}

function formatLeadingScheme(dependent: string, random: () => number): string {
	const dhaMatch = DHA_PHASE_PREFIX.exec(dependent)
	const base = dhaMatch?.[1] && random() < P_STRIP_DHA_PREFIX ? dhaMatch[1] : dependent

	return random() < P_LOWERCASE_SCHEME ? base.toLowerCase() : base
}

/**
 * Render one register line from the adapter's components.
 *
 * @returns Null when the row lacks the components the chosen register needs.
 */
export function renderSouthAsiaRegister(
	components: CanonicalRow["components"],
	random: () => number,
	register?: SouthAsiaRegister,
	country?: SouthAsiaCountry
): SouthAsiaRendering | null {
	const { house_number: number, street, locality, postcode } = components

	if (!street || !locality) return null

	const profile = country ? REGISTER_PROFILES[country] : DEFAULT_REGISTER_PROFILE
	const isIslamabad = sameName(locality, "Islamabad") || locality === "اسلام آباد"
	let dependent = components.dependent_locality

	let chosen: SouthAsiaRegister

	if (register) {
		chosen = register
	} else if (!number) {
		if (!profile.supportsSchemeFirst || (!dependent && !isIslamabad)) return null

		chosen = "scheme-first"
	} else {
		const roll = random()

		if (roll < profile.pHouse) {
			chosen = "house"
		} else if (
			profile.supportsSchemeFirst &&
			roll < profile.pHouse + profile.pSchemeFirst &&
			(dependent || isIslamabad)
		) {
			chosen = "scheme-first"
		} else {
			chosen = "plain"
		}
	}

	const tail = postcode ? `${locality} ${postcode}` : locality

	if (chosen === "scheme-first") {
		const schemeRaw = dependent ?? (isIslamabad ? drawIslamabadLeadingSector(random) : null)

		if (!schemeRaw) return null

		const scheme = formatLeadingScheme(schemeRaw, random)
		const out: Record<string, string> = { dependent_locality: scheme, street, locality }

		if (postcode) {
			out.postcode = postcode
		}

		const sep = random() < P_SCHEME_FIRST_SPACE_SEP ? " " : ", "

		return { raw: `${scheme}${sep}${street}, ${tail}`, components: out, register: "scheme-first" }
	}

	if (!number) return null

	if (!dependent && isIslamabad) {
		dependent = drawIslamabadSector(random)
	}

	const out: Record<string, string> = { house_number: number, street, locality }

	if (postcode) {
		out.postcode = postcode
	}

	if (dependent) {
		out.dependent_locality = dependent
	}

	const sectorWithoutComma =
		dependent !== undefined && ISLAMABAD_SECTOR_CODE.test(dependent) && random() < P_UNCOMMAD_TRAILING_SECTOR

	const middle = dependent ? `${street}${sectorWithoutComma ? " " : ", "}${dependent}` : street

	if (chosen === "house") {
		const prefix = formatPremisePrefix(profile, random)
		const afterNumber = random() < profile.pSpaceAfterNumber ? " " : ", "

		return { raw: `${prefix}${number}${afterNumber}${middle}, ${tail}`, components: out, register: "house" }
	}

	return { raw: `${number} ${middle}, ${tail}`, components: out, register: "plain" }
}

function makeRecipe(name: string, country: SouthAsiaCountry, locale: string, description: string): CorpusRecipe {
	// The value is composed and read through the table rather than written out in the composition.
	// so the vocabulary flip is one constant and a name the table doesn't record refuses here.
	const source = defaultRecipeSource(`synth-${name}`)

	return {
		name,
		description,
		mode: "tuples",
		options: [
			{ flag: "--count", description: "Rows to emit (default: every input row once)" },
			{
				flag: "--input",
				description: `The OpenStreetMap ${country} corpus JSONL (osm-${country.toLowerCase()}.corpus.jsonl)`,
			},
		],
		async run(opts: RecipeOptions, write) {
			if (!opts.input) {
				throw new Error(`${name}: --input <osm-${country.toLowerCase()}.corpus.jsonl> is required`)
			}

			const random = makeMulberry32(opts.seed)
			const sourceName = opts.sourceName ?? source
			const registers: Record<string, number> = {}
			let read = 0
			let emitted = 0
			let skipped = 0
			let quarantined = 0

			for await (const tuple of readTuples(opts.input)) {
				read++

				if (opts.count && emitted >= opts.count) break

				const components = componentsForOSMRow(tuple as Parameters<typeof componentsForOSMRow>[0], country)
				const rendering = components ? renderSouthAsiaRegister(components, random, undefined, country) : null

				if (!rendering) {
					skipped++

					continue
				}

				const sourceID = recipeSourceID(sourceName, { raw: rendering.raw })

				const { raw, components: withCountry } = withTrailingCountry(
					rendering.raw,
					rendering.components,
					country,
					sourceID
				)

				if (opts.golden) {
					write(stringifyJSON({ raw, components: withCountry, country, locale }))

					emitted++
					registers[rendering.register] = (registers[rendering.register] ?? 0) + 1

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
					`${name}:${rendering.register}`,
					// The components come from the OpenStreetMap corpus jsonl the `osm` adapter wrote.
					// This recipe re-orders them into the typed forms, so the address is real
					// and the line is the recipe's.
					// The OSM record is what `baseSourceID` names when the tuples file includes its id.
					{
						register: SourceRegister.OpenStreetMap,
						surface: SurfaceOrigin.Composed,
						baseSourceID: tuple.sourceID ?? null,
					}
				)

				if (ok) {
					emitted++
					registers[rendering.register] = (registers[rendering.register] ?? 0) + 1
				} else {
					quarantined++
				}
			}

			console.error(
				`  ${name}: ${emitted} emitted (${Object.entries(registers)
					.map(([k, v]) => `${k} ${v}`)
					.join(", ")}), ${skipped} skipped, ${quarantined} quarantined of ${read} read`
			)

			return { read, emitted, skipped }
		},
	}
}

/**
 * Pakistan: `House 4, Street 25, F-7/2, Islamabad`, `plot # 96 Street 4, H-8/1, Islamabad`,
 * `Phase 6 Muslim Commercial Street 2, Karachi`, and `B230 Street 5, Block 3, Karachi`.
 */
export const pkRegisterRecipe: CorpusRecipe = makeRecipe(
	"pk-register",
	"PK",
	"en-PK",
	"Pakistan typed registers over the OpenStreetMap rows: premise designator lines (House, Plot, Shop, Building, Villa, Office, Flat), scheme-first lines, and plain lines with trailing postcode and country"
)

/**
 * Bangladesh: `House 34, Road 4, Sector 9, Uttara, Dhaka 1230` and `58 Kalabagan 1st Ln, Dhaka 1205`.
 */
export const bdRegisterRecipe: CorpusRecipe = makeRecipe(
	"bd-register",
	"BD",
	"en-BD",
	"Bangladesh typed registers over the OpenStreetMap rows: premise designator lines and plain lines with trailing postcode and country"
)
