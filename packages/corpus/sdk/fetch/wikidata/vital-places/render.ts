// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The `wikidata-vital-places` training rows: each inventory place rendered as
 * `venue` rows, with an entity-grouped holdout.
 *
 * A settlement or administrative area is left to Who's On First, since its rows already teach the name.
 * Every other place becomes rows of three forms: each language's label bare,
 * the label followed by the country's name in that language for the languages written
 * with a comma separator, and the first English alias bare.
 *
 * The holdout is chosen by a hash of the QID, so every form and language of a
 * held-out place stays out of training.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"

import { SourceRegister } from "#registers"
import { type ClassRoots, ROAD_ROOTS, SETTLEMENT_ROOTS, SITE_ROOTS } from "#sdk/fetch/wikidata/vital-places/classify"
import type { VitalPlace } from "#sdk/fetch/wikidata/vital-places/inventory"

/**
 * The `source` written on every row.
 */
export const VITAL_PLACES_SOURCE = "wikidata-vital-places"

/**
 * The languages whose `<label>, <country>` form is rendered: those written with a comma between the two.
 */
export const COMMA_SEPARATED_LANGUAGES: readonly string[] = ["en", "fr", "es", "de", "it", "pt", "ru"]

/**
 * One entity in 50 goes to the holdout.
 */
export const HOLDOUT_MODULUS = 50

/**
 * The longest label rendered, in UTF-16 code units.
 */
const MAX_LABEL_LENGTH = 80

/**
 * What the render does with one place.
 */
export const VITAL_PLACE_RENDERINGS = {
	/**
	 * The place renders as `venue` rows.
	 */
	venue: "venue",
	/**
	 * The place is a settlement or administrative area, left to Who's On First.
	 */
	settlement: "settlement",
	/**
	 * The place is a street or road, left to the street sources.
	 */
	road: "road",
	/**
	 * No country of the place states an ISO 3166-1 code, so a row would have no `country` value.
	 */
	noCountry: "no-country",
} as const

export type VitalPlaceRendering = (typeof VITAL_PLACE_RENDERINGS)[keyof typeof VITAL_PLACE_RENDERINGS]

/**
 * Wikidata root for sovereign countries (`Q6256`).
 *
 * A country stays a settlement even when it also holds a biosphere-reserve or park class.
 */
const COUNTRY_ROOT = "Q6256"

/**
 * Wikidata root for national parks and nature reserves (`Q473972`).
 */
const RESERVE_ROOT = "Q473972"

/**
 * Direct `P31` classes for national parks and canyons/gorges that render as venues.
 *
 * Includes national park (`Q46169`), US national park (`Q34918903`), IUCN category
 * II national park (`Q179049`), and canyon/gorge (`Q150784`).
 * These stay venues even with an administrative class and a small staff population.
 */
const NATURAL_PARK_AND_GORGE_CLASSES: ReadonlySet<string> = new Set(["Q46169", "Q34918903", "Q179049", "Q150784"])

/**
 * Whether a place renders as venues.
 *
 * A place under a settlement root is left to Who's On First unless it is a non-country
 * national park, canyon/gorge, or `Q473972` reserve without a pure settlement class.
 * A site without positive population also stays a venue.
 *
 * Wikidata puts observation tower, national park, and ancient city under admin roots.
 * The site exception keeps Eiffel Tower, Machu Picchu, and Northeast Greenland National Park as venues.
 *
 * A capital whose old town is a World Heritage site states a population and stays a locality.
 *
 * A place under a road root renders as a road only when it holds no non-road site class.
 * Charles Bridge stays a venue while streets such as Calle de Alcalá stay roads.
 */
export function vitalPlaceRendering(
	place: Pick<VitalPlace, "classes" | "population" | "countryCodes">,
	roots: Readonly<ClassRoots>
): VitalPlaceRendering {
	const placeRoots = new Set(place.classes.flatMap((cls) => roots[cls] ?? []))
	const settlement = SETTLEMENT_ROOTS.some((root) => placeRoots.has(root))
	const site = SITE_ROOTS.some((root) => placeRoots.has(root))
	const isCountry = placeRoots.has(COUNTRY_ROOT)
	const hasPopulation = place.population != null && place.population > 0

	const isNaturalParkOrGorge = !isCountry && place.classes.some((cls) => NATURAL_PARK_AND_GORGE_CLASSES.has(cls))

	const hasPureSettlementClass = place.classes.some((cls) => {
		const classRoots = roots[cls] ?? []

		return (
			SETTLEMENT_ROOTS.some((root) => classRoots.includes(root)) &&
			!SITE_ROOTS.some((root) => classRoots.includes(root))
		)
	})

	const isReserveOnly = !isCountry && placeRoots.has(RESERVE_ROOT) && !hasPureSettlementClass

	if (isCountry || (settlement && !isNaturalParkOrGorge && !isReserveOnly && (!site || hasPopulation))) {
		return VITAL_PLACE_RENDERINGS.settlement
	}

	const hasRoad = ROAD_ROOTS.some((root) => placeRoots.has(root))

	const hasNonRoadSite = place.classes.some((cls) => {
		const classRoots = roots[cls] ?? []

		return SITE_ROOTS.some((root) => classRoots.includes(root)) && !ROAD_ROOTS.some((root) => classRoots.includes(root))
	})

	if (hasRoad && !hasNonRoadSite) return VITAL_PLACE_RENDERINGS.road

	if (!vitalPlaceCountry(place)) return VITAL_PLACE_RENDERINGS.noCountry

	return VITAL_PLACE_RENDERINGS.venue
}

/**
 * The first ISO 3166-1 alpha-2 code among the place's countries, `null` when none states one.
 */
export function vitalPlaceCountry(place: Pick<VitalPlace, "countryCodes">): string | null {
	return place.countryCodes.find((code) => /^[A-Z]{2}$/u.test(code)) ?? null
}

/**
 * One rendered form of a place.
 */
export interface VitalPlaceForm {
	/**
	 * The form's suffix of the row's `source_id`: `<language>-bare`, `<language>-country` or `en-alias-bare`.
	 */
	id: string
	raw: string
	components: Partial<Record<ComponentTag, string>>
}

/**
 * Whether a name renders: two to {@linkcode MAX_LABEL_LENGTH} code units with no comma, semicolon
 * or parenthesis, since each of those would read as a component boundary inside the venue.
 */
function isRenderableName(name: string | undefined): name is string {
	return typeof name === "string" && name.length >= 2 && name.length <= MAX_LABEL_LENGTH && !/[,;()]/u.test(name)
}

/**
 * The forms of one place, labels in the inventory's language order,
 * with each distinct bare surface rendered once.
 *
 * @param countryName The name of an ISO 3166-1 code in a language, `undefined` when the language has none.
 */
export function renderVitalPlaceForms(
	place: Pick<VitalPlace, "labels" | "aliases">,
	countryCode: string,
	countryName: (code: string, language: string) => string | undefined
): VitalPlaceForm[] {
	const forms: VitalPlaceForm[] = []
	const bare = new Set<string>()

	for (const [language, label] of Object.entries(place.labels)) {
		if (!isRenderableName(label)) continue

		if (!bare.has(label)) {
			bare.add(label)
			forms.push({ id: `${language}-bare`, raw: label, components: { venue: label } })
		}

		const country = COMMA_SEPARATED_LANGUAGES.includes(language) ? countryName(countryCode, language) : undefined

		if (isRenderableName(country)) {
			forms.push({ id: `${language}-country`, raw: `${label}, ${country}`, components: { venue: label, country } })
		}
	}

	const alias = place.aliases["en"]?.find((name) => isRenderableName(name) && !bare.has(name))

	if (alias) {
		forms.push({ id: "en-alias-bare", raw: alias, components: { venue: alias } })
	}

	return forms
}

/**
 * A country name from `Intl.DisplayNames`, which covers every ISO 3166-1 code
 * in every language the runtime ships.
 *
 * A code the runtime has no name for comes back as the code itself.
 * This function returns `undefined` for it.
 */
export function createDisplayCountryName(): (code: string, language: string) => string | undefined {
	const byLanguage = new Map<string, Intl.DisplayNames>()

	return (code, language) => {
		let names = byLanguage.get(language)

		if (!names) {
			names = new Intl.DisplayNames([language], { type: "region" })
			byLanguage.set(language, names)
		}

		const name = names.of(code)

		return name && name !== code ? name : undefined
	}
}

/**
 * Whether an entity goes to the holdout: one in {@linkcode HOLDOUT_MODULUS} by the
 * first four bytes of the QID's SHA-256, unless the entity is exempt.
 */
export function holdsOutVitalPlace(qid: string, exempt: ReadonlySet<string> = new Set()): boolean {
	return !exempt.has(qid) && Number.parseInt(sha256Hex(qid).slice(0, 8), 16) % HOLDOUT_MODULUS === 0
}

/**
 * One rendered row before alignment.
 */
export interface VitalPlaceRow {
	raw: string
	components: Partial<Record<ComponentTag, string>>
	country: string
	source: typeof VITAL_PLACES_SOURCE
	source_id: string
	register: typeof SourceRegister.Wikidata
	qid: string
}

/**
 * The rows and holdout of a whole inventory, with the count of places each rendering took.
 */
export interface VitalPlacesRender {
	rows: VitalPlaceRow[]
	holdout: VitalPlaceRow[]
	counts: Record<VitalPlaceRendering, number> & { heldOutEntities: number; trainedEntities: number }
}

/**
 * Render every place of the inventory.
 *
 * @param exempt QIDs that always train, such as the famous-places test set's entities.
 */
export function renderVitalPlaces(
	places: Iterable<VitalPlace>,
	roots: Readonly<ClassRoots>,
	exempt: ReadonlySet<string> = new Set(),
	countryName = createDisplayCountryName()
): VitalPlacesRender {
	const result: VitalPlacesRender = {
		rows: [],
		holdout: [],
		counts: { venue: 0, settlement: 0, road: 0, "no-country": 0, heldOutEntities: 0, trainedEntities: 0 },
	}

	for (const place of places) {
		const rendering = vitalPlaceRendering(place, roots)

		result.counts[rendering]++

		if (rendering !== VITAL_PLACE_RENDERINGS.venue) continue

		const country = vitalPlaceCountry(place)!
		const forms = renderVitalPlaceForms(place, country, countryName)

		if (!forms.length) continue

		const heldOut = holdsOutVitalPlace(place.qid, exempt)
		const target = heldOut ? result.holdout : result.rows

		if (heldOut) {
			result.counts.heldOutEntities++
		} else {
			result.counts.trainedEntities++
		}

		for (const form of forms) {
			target.push({
				raw: form.raw,
				components: form.components,
				country,
				source: VITAL_PLACES_SOURCE,
				source_id: `${VITAL_PLACES_SOURCE}-${place.qid}-${form.id}`,
				register: SourceRegister.Wikidata,
				qid: place.qid,
			})
		}
	}

	return result
}
