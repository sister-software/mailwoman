// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * ISO 639-1 (alpha-2) and ISO 639-2/B (alpha-3b) language codes, label maps, and crosswalk predicates.
 */

import fixture from "./codes.fixture.json" with { type: "json" }

/**
 * A two-letter ISO 639-1 language code.
 */
export type Alpha2LanguageCode =
	| "aa"
	| "ab"
	| "af"
	| "ak"
	| "sq"
	| "am"
	| "ar"
	| "an"
	| "hy"
	| "as"
	| "av"
	| "ae"
	| "ay"
	| "az"
	| "ba"
	| "bm"
	| "eu"
	| "be"
	| "bn"
	| "bi"
	| "bs"
	| "br"
	| "bg"
	| "my"
	| "ca"
	| "ch"
	| "ce"
	| "zh"
	| "cu"
	| "cv"
	| "kw"
	| "co"
	| "cr"
	| "cs"
	| "da"
	| "dv"
	| "nl"
	| "dz"
	| "en"
	| "eo"
	| "et"
	| "ee"
	| "fo"
	| "fj"
	| "fi"
	| "fr"
	| "fy"
	| "ff"
	| "ka"
	| "de"
	| "gd"
	| "ga"
	| "gl"
	| "gv"
	| "el"
	| "gn"
	| "gu"
	| "ht"
	| "ha"
	| "he"
	| "hz"
	| "hi"
	| "ho"
	| "hr"
	| "hu"
	| "ig"
	| "is"
	| "io"
	| "ii"
	| "iu"
	| "ie"
	| "ia"
	| "id"
	| "ik"
	| "it"
	| "jv"
	| "ja"
	| "kl"
	| "kn"
	| "ks"
	| "kr"
	| "kk"
	| "km"
	| "ki"
	| "rw"
	| "ky"
	| "kv"
	| "kg"
	| "ko"
	| "kj"
	| "ku"
	| "lo"
	| "la"
	| "lv"
	| "li"
	| "ln"
	| "lt"
	| "lb"
	| "lu"
	| "lg"
	| "mk"
	| "mh"
	| "ml"
	| "mi"
	| "mr"
	| "ms"
	| "mg"
	| "mt"
	| "mn"
	| "na"
	| "nv"
	| "nr"
	| "nd"
	| "ng"
	| "ne"
	| "nn"
	| "nb"
	| "no"
	| "ny"
	| "oc"
	| "oj"
	| "or"
	| "om"
	| "os"
	| "pa"
	| "fa"
	| "pi"
	| "pl"
	| "pt"
	| "ps"
	| "qu"
	| "rm"
	| "ro"
	| "rn"
	| "ru"
	| "sg"
	| "sa"
	| "si"
	| "sk"
	| "sl"
	| "se"
	| "sm"
	| "sn"
	| "sd"
	| "so"
	| "st"
	| "es"
	| "sc"
	| "sr"
	| "ss"
	| "su"
	| "sw"
	| "sv"
	| "ty"
	| "ta"
	| "tt"
	| "te"
	| "tg"
	| "tl"
	| "th"
	| "bo"
	| "ti"
	| "to"
	| "tn"
	| "ts"
	| "tk"
	| "tr"
	| "tw"
	| "ug"
	| "uk"
	| "ur"
	| "uz"
	| "ve"
	| "vi"
	| "vo"
	| "cy"
	| "wa"
	| "wo"
	| "xh"
	| "yi"
	| "yo"
	| "za"
	| "zu"

/**
 * ISO 639-1 two-letter language code constants.
 */
export const Alpha2LanguageCode = {
	Afar: "aa",
	Abkhazian: "ab",
	Afrikaans: "af",
	Akan: "ak",
	Albanian: "sq",
	Amharic: "am",
	Arabic: "ar",
	Aragonese: "an",
	Armenian: "hy",
	Assamese: "as",
	Avaric: "av",
	Avestan: "ae",
	Aymara: "ay",
	Azerbaijani: "az",
	Bashkir: "ba",
	Bambara: "bm",
	Basque: "eu",
	Belarusian: "be",
	Bengali: "bn",
	Bislama: "bi",
	Bosnian: "bs",
	Breton: "br",
	Bulgarian: "bg",
	Burmese: "my",
	Catalan: "ca",
	Valencian: "ca",
	Chamorro: "ch",
	Chechen: "ce",
	Chinese: "zh",
	ChurchSlavic: "cu",
	OldSlavonic: "cu",
	ChurchSlavonic: "cu",
	OldBulgarian: "cu",
	OldChurchSlavonic: "cu",
	Chuvash: "cv",
	Cornish: "kw",
	Corsican: "co",
	Cree: "cr",
	Czech: "cs",
	Danish: "da",
	Divehi: "dv",
	Dhivehi: "dv",
	Maldivian: "dv",
	Dutch: "nl",
	Flemish: "nl",
	Dzongkha: "dz",
	English: "en",
	Esperanto: "eo",
	Estonian: "et",
	Ewe: "ee",
	Faroese: "fo",
	Fijian: "fj",
	Finnish: "fi",
	French: "fr",
	WesternFrisian: "fy",
	Fulah: "ff",
	Georgian: "ka",
	German: "de",
	Gaelic: "gd",
	ScottishGaelic: "gd",
	Irish: "ga",
	Galician: "gl",
	Manx: "gv",
	GreekModern_1453: "el",
	Guarani: "gn",
	Gujarati: "gu",
	Haitian: "ht",
	HaitianCreole: "ht",
	Hausa: "ha",
	Hebrew: "he",
	Herero: "hz",
	Hindi: "hi",
	HiriMotu: "ho",
	Croatian: "hr",
	Hungarian: "hu",
	Igbo: "ig",
	Icelandic: "is",
	Ido: "io",
	SichuanYi: "ii",
	Nuosu: "ii",
	Inuktitut: "iu",
	Interlingue: "ie",
	Occidental: "ie",
	InterlinguaInternationalAuxiliaryLanguageAssociation: "ia",
	Indonesian: "id",
	Inupiaq: "ik",
	Italian: "it",
	Javanese: "jv",
	Japanese: "ja",
	Kalaallisut: "kl",
	Greenlandic: "kl",
	Kannada: "kn",
	Kashmiri: "ks",
	Kanuri: "kr",
	Kazakh: "kk",
	CentralKhmer: "km",
	Kikuyu: "ki",
	Gikuyu: "ki",
	Kinyarwanda: "rw",
	Kirghiz: "ky",
	Kyrgyz: "ky",
	Komi: "kv",
	Kongo: "kg",
	Korean: "ko",
	Kuanyama: "kj",
	Kwanyama: "kj",
	Kurdish: "ku",
	Lao: "lo",
	Latin: "la",
	Latvian: "lv",
	Limburgan: "li",
	Limburger: "li",
	Limburgish: "li",
	Lingala: "ln",
	Lithuanian: "lt",
	Luxembourgish: "lb",
	Letzeburgesch: "lb",
	LubaKatanga: "lu",
	Ganda: "lg",
	Macedonian: "mk",
	Marshallese: "mh",
	Malayalam: "ml",
	Maori: "mi",
	Marathi: "mr",
	Malay: "ms",
	Malagasy: "mg",
	Maltese: "mt",
	Mongolian: "mn",
	Nauru: "na",
	Navajo: "nv",
	Navaho: "nv",
	NdebeleSouth: "nr",
	SouthNdebele: "nr",
	NdebeleNorth: "nd",
	NorthNdebele: "nd",
	Ndonga: "ng",
	Nepali: "ne",
	NorwegianNynorsk: "nn",
	NynorskNorwegian: "nn",
	Norwegian: "no",
	Chichewa: "ny",
	Chewa: "ny",
	Nyanja: "ny",
	OccitanPost_1500: "oc",
	Ojibwa: "oj",
	Oriya: "or",
	Oromo: "om",
	Ossetian: "os",
	Ossetic: "os",
	Panjabi: "pa",
	Punjabi: "pa",
	Persian: "fa",
	Pali: "pi",
	Polish: "pl",
	Portuguese: "pt",
	Pushto: "ps",
	Pashto: "ps",
	Quechua: "qu",
	Romansh: "rm",
	Romanian: "ro",
	Moldavian: "ro",
	Moldovan: "ro",
	Rundi: "rn",
	Russian: "ru",
	Sango: "sg",
	Sanskrit: "sa",
	Sinhala: "si",
	Sinhalese: "si",
	Slovak: "sk",
	Slovenian: "sl",
	NorthernSami: "se",
	Samoan: "sm",
	Shona: "sn",
	Sindhi: "sd",
	Somali: "so",
	SothoSouthern: "st",
	Spanish: "es",
	Castilian: "es",
	Sardinian: "sc",
	Serbian: "sr",
	Swati: "ss",
	Sundanese: "su",
	Swahili: "sw",
	Swedish: "sv",
	Tahitian: "ty",
	Tamil: "ta",
	Tatar: "tt",
	Telugu: "te",
	Tajik: "tg",
	Tagalog: "tl",
	Thai: "th",
	Tibetan: "bo",
	Tigrinya: "ti",
	TongaTongaIslands: "to",
	Tswana: "tn",
	Tsonga: "ts",
	Turkmen: "tk",
	Turkish: "tr",
	Twi: "tw",
	Uighur: "ug",
	Uyghur: "ug",
	Ukrainian: "uk",
	Urdu: "ur",
	Uzbek: "uz",
	Venda: "ve",
	Vietnamese: "vi",
	Welsh: "cy",
	Walloon: "wa",
	Wolof: "wo",
	Xhosa: "xh",
	Yiddish: "yi",
	Yoruba: "yo",
	Zhuang: "za",
	Chuang: "za",
	Zulu: "zu",
} as const satisfies Record<string, Alpha2LanguageCode>

/**
 * A three-letter ISO 639-2/B bibliographic language code.
 */
export type Alpha3bLanguageCode =
	| "aar"
	| "abk"
	| "afr"
	| "aka"
	| "alb"
	| "sqi"
	| "amh"
	| "ara"
	| "arg"
	| "arm"
	| "hye"
	| "asm"
	| "ava"
	| "ave"
	| "aym"
	| "aze"
	| "bak"
	| "bam"
	| "baq"
	| "eus"
	| "bel"
	| "ben"
	| "bis"
	| "bos"
	| "bre"
	| "bul"
	| "bur"
	| "mya"
	| "cat"
	| "cha"
	| "che"
	| "chi"
	| "zho"
	| "chu"
	| "chv"
	| "cor"
	| "cos"
	| "cre"
	| "cze"
	| "ces"
	| "dan"
	| "div"
	| "dut"
	| "nld"
	| "dzo"
	| "eng"
	| "epo"
	| "est"
	| "ewe"
	| "fao"
	| "fij"
	| "fin"
	| "fre"
	| "fra"
	| "fry"
	| "ful"
	| "geo"
	| "kat"
	| "ger"
	| "deu"
	| "gla"
	| "gle"
	| "glg"
	| "glv"
	| "gre"
	| "ell"
	| "grn"
	| "guj"
	| "hat"
	| "hau"
	| "heb"
	| "her"
	| "hin"
	| "hmo"
	| "hrv"
	| "hun"
	| "ibo"
	| "ice"
	| "isl"
	| "ido"
	| "iii"
	| "iku"
	| "ile"
	| "ina"
	| "ind"
	| "ipk"
	| "ita"
	| "jav"
	| "jpn"
	| "kal"
	| "kan"
	| "kas"
	| "kau"
	| "kaz"
	| "khm"
	| "kik"
	| "kin"
	| "kir"
	| "kom"
	| "kon"
	| "kor"
	| "kua"
	| "kur"
	| "lao"
	| "lat"
	| "lav"
	| "lim"
	| "lin"
	| "lit"
	| "ltz"
	| "lub"
	| "lug"
	| "mac"
	| "mkd"
	| "mah"
	| "mal"
	| "mao"
	| "mri"
	| "mar"
	| "may"
	| "msa"
	| "mlg"
	| "mlt"
	| "mon"
	| "nau"
	| "nav"
	| "nbl"
	| "nde"
	| "ndo"
	| "nep"
	| "nno"
	| "nob"
	| "nor"
	| "nya"
	| "oci"
	| "oji"
	| "ori"
	| "orm"
	| "oss"
	| "pan"
	| "per"
	| "fas"
	| "pli"
	| "pol"
	| "por"
	| "pus"
	| "que"
	| "roh"
	| "rum"
	| "ron"
	| "run"
	| "rus"
	| "sag"
	| "san"
	| "sin"
	| "slo"
	| "slk"
	| "slv"
	| "sme"
	| "smo"
	| "sna"
	| "snd"
	| "som"
	| "sot"
	| "spa"
	| "srd"
	| "srp"
	| "ssw"
	| "sun"
	| "swa"
	| "swe"
	| "tah"
	| "tam"
	| "tat"
	| "tel"
	| "tgk"
	| "tgl"
	| "tha"
	| "tib"
	| "bod"
	| "tir"
	| "ton"
	| "tsn"
	| "tso"
	| "tuk"
	| "tur"
	| "twi"
	| "uig"
	| "ukr"
	| "urd"
	| "uzb"
	| "ven"
	| "vie"
	| "vol"
	| "wel"
	| "cym"
	| "wln"
	| "wol"
	| "xho"
	| "yid"
	| "yor"
	| "zha"
	| "zul"

/**
 * Any ISO 639-1, ISO 639-2/B, or wildcard language code.
 */
export type LanguageCode = Alpha2LanguageCode | Alpha3bLanguageCode | "all"

/**
 * Maps an ISO 639-1 code to its English label list.
 */
export const Alpha2LabelMap: ReadonlyMap<Alpha2LanguageCode, string[]> = new Map(
	fixture.a2Labels as Array<[Alpha2LanguageCode, string[]]>
)

/**
 * Maps an ISO 639-2/B code to its English label list.
 */
export const Alpha3bLabelMap: ReadonlyMap<Alpha3bLanguageCode, string[]> = new Map(
	fixture.a3Labels as Array<[Alpha3bLanguageCode, string[]]>
)

/**
 * Maps an ISO 639-1 code to its ISO 639-2/B bibliographic code.
 */
export const Alpha2ToAlpha3b: ReadonlyMap<Alpha2LanguageCode, Alpha3bLanguageCode> = new Map(
	fixture.a2To3 as Array<[Alpha2LanguageCode, Alpha3bLanguageCode]>
)

/**
 * Maps an ISO 639-2/B bibliographic code to its ISO 639-1 code.
 */
export const Alpha3bToAlpha2: ReadonlyMap<Alpha3bLanguageCode, Alpha2LanguageCode> = new Map(
	fixture.a3To2 as Array<[Alpha3bLanguageCode, Alpha2LanguageCode]>
)

/**
 * Type-predicate to determine if a string is a valid ISO 639-1 language code.
 */
export function isAlpha2LanguageCode(value: string): value is Alpha2LanguageCode {
	return Alpha2LabelMap.has(value as Alpha2LanguageCode)
}

/**
 * Type-predicate to determine if a string is a valid ISO 639-2 language code.
 */
export function isAlpha3bLanguageCode(value: string): value is Alpha3bLanguageCode {
	return Alpha3bLabelMap.has(value as Alpha3bLanguageCode)
}

/**
 * Pluck the language label from the language code.
 */
export function pluckLanguageLabel(languageCodeLike: string, fallback: string = languageCodeLike): string {
	if (isAlpha2LanguageCode(languageCodeLike)) {
		return Alpha2LabelMap.get(languageCodeLike)![0]!
	}

	if (isAlpha3bLanguageCode(languageCodeLike)) {
		return Alpha3bLabelMap.get(languageCodeLike)![0]!
	}

	return fallback
}
