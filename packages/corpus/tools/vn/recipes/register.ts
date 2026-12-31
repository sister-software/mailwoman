// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `vn-register` recipe for typed Vietnamese address forms over the OpenStreetMap corpus JSONL.
 *
 * The `osm` adapter renders rows in the country template.
 * This recipe emits three typed registers observed in Vietnamese queries:
 *
 * - premise lines with untagged Vietnamese designators ahead of the number
 *   (`số 6`, `nhà 28`, `lô 1`, `sn 12`, `kiot 4`, `tổ 3`), comma- or space-separated from the street
 * - plain and commaless lowercase lines
 *   (`01 Đường Trần Hưng Đạo, Buôn Ma Thuột`, `318 quang trung thái nguyên 250000 vietnam`)
 * - street-only lines without a house number (`Trương Công Định, Đà Lạt`,
 *   `Đường Trần Hưng Đạo, Buôn Ma Thuột`) covering both prefixed and bare street names
 *
 * Every component comes from the row itself through `componentsForOSMRow`.
 * Thirty percent of emitted rows include a trailing country name through `withTrailingCountry`.
 *
 * ODbL: the rows inherit OpenStreetMap's share-alike license.
 * A corpus build run under `LicensePolicy.ShareAlikeFree` refuses them.
 *
 * Run: mailwoman corpus recipe vn-register --input <osm-vn.corpus.jsonl> --count N --seed S
 */

import { mulberry32 as makeMulberry32 } from "@mailwoman/core/utils"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { defaultRecipeSource } from "@mailwoman/source-register/source-names"
import { OSM_LICENSE } from "@mailwoman/source-register/sources/osm"

import { alignAndWrite, type CorpusRecipe, readTuples, type RecipeOptions, recipeSourceID } from "#recipes/scaffold"
import { SourceRegister } from "#registers"
import { componentsForOSMRow, withTrailingCountry } from "#sdk/adapters/osm/adapter"
import { type CanonicalRow, SurfaceOrigin } from "#types"

/**
 * Cumulative register shares for Vietnamese rows that have a house number.
 */
const P_VN_PREMISE = 0.45
const P_VN_PLAIN = 0.8

/**
 * Share of premise-prefixed lines written with a lowercase designator (`số 6`, `nhà 28`, `lô 1`).
 */
const P_LOWERCASE_DESIGNATOR = 0.45

/**
 * Share of premise-prefixed lines that omit the comma between the house number and the street.
 */
const P_SPACE_AFTER_NUMBER = 0.6

/**
 * Share of plain lines written in lowercase without commas (`318 quang trung thái nguyên 250000`).
 */
const P_COMMALESS_LOWERCASE = 0.3

/**
 * Share of commaless lowercase lines that append a space-separated `vietnam` token.
 */
const P_COMMALESS_COUNTRY = 0.35

interface WeightedChoice<T> {
	value: T
	weight: number
}

const VN_DESIGNATORS: readonly WeightedChoice<string>[] = [
	{ value: "Số ", weight: 0.34 },
	{ value: "Số nhà ", weight: 0.16 },
	{ value: "Nhà ", weight: 0.16 },
	{ value: "Lô ", weight: 0.14 },
	{ value: "SN ", weight: 0.1 },
	{ value: "Kiot ", weight: 0.05 },
	{ value: "Tổ ", weight: 0.05 },
]

type VietnamRegister = "premise" | "plain" | "street-only"

interface VietnamRendering {
	raw: string
	components: Record<string, string>
	register: VietnamRegister
	commaless: boolean
}

function drawWeighted<T>(choices: readonly WeightedChoice<T>[], random: () => number): T {
	let target = random()

	for (const choice of choices) {
		target -= choice.weight

		if (target < 0) return choice.value
	}

	return choices.at(-1)!.value
}

function formatDesignator(random: () => number): string {
	const prefix = drawWeighted(VN_DESIGNATORS, random)

	return random() < P_LOWERCASE_DESIGNATOR ? prefix.toLowerCase() : prefix
}

/**
 * Render one Vietnamese register line from the adapter's components.
 *
 * @returns Null when the row lacks a street or any administrative tail
 * (`locality`, `dependent_locality`, or `region`).
 */
function renderVietnamRegister(
	components: CanonicalRow["components"],
	random: () => number,
	register?: VietnamRegister
): VietnamRendering | null {
	const { house_number: number, street, locality, dependent_locality: dependent, region, postcode } = components
	const tailPlace = locality ?? dependent ?? region

	if (!street || !tailPlace) return null

	let chosen: VietnamRegister

	if (register) {
		chosen = register
	} else if (!number) {
		chosen = "street-only"
	} else {
		const roll = random()

		if (roll < P_VN_PREMISE) {
			chosen = "premise"
		} else if (roll < P_VN_PLAIN) {
			chosen = "plain"
		} else {
			chosen = "street-only"
		}
	}

	if (chosen !== "street-only" && !number) return null

	const placeParts: string[] = []
	const out: Record<string, string> = { street }

	if (chosen !== "street-only" && number) {
		out.house_number = number
	}

	if (dependent && locality) {
		out.dependent_locality = dependent
		out.locality = locality
		placeParts.push(dependent, locality)
	} else if (locality) {
		out.locality = locality
		placeParts.push(locality)
	} else if (dependent) {
		out.dependent_locality = dependent
		placeParts.push(dependent)
	} else if (region) {
		out.region = region
		placeParts.push(region)
	}

	if (postcode) {
		out.postcode = postcode
	}

	if (chosen === "plain" && random() < P_COMMALESS_LOWERCASE) {
		const lowered: Record<string, string> = {}

		for (const [tag, value] of Object.entries(out)) {
			lowered[tag] = value.toLowerCase()
		}

		const parts = [lowered.house_number!, lowered.street!, ...placeParts.map((part) => part.toLowerCase())]

		if (lowered.postcode) {
			parts.push(lowered.postcode)
		}

		if (random() < P_COMMALESS_COUNTRY) {
			lowered.country = "vietnam"
			parts.push("vietnam")
		}

		return { raw: parts.join(" "), components: lowered, register: "plain", commaless: true }
	}

	const adminTail = postcode ? `${placeParts.join(", ")} ${postcode}` : placeParts.join(", ")

	if (chosen === "street-only") {
		return { raw: `${street}, ${adminTail}`, components: out, register: "street-only", commaless: false }
	}

	if (chosen === "premise") {
		const prefix = formatDesignator(random)
		const sep = random() < P_SPACE_AFTER_NUMBER ? " " : ", "

		return {
			raw: `${prefix}${number}${sep}${street}, ${adminTail}`,
			components: out,
			register: "premise",
			commaless: false,
		}
	}

	return { raw: `${number} ${street}, ${adminTail}`, components: out, register: "plain", commaless: false }
}

const VN_REGISTER_SOURCE = defaultRecipeSource("synth-vn-register")

/**
 * Vietnam: `số 6, Phố Nguyễn Văn Lộc, Hà Nội 100000`, `nhà 28 xóm Lác, Hòa Bình`,
 * `318 quang trung thái nguyên 250000 vietnam`, and `Trương Công Định, Đà Lạt`.
 */
export const vnRegisterRecipe: CorpusRecipe = {
	name: "vn-register",
	description:
		"Vietnam typed registers over the OpenStreetMap rows: premise designator lines (Số, Nhà, Lô, SN, Kiot, Tổ), plain and commaless lowercase lines, and street-only lines",
	mode: "tuples",
	options: [
		{ flag: "--count", description: "Rows to emit (default: every input row once)" },
		{ flag: "--input", description: "The OpenStreetMap VN corpus JSONL (osm-vn.corpus.jsonl)" },
	],
	async run(opts: RecipeOptions, write) {
		if (!opts.input) {
			throw new Error("vn-register: --input <osm-vn.corpus.jsonl> is required")
		}

		const random = makeMulberry32(opts.seed)
		const sourceName = opts.sourceName ?? VN_REGISTER_SOURCE
		const registers: Record<string, number> = {}
		let read = 0
		let emitted = 0
		let skipped = 0
		let quarantined = 0

		for await (const tuple of readTuples(opts.input)) {
			read++

			if (opts.count && emitted >= opts.count) break

			const components = componentsForOSMRow(tuple as Parameters<typeof componentsForOSMRow>[0], "VN")
			const rendering = components ? renderVietnamRegister(components, random) : null

			if (!rendering) {
				skipped++

				continue
			}

			const sourceID = recipeSourceID(sourceName, { raw: rendering.raw })

			const { raw, components: withCountry } = rendering.commaless
				? { raw: rendering.raw, components: rendering.components }
				: withTrailingCountry(rendering.raw, rendering.components, "VN", sourceID)

			if (opts.golden) {
				write(stringifyJSON({ raw, components: withCountry, country: "VN", locale: "vi-VN" }))

				emitted++
				registers[rendering.register] = (registers[rendering.register] ?? 0) + 1

				continue
			}

			const ok = alignAndWrite(
				write,
				{
					raw,
					components: withCountry,
					country: "VN",
					locale: "vi-VN",
					source: sourceName,
					source_id: sourceID,
					license: OSM_LICENSE,
				},
				`vn-register:${rendering.register}`,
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
			`  vn-register: ${emitted} emitted (${Object.entries(registers)
				.map(([k, v]) => `${k} ${v}`)
				.join(", ")}), ${skipped} skipped, ${quarantined} quarantined of ${read} read`
		)

		return { read, emitted, skipped }
	},
}
