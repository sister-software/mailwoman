// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Semantic thoroughfare equivalence classes across co-official and regional languages.
 *
 * Distinct thoroughfare kinds that can coexist on the same proper name inside one
 * municipality stay in separate classes: `Calle Mayor` (`way`) never merges with
 * `Plaza Mayor` (`square`), and `Rue` (`way`) never merges with `Avenue` (`avenue`).
 */

import { foldToken } from "#names/normalize"

/**
 * Semantic thoroughfare classes shared by build-time canonical street keys and scoped fuzzy filtering.
 *
 * @public
 */
export const THOROUGHFARE_CLASSES = [
	"way",
	"avenue",
	"boulevard",
	"square",
	"promenade",
	"road",
	"alley",
	"roundabout",
	"highway",
] as const

export type ThoroughfareClass = (typeof THOROUGHFARE_CLASSES)[number]

const THOROUGHFARE_CLASS_SET: ReadonlySet<string> = new Set(THOROUGHFARE_CLASSES)

/**
 * Canonical thoroughfare classes mapped to their unambiguous folded full forms
 * and abbreviations across ES/CA/GL/EU, FR, IT, PT, DE, NL, EN, and PL.
 *
 * Locale-ambiguous abbreviations (such as `c`, `cr`, `psg`, `al`, `place`, `pl`) are resolved
 * in {@link LOCALE_THOROUGHFARE_OVERRIDES} so one language's short form never corrupts another.
 *
 * @public
 */
export const THOROUGHFARE_CLASS_TERMS = {
	way: [
		"calle",
		"cl",
		"cll",
		"carrer",
		"rua",
		"kalea",
		"kale",
		"rue",
		"via",
		"street",
		"st",
		"strasse",
		"str",
		"straat",
		"ulica",
		"ul",
	],
	avenue: [
		"avenida",
		"av",
		"avda",
		"avd",
		"avinguda",
		"avgda",
		"etorbidea",
		"etorb",
		"avenue",
		"ave",
		"viale",
		"vle",
		"vl",
		"allee",
		"laan",
		"aleja",
		"aleje",
	],
	boulevard: ["bulevar", "bulevard", "blvr", "boulevard", "bd", "bld", "bvd", "boul", "blvd", "bulwar"],
	square: [
		"plaza",
		"pza",
		"plza",
		"plz",
		"placa",
		"praza",
		"prza",
		"enparantza",
		"square",
		"sq",
		"piazza",
		"pzza",
		"piazzale",
		"ple",
		"largo",
		"lgo",
		"praca",
		"platz",
		"plein",
		"pln",
		"plac",
	],
	promenade: [
		"paseo",
		"pso",
		"passeig",
		"pg",
		"rambla",
		"rbla",
		"alameda",
		"alam",
		"pasealekua",
		"pasealeku",
		"ibiltokia",
		"promenade",
		"prom",
		"cours",
		"crs",
		"esplanade",
		"espl",
		"quai",
		"mail",
		"corso",
		"cso",
		"lungarno",
		"lungomare",
		"passeggiata",
		"passeio",
		"terrace",
		"ter",
		"parade",
		"ufer",
		"damm",
		"kade",
		"gracht",
		"singel",
	],
	road: [
		"carretera",
		"ctra",
		"crta",
		"camino",
		"cmno",
		"cno",
		"cami",
		"estrada",
		"est",
		"errepidea",
		"bidea",
		"bide",
		"route",
		"rte",
		"chemin",
		"ch",
		"che",
		"chaussee",
		"chee",
		"voie",
		"strada",
		"cammino",
		"contrada",
		"cda",
		"caminho",
		"cam",
		"weg",
		"baan",
		"dreef",
		"steenweg",
		"road",
		"rd",
		"droga",
		"szosa",
		"trakt",
	],
	alley: [
		"callejon",
		"cjon",
		"travesia",
		"trav",
		"trva",
		"pasaje",
		"psje",
		"costanilla",
		"cuesta",
		"carrero",
		"travessera",
		"travessia",
		"passatge",
		"ptge",
		"impasse",
		"imp",
		"passage",
		"pass",
		"pas",
		"ruelle",
		"sentier",
		"sen",
		"sente",
		"venelle",
		"allees",
		"all",
		"traverse",
		"montee",
		"mtee",
		"vicolo",
		"vic",
		"vlo",
		"passaggio",
		"salita",
		"discesa",
		"travessa",
		"tv",
		"trv",
		"beco",
		"viela",
		"calcada",
		"gasse",
		"pfad",
		"steig",
		"stieg",
		"twiete",
		"steeg",
		"pad",
		"hof",
		"gang",
		"alley",
		"aly",
		"lane",
		"ln",
		"mews",
		"close",
		"court",
		"ct",
		"zaulek",
		"pasaz",
		"przejscie",
	],
	roundabout: [
		"glorieta",
		"gta",
		"rotonda",
		"ronda",
		"rda",
		"rond-point",
		"rondpoint",
		"rpt",
		"rotatoria",
		"rotunda",
		"ring",
		"kreisel",
		"rotonde",
		"circle",
		"cir",
		"circus",
		"roundabout",
		"rondo",
	],
	highway: [
		"autovia",
		"autopista",
		"autoroute",
		"autostrada",
		"autoestrada",
		"autobahn",
		"snelweg",
		"autoweg",
		"highway",
		"hwy",
		"freeway",
		"fwy",
		"motorway",
		"mwy",
		"parkway",
		"pkwy",
		"expressway",
		"expy",
	],
} as const satisfies Record<ThoroughfareClass, readonly string[]>

const BASE_CLASS_BY_TERM: ReadonlyMap<string, ThoroughfareClass> = (() => {
	const map = new Map<string, ThoroughfareClass>()

	for (const cls of THOROUGHFARE_CLASSES) {
		for (const term of THOROUGHFARE_CLASS_TERMS[cls]) {
			map.set(term, cls)
		}
	}

	return map
})()

/**
 * Per-locale overrides for short or polysemous street-type tokens.
 *
 * A `null` entry explicitly suppresses a base mapping in that locale
 * (for example, English `place` stays distinct from `square` and doesn't inherit French `place`).
 */
const LOCALE_THOROUGHFARE_OVERRIDES: Readonly<Record<string, Readonly<Record<string, ThoroughfareClass | null>>>> = {
	es: {
		c: "way",
		cr: "way",
		r: "way",
		k: "way",
		pl: "square",
		po: "promenade",
		psg: "promenade",
	},
	ca: {
		c: "way",
		cr: "way",
		pl: "square",
		psg: "promenade",
	},
	gl: {
		c: "way",
		r: "way",
		pl: "square",
	},
	eu: {
		c: "way",
		k: "way",
		pl: "square",
	},
	fr: {
		r: "way",
		allee: "alley",
		place: "square",
		pl: "square",
		psg: "alley",
	},
	it: {
		v: "way",
		c: "promenade",
		p: "square",
		str: "road",
	},
	pt: {
		r: "way",
		pc: "square",
		lg: "square",
	},
	de: {
		pl: "square",
	},
	nl: {},
	pl: {
		al: "avenue",
		pl: "square",
	},
	en: {
		place: null,
		pl: null,
		cr: "road",
	},
	us: {
		place: null,
		pl: null,
		cr: "road",
	},
	und: {
		c: "way",
		r: "way",
		place: "square",
		pl: "square",
		psg: "promenade",
	},
}

/**
 * Folds a raw thoroughfare token for class lookup: lowercase, strip diacritics,
 * fold `ß` to `ss`, `ł` to `l`, and `º` to `o`, and drop dots and slashes.
 */
function foldThoroughfareToken(token: string): string {
	return foldToken(token)
		.replaceAll("ß", "ss")
		.replaceAll("ł", "l")
		.replaceAll("º", "o")
		.replaceAll(/[.,/°]/gu, "")
		.trim()
}

/**
 * Reports whether `value` is a canonical {@link ThoroughfareClass} identifier.
 */
export function isThoroughfareClass(value: string): value is ThoroughfareClass {
	return THOROUGHFARE_CLASS_SET.has(value)
}

/**
 * Maps a single thoroughfare type token (full word or abbreviation) to its semantic
 * {@link ThoroughfareClass}, or `null` when the token isn't a recognized thoroughfare type.
 *
 * When `locale` is supplied (such as `"es"`, `"fr"`, `"it"`, `"us"`, `"en"`, `"de"`, `"nl"`, `"pl"`),
 * locale-specific rules resolve short or ambiguous abbreviations (`c`, `cr`, `psg`, `al`, `place`).
 */
export function thoroughfareClassOf(token: string, locale?: string): ThoroughfareClass | null {
	if (!token) return null

	const folded = foldThoroughfareToken(token)

	if (!folded) return null

	const lang = locale?.trim().toLowerCase().split(/[-_]/u)[0]

	if (lang && Object.hasOwn(LOCALE_THOROUGHFARE_OVERRIDES, lang)) {
		const overrides = LOCALE_THOROUGHFARE_OVERRIDES[lang]!

		if (Object.hasOwn(overrides, folded)) {
			return overrides[folded] ?? null
		}
	}

	return BASE_CLASS_BY_TERM.get(folded) ?? null
}
