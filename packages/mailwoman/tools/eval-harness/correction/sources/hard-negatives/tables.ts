// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Archetype identifiers, native street-part tables, and postal formatters for hard negatives.
 */

/**
 * Hard-negative construction archetype.
 */
export const HardNegativeArchetype = {
	AbsentHouseNumber: "absent_house_number",
	AbsentStreetInPostcode: "absent_street_in_postcode",
	CrossCityMismatch: "cross_city_mismatch",
	OmittedThoroughfareClass: "omitted_thoroughfare_class",
	ConflictingPostcodeCity: "conflicting_postcode_city",
} as const

export type HardNegativeArchetype = (typeof HardNegativeArchetype)[keyof typeof HardNegativeArchetype]

const SYNTHETIC_STREET_PARTS: Readonly<
	Record<string, { prefixes: readonly string[]; cores: readonly string[]; suffixes: readonly string[] }>
> = {
	US: {
		prefixes: [
			"Aldercrest",
			"Briarholm",
			"Copperfield",
			"Fernhollow",
			"Kestrel",
			"Larkspur",
			"Meadowbrook",
			"Oakhaven",
			"Pinehurst",
			"Quailridge",
			"Ravenwood",
			"Silverleaf",
			"Thorncliff",
			"Willowbend",
			"Amberglen",
			"Birchwood",
			"Cedarcrest",
			"Driftwood",
			"Elmhurst",
			"Foxglove",
			"Glencove",
			"Hawthorne",
			"Ironwood",
			"Juniper",
		],
		cores: [
			"Ridge",
			"Creek",
			"Hollow",
			"Meadow",
			"Bluff",
			"Grove",
			"Knoll",
			"Spur",
			"Cove",
			"Glen",
			"Vale",
			"Reach",
			"Landing",
			"Terrace",
			"Point",
			"Crossing",
		],
		suffixes: ["Way", "Lane", "Court", "Drive", "Road", "Trail", "Circle", "Place"],
	},
	FR: {
		prefixes: ["Rue", "Avenue", "Chemin", "Impasse", "Allée", "Place", "Boulevard", "Square"],
		cores: [
			"des Roches Blanches",
			"du Val Clair",
			"de la Haute Combe",
			"des Chênes Verts",
			"du Moulin Neuf",
			"de la Fontainière",
			"des Presles",
			"du Bois Dormant",
			"de la Gravière",
			"des Merisiers",
			"du Clos Fleuri",
			"de la Bréviaire",
			"des Alouettes",
			"du Coteau Brun",
			"de la Pierrière",
			"des Aubépines",
		],
		suffixes: ["Nord", "Sud", "Est", "Ouest", "Haut", "Bas", "Neuf", "Clair"],
	},
	NO: {
		prefixes: [
			"Solbakken",
			"Bjørkelund",
			"Fjordutsikt",
			"Granholtet",
			"Haugli",
			"Lyngtoppen",
			"Nordli",
			"Skogkanten",
			"Steinhaugen",
			"Vesterås",
			"Østmoen",
			"Bekkefaret",
			"Eikestien",
			"Furubakken",
			"Knausen",
			"Løvåsen",
		],
		cores: ["øy", "dal", "mo", "li", "vik", "nes", "berg", "voll"],
		suffixes: ["veien", "vegen", "gata", "stien", "bakken", "tunet", "svingen", "alléen"],
	},
	JP: {
		prefixes: [
			"あおば",
			"みどり",
			"さくら",
			"けやき",
			"ひかり",
			"わかば",
			"かえで",
			"あすなろ",
			"こもれび",
			"きらめき",
			"そよかぜ",
			"みずほ",
			"ほしぞら",
			"はなみずき",
			"くすのき",
			"やまぶき",
		],
		cores: ["台", "丘", "野", "森", "原", "里", "川", "浜"],
		suffixes: ["通り", "大通り", "一丁目", "二丁目", "三丁目", "東通り", "西通り", "本通り"],
	},
	TW: {
		prefixes: [
			"碧山",
			"翠湖",
			"瑞光",
			"景安",
			"晨曦",
			"楓林",
			"澄海",
			"松濤",
			"竹影",
			"蘭亭",
			"鶴鳴",
			"青松",
			"晴川",
			"雲溪",
			"柏林",
			"星海",
		],
		cores: ["東", "西", "南", "北", "新", "明", "清", "和"],
		suffixes: ["路", "街", "大道", "一段", "二段", "三段", "巷", "弄"],
	},
}

const DEFAULT_STREET_PARTS = SYNTHETIC_STREET_PARTS.US!

/**
 * Formats a hard-negative address string according to the target country's postal layout.
 */
export function renderHardNegativeAddress(input: {
	country: string
	houseNumber: string
	street: string
	locality: string
	region: string | null
	postcode: string
}): string {
	const cc = input.country.toUpperCase()
	const hasStreet = input.street.trim().length > 0 && input.houseNumber.trim().length > 0

	// country-branch: French addresses place postcode before locality on the second line.
	if (cc === "FR") {
		return hasStreet
			? `${input.houseNumber} ${input.street}, ${input.postcode} ${input.locality}`
			: `${input.postcode} ${input.locality}`
	}

	// country-branch: Norwegian addresses place house number after the street name.
	if (cc === "NO") {
		return hasStreet
			? `${input.street} ${input.houseNumber}, ${input.postcode} ${input.locality}`
			: `${input.postcode} ${input.locality}`
	}

	// country-branch: Japanese addresses place postcode first, then prefecture, locality, street, and block number.
	if (cc === "JP") {
		const regionPart = input.region ?? ""

		return hasStreet
			? `〒${input.postcode} ${regionPart}${input.locality}${input.street}${input.houseNumber}番地`
			: `〒${input.postcode} ${regionPart}${input.locality}`
	}

	// country-branch: Taiwanese addresses place postcode first, then city/county, district, street, and number.
	if (cc === "TW") {
		const regionPart = input.region ?? ""

		return hasStreet
			? `${input.postcode} ${regionPart}${input.locality}${input.street}${input.houseNumber}號`
			: `${input.postcode} ${regionPart}${input.locality}`
	}

	const regionPart = input.region ? `${input.region} ` : ""

	return hasStreet
		? `${input.houseNumber} ${input.street}, ${input.locality}, ${regionPart}${input.postcode}`
		: `${input.locality}, ${regionPart}${input.postcode}`
}

/**
 * Builds a deterministic synthetic street name in `country`'s native script and thoroughfare grammar.
 */
export function buildSyntheticStreetName(country: string, index: number): string {
	const cc = country.toUpperCase()
	const parts = SYNTHETIC_STREET_PARTS[cc] ?? DEFAULT_STREET_PARTS
	const p = parts.prefixes[index % parts.prefixes.length]!
	const c = parts.cores[Math.floor(index / parts.prefixes.length) % parts.cores.length]!

	const s = parts.suffixes[Math.floor(index / (parts.prefixes.length * parts.cores.length)) % parts.suffixes.length]!

	// country-branch: French street names place thoroughfare type before the core and directional suffix.
	if (cc === "FR") {
		return `${p} ${c} ${s}`
	}

	// country-branch: Norwegian, Japanese, and Taiwanese street names concatenate parts without spaces.
	if (cc === "NO" || cc === "JP" || cc === "TW") {
		return `${p}${c}${s}`
	}

	return `${p} ${c} ${s}`
}

/**
 * Formats a bare street core for display in `omitted_thoroughfare_class` cases.
 */
export function displayBareStreetCore(core: string, country: string): string {
	const cc = country.toUpperCase()

	// country-branch: CJK street cores do not use Latin title casing.
	if (cc === "JP" || cc === "TW") {
		return core.trim()
	}

	return core
		.trim()
		.split(/\s+/u)
		.filter((token) => token.length > 0)
		.map((token) => token.charAt(0).toUpperCase() + token.slice(1))
		.join(" ")
}
