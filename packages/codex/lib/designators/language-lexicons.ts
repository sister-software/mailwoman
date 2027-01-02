// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   Shared language-level postal designator rows reused by two or more country tables.
 *
 *   Keeping identical rows here eliminates cross-country copy-paste drift while each
 *   country table retains full control over row selection and ordering.
 */

import {
	composedNearAskerSource,
	type DesignatorConcept,
	type DesignatorPosition,
	makeDesignatorRow,
	type PostalDesignatorRow,
	WIKTIONARY,
} from "#designators/concepts"

const r = (
	ctx: Pick<PostalDesignatorRow, "script" | "language">,
	spelling: string,
	abbreviations: string[],
	position: DesignatorPosition,
	concept: DesignatorConcept,
	source: string
): PostalDesignatorRow => makeDesignatorRow(ctx, { spelling, abbreviations, position, concept, source })

const AR_ARAB_DESIGNATORS_CTX = { script: "Arab", language: "ar" } as const

/**
 * Shared `ar` (`Arab`) designator rows.
 */
export const AR_ARAB_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	near: r(AR_ARAB_DESIGNATORS_CTX, "بالقرب من", [], "prefix", "near", `${WIKTIONARY}near`),
	building: r(AR_ARAB_DESIGNATORS_CTX, "مبنى", [], "prefix", "building", `${WIKTIONARY}مبنى`),
	apartment: r(AR_ARAB_DESIGNATORS_CTX, "شقة", [], "prefix", "apartment", `${WIKTIONARY}شقة`),
	floor: r(AR_ARAB_DESIGNATORS_CTX, "طابق", [], "prefix", "floor", `${WIKTIONARY}طابق`),
	near_2: r(AR_ARAB_DESIGNATORS_CTX, "قرب", [], "prefix", "near", `${WIKTIONARY}قرب`),
	beside: r(AR_ARAB_DESIGNATORS_CTX, "بجانب", [], "prefix", "beside", `${WIKTIONARY}بجانب`),
}

const DE_LATN_DESIGNATORS_CTX = { script: "Latn", language: "de" } as const

/**
 * Shared `de` (`Latn`) designator rows.
 */
export const DE_LATN_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	floor_obergeschoss: r(
		DE_LATN_DESIGNATORS_CTX,
		"OBERGESCHOSS",
		["OG"],
		"prefix",
		"floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	ground_floor_erdgeschoss: r(
		DE_LATN_DESIGNATORS_CTX,
		"ERDGESCHOSS",
		["EG"],
		"prefix",
		"ground_floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	basement_untergeschoss: r(
		DE_LATN_DESIGNATORS_CTX,
		"UNTERGESCHOSS",
		["UG"],
		"prefix",
		"basement",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	floor_dachgeschoss: r(
		DE_LATN_DESIGNATORS_CTX,
		"DACHGESCHOSS",
		["DG"],
		"prefix",
		"floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	mezzanine_zwischengeschoss: r(
		DE_LATN_DESIGNATORS_CTX,
		"ZWISCHENGESCHOSS",
		["ZG"],
		"prefix",
		"mezzanine",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	near_in_der_nahe_von: r(
		DE_LATN_DESIGNATORS_CTX,
		"in der Nähe von",
		["in der Nähe"],
		"prefix",
		"near",
		`${WIKTIONARY}in_der_Nähe`
	),
	near_bei: r(DE_LATN_DESIGNATORS_CTX, "bei", [], "prefix", "near", `${WIKTIONARY}bei`),
	beside_neben: r(DE_LATN_DESIGNATORS_CTX, "neben", [], "prefix", "beside", `${WIKTIONARY}neben`),
	opposite_gegenuber: r(DE_LATN_DESIGNATORS_CTX, "gegenüber", [], "prefix", "opposite", `${WIKTIONARY}gegenüber`),
	apartment_wohnung: r(
		DE_LATN_DESIGNATORS_CTX,
		"Wohnung",
		["Whg."],
		"prefix",
		"apartment",
		`${WIKTIONARY}apartment#Translations and https://en.wiktionary.org/wiki/Whg.`
	),
	building_gebaude: r(
		DE_LATN_DESIGNATORS_CTX,
		"Gebäude",
		[],
		"prefix",
		"building",
		`${WIKTIONARY}building#Translations`
	),
	entrance_eingang: r(
		DE_LATN_DESIGNATORS_CTX,
		"Eingang",
		[],
		"prefix",
		"entrance",
		`${WIKTIONARY}entrance#Translations`
	),
	staircase_aufgang: r(DE_LATN_DESIGNATORS_CTX, "Aufgang", [], "prefix", "staircase", `${WIKTIONARY}Aufgang`),
	near_asker_in_meiner_nahe: r(
		DE_LATN_DESIGNATORS_CTX,
		"in meiner Nähe",
		[],
		"standalone",
		"near_asker",
		composedNearAskerSource("in der Nähe", "meiner")
	),
}

const EN_LATN_DESIGNATORS_CTX = { script: "Latn", language: "en" } as const

/**
 * Shared `en` (`Latn`) designator rows.
 */
export const EN_LATN_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	near_near: r(EN_LATN_DESIGNATORS_CTX, "near", [], "prefix", "near", `${WIKTIONARY}near`),
	beside_next_to: r(EN_LATN_DESIGNATORS_CTX, "next to", [], "prefix", "beside", `${WIKTIONARY}next_to`),
	near_asker_near_me: r(
		EN_LATN_DESIGNATORS_CTX,
		"near me",
		[],
		"standalone",
		"near_asker",
		composedNearAskerSource("near", "me")
	),
	in_in: r(EN_LATN_DESIGNATORS_CTX, "in", [], "prefix", "in", `${WIKTIONARY}in`),
	floor_floor: r(
		EN_LATN_DESIGNATORS_CTX,
		"FLOOR",
		["FL", "FLR", "LEVEL", "LVL"],
		"prefix",
		"floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	basement_basement: r(
		EN_LATN_DESIGNATORS_CTX,
		"BASEMENT",
		["BSMT", "B"],
		"prefix",
		"basement",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	penthouse_penthouse: r(
		EN_LATN_DESIGNATORS_CTX,
		"PENTHOUSE",
		["PH"],
		"prefix",
		"penthouse",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	ground_floor_ground: r(
		EN_LATN_DESIGNATORS_CTX,
		"GROUND",
		["G", "GROUND FLOOR", "GF"],
		"prefix",
		"ground_floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	basement_lower_ground: r(
		EN_LATN_DESIGNATORS_CTX,
		"LOWER GROUND",
		["LG"],
		"prefix",
		"basement",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	mezzanine_upper_ground: r(
		EN_LATN_DESIGNATORS_CTX,
		"UPPER GROUND",
		["UG"],
		"prefix",
		"mezzanine",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	mezzanine_mezzanine: r(
		EN_LATN_DESIGNATORS_CTX,
		"MEZZANINE",
		["MEZZ", "M"],
		"prefix",
		"mezzanine",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	rooftop_roof: r(
		EN_LATN_DESIGNATORS_CTX,
		"ROOF",
		["RF"],
		"prefix",
		"rooftop",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	near_near_2: r(EN_LATN_DESIGNATORS_CTX, "near", [], "prefix", "near", `${WIKTIONARY}near`),
	beside_next_to_2: r(EN_LATN_DESIGNATORS_CTX, "next to", [], "prefix", "beside", `${WIKTIONARY}next_to`),
	beside_beside: r(EN_LATN_DESIGNATORS_CTX, "beside", [], "prefix", "beside", `${WIKTIONARY}beside`),
	opposite_opposite: r(EN_LATN_DESIGNATORS_CTX, "opposite", [], "prefix", "opposite", `${WIKTIONARY}opposite`),
	in_in_2: r(EN_LATN_DESIGNATORS_CTX, "in", [], "prefix", "in", `${WIKTIONARY}in`),
	at_at: r(EN_LATN_DESIGNATORS_CTX, "at", [], "prefix", "at", `${WIKTIONARY}at`),
	on_on: r(EN_LATN_DESIGNATORS_CTX, "on", [], "prefix", "on", `${WIKTIONARY}on`),
	near_asker_near_me_2: r(
		EN_LATN_DESIGNATORS_CTX,
		"near me",
		[],
		"standalone",
		"near_asker",
		composedNearAskerSource("near", "me")
	),
	near_near_3: r(EN_LATN_DESIGNATORS_CTX, "near", [], "prefix", "near", `${WIKTIONARY}near#Translations`),
}

const ES_LATN_DESIGNATORS_CTX = { script: "Latn", language: "es" } as const

/**
 * Shared `es` (`Latn`) designator rows.
 */
export const ES_LATN_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	building_edificio: r(ES_LATN_DESIGNATORS_CTX, "Edificio", [], "prefix", "building", `${WIKTIONARY}edificio`),
	tower_torre: r(ES_LATN_DESIGNATORS_CTX, "Torre", [], "prefix", "tower", `${WIKTIONARY}torre`),
	room_sala: r(ES_LATN_DESIGNATORS_CTX, "Sala", [], "prefix", "room", `${WIKTIONARY}sala`),
	unit_casa: r(ES_LATN_DESIGNATORS_CTX, "Casa", [], "prefix", "unit", `${WIKTIONARY}casa`),
	unit_lote: r(ES_LATN_DESIGNATORS_CTX, "Lote", [], "prefix", "unit", `${WIKTIONARY}lote`),
	block_manzana: r(ES_LATN_DESIGNATORS_CTX, "Manzana", [], "prefix", "block", `${WIKTIONARY}manzana`),
	ground_floor_planta_baja: r(
		ES_LATN_DESIGNATORS_CTX,
		"Planta baja",
		[],
		"prefix",
		"ground_floor",
		`${WIKTIONARY}ground_floor`
	),
	basement_sotano: r(ES_LATN_DESIGNATORS_CTX, "Sótano", [], "prefix", "basement", `${WIKTIONARY}basement`),
	floor_atico: r(ES_LATN_DESIGNATORS_CTX, "Ático", [], "prefix", "floor", `${WIKTIONARY}penthouse`),
	number_sign_s_n: r(ES_LATN_DESIGNATORS_CTX, "S/N", [], "standalone", "number_sign", `${WIKTIONARY}s%2Fn`),
	near_cerca_de: r(ES_LATN_DESIGNATORS_CTX, "cerca de", [], "prefix", "near", `${WIKTIONARY}cerca_de`),
	near_asker_cerca_de_mi: r(
		ES_LATN_DESIGNATORS_CTX,
		"cerca de mí",
		[],
		"standalone",
		"near_asker",
		composedNearAskerSource("cerca de", "m%C3%AD")
	),
	beside_junto_a: r(ES_LATN_DESIGNATORS_CTX, "junto a", [], "prefix", "beside", `${WIKTIONARY}junto_a`),
	opposite_frente_a: r(ES_LATN_DESIGNATORS_CTX, "frente a", [], "prefix", "opposite", `${WIKTIONARY}frente_a`),
	in_en: r(ES_LATN_DESIGNATORS_CTX, "en", [], "prefix", "in", `${WIKTIONARY}en`),
	floor_piso: r(ES_LATN_DESIGNATORS_CTX, "Piso", [], "prefix", "floor", `${WIKTIONARY}floor`),
	distance_unit_metros: r(
		ES_LATN_DESIGNATORS_CTX,
		"metros",
		["metro"],
		"suffix",
		"distance_unit",
		`${WIKTIONARY}metro`
	),
	direction_norte: r(ES_LATN_DESIGNATORS_CTX, "norte", [], "standalone", "direction", `${WIKTIONARY}norte`),
	direction_sur: r(ES_LATN_DESIGNATORS_CTX, "sur", [], "standalone", "direction", `${WIKTIONARY}sur`),
	direction_este: r(ES_LATN_DESIGNATORS_CTX, "este", [], "standalone", "direction", `${WIKTIONARY}este`),
	direction_oeste: r(ES_LATN_DESIGNATORS_CTX, "oeste", [], "standalone", "direction", `${WIKTIONARY}oeste`),
	side_mano_izquierda: r(
		ES_LATN_DESIGNATORS_CTX,
		"mano izquierda",
		[],
		"standalone",
		"side",
		`${WIKTIONARY}mano_izquierda and https://en.wiktionary.org/wiki/left`
	),
	side_costado_norte: r(
		ES_LATN_DESIGNATORS_CTX,
		"costado norte",
		[],
		"prefix",
		"side",
		`${WIKTIONARY}costado and https://en.wiktionary.org/wiki/norte`
	),
	at_del: r(
		ES_LATN_DESIGNATORS_CTX,
		"del",
		[],
		"prefix",
		"at",
		`${WIKTIONARY}del and https://www.nacion.com/viva/periodista-de-argentina-expone-el-enigma-de-las/7UZ7CNFW3JCOHANZJAIF7MFKRY/story/`
	),
	at_de_la: r(
		ES_LATN_DESIGNATORS_CTX,
		"de la",
		[],
		"prefix",
		"at",
		"https://www.nacion.com/viva/periodista-de-argentina-expone-el-enigma-de-las/7UZ7CNFW3JCOHANZJAIF7MFKRY/story/"
	),
	beside_contiguo_a: r(ES_LATN_DESIGNATORS_CTX, "contiguo a", [], "prefix", "beside", `${WIKTIONARY}adjacent`),
}

const FR_LATN_DESIGNATORS_CTX = { script: "Latn", language: "fr" } as const

/**
 * Shared `fr` (`Latn`) designator rows.
 */
export const FR_LATN_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	floor_etage: r(
		FR_LATN_DESIGNATORS_CTX,
		"ÉTAGE",
		["ETAGE", "ÉT", "ET"],
		"prefix",
		"floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	ground_floor_rdc: r(
		FR_LATN_DESIGNATORS_CTX,
		"RDC",
		["REZ-DE-CHAUSSÉE", "REZ-DE-CHAUSSEE", "REZ DE CHAUSSEE"],
		"prefix",
		"ground_floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	basement_sous_sol: r(
		FR_LATN_DESIGNATORS_CTX,
		"SOUS-SOL",
		["SOUS SOL", "SS"],
		"prefix",
		"basement",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	mezzanine_entresol: r(
		FR_LATN_DESIGNATORS_CTX,
		"ENTRESOL",
		[],
		"prefix",
		"mezzanine",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	near_pres_de: r(FR_LATN_DESIGNATORS_CTX, "près de", [], "prefix", "near", `${WIKTIONARY}près_de`),
	beside_a_cote_de: r(FR_LATN_DESIGNATORS_CTX, "à côté de", [], "prefix", "beside", `${WIKTIONARY}à_côté_de`),
	opposite_en_face_de: r(FR_LATN_DESIGNATORS_CTX, "en face de", [], "prefix", "opposite", `${WIKTIONARY}en_face_de`),
	in_dans: r(FR_LATN_DESIGNATORS_CTX, "dans", [], "prefix", "in", `${WIKTIONARY}dans`),
	near_asker_pres_de_moi: r(
		FR_LATN_DESIGNATORS_CTX,
		"près de moi",
		[],
		"standalone",
		"near_asker",
		composedNearAskerSource("près de", "moi")
	),
}

const IT_LATN_DESIGNATORS_CTX = { script: "Latn", language: "it" } as const

/**
 * Shared `it` (`Latn`) designator rows.
 */
export const IT_LATN_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	floor_piano: r(
		IT_LATN_DESIGNATORS_CTX,
		"PIANO",
		[],
		"prefix",
		"floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	ground_floor_piano_terra: r(
		IT_LATN_DESIGNATORS_CTX,
		"PIANO TERRA",
		["PT"],
		"prefix",
		"ground_floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	basement_seminterrato: r(
		IT_LATN_DESIGNATORS_CTX,
		"SEMINTERRATO",
		[],
		"prefix",
		"basement",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	floor_attico: r(
		IT_LATN_DESIGNATORS_CTX,
		"ATTICO",
		[],
		"prefix",
		"floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	near_vicino_a: r(IT_LATN_DESIGNATORS_CTX, "vicino a", [], "prefix", "near", `${WIKTIONARY}vicino`),
	beside_accanto_a: r(IT_LATN_DESIGNATORS_CTX, "accanto a", [], "prefix", "beside", `${WIKTIONARY}accanto`),
	opposite_di_fronte_a: r(
		IT_LATN_DESIGNATORS_CTX,
		"di fronte a",
		[],
		"prefix",
		"opposite",
		`${WIKTIONARY}opposite#Translations`
	),
	near_asker_vicino_a_me: r(
		IT_LATN_DESIGNATORS_CTX,
		"vicino a me",
		[],
		"standalone",
		"near_asker",
		composedNearAskerSource("vicino a", "me")
	),
}

const MS_LATN_DESIGNATORS_CTX = { script: "Latn", language: "ms" } as const

/**
 * Shared `ms` (`Latn`) designator rows.
 */
export const MS_LATN_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	near_dekat: r(MS_LATN_DESIGNATORS_CTX, "dekat", [], "prefix", "near", `${WIKTIONARY}dekat`),
	near_asker_dekat_saya: r(
		MS_LATN_DESIGNATORS_CTX,
		"dekat saya",
		[],
		"standalone",
		"near_asker",
		composedNearAskerSource("near", "saya")
	),
}

const NL_LATN_DESIGNATORS_CTX = { script: "Latn", language: "nl" } as const

/**
 * Shared `nl` (`Latn`) designator rows.
 */
export const NL_LATN_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	floor_verdieping: r(
		NL_LATN_DESIGNATORS_CTX,
		"VERDIEPING",
		["VERD"],
		"prefix",
		"floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	ground_floor_begane_grond: r(
		NL_LATN_DESIGNATORS_CTX,
		"BEGANE GROND",
		["BG"],
		"prefix",
		"ground_floor",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	basement_kelder: r(
		NL_LATN_DESIGNATORS_CTX,
		"KELDER",
		[],
		"prefix",
		"basement",
		"packages/codex/lib/designators/level-semantics.ts, common building usage with no published authority"
	),
	near_nabij: r(NL_LATN_DESIGNATORS_CTX, "nabij", [], "prefix", "near", `${WIKTIONARY}nabij`),
	near_bij: r(NL_LATN_DESIGNATORS_CTX, "bij", [], "prefix", "near", `${WIKTIONARY}bij`),
	beside_naast: r(NL_LATN_DESIGNATORS_CTX, "naast", [], "prefix", "beside", `${WIKTIONARY}naast`),
	opposite_tegenover: r(NL_LATN_DESIGNATORS_CTX, "tegenover", [], "prefix", "opposite", `${WIKTIONARY}tegenover`),
	near_in_de_buurt_van: r(
		NL_LATN_DESIGNATORS_CTX,
		"in de buurt van",
		["in de buurt"],
		"prefix",
		"near",
		`${WIKTIONARY}buurt`
	),
}

const SV_LATN_DESIGNATORS_CTX = { script: "Latn", language: "sv" } as const

/**
 * Shared `sv` (`Latn`) designator rows.
 */
export const SV_LATN_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	apartment_lagenhet: r(SV_LATN_DESIGNATORS_CTX, "Lägenhet", ["Lgh"], "prefix", "apartment", `${WIKTIONARY}lägenhet`),
	floor_vaning: r(SV_LATN_DESIGNATORS_CTX, "VÅNING", ["VANING"], "prefix", "floor", `${WIKTIONARY}våning`),
	ground_floor_bottenvaning: r(
		SV_LATN_DESIGNATORS_CTX,
		"BOTTENVÅNING",
		["BOTTENVANING", "BV"],
		"prefix",
		"ground_floor",
		`${WIKTIONARY}våning`
	),
	basement_kallare: r(SV_LATN_DESIGNATORS_CTX, "KÄLLARE", ["KALLARE"], "prefix", "basement", `${WIKTIONARY}våning`),
}

const ZH_HANS_DESIGNATORS_CTX = { script: "Hans", language: "zh" } as const

/**
 * Shared `zh` (`Hans`) designator rows.
 */
export const ZH_HANS_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	near: r(ZH_HANS_DESIGNATORS_CTX, "附近", [], "suffix", "near", `${WIKTIONARY}附近`),
	beside: r(ZH_HANS_DESIGNATORS_CTX, "旁边", [], "suffix", "beside", `${WIKTIONARY}旁边`),
	opposite: r(ZH_HANS_DESIGNATORS_CTX, "对面", [], "suffix", "opposite", `${WIKTIONARY}对面`),
	near_asker: r(
		ZH_HANS_DESIGNATORS_CTX,
		"我附近",
		[],
		"standalone",
		"near_asker",
		composedNearAskerSource("near", "我")
	),
}

const ZH_HANT_DESIGNATORS_CTX = { script: "Hant", language: "zh" } as const

/**
 * Shared `zh` (`Hant`) designator rows.
 */
export const ZH_HANT_DESIGNATORS: Readonly<Record<string, PostalDesignatorRow>> = {
	floor: r(ZH_HANT_DESIGNATORS_CTX, "樓", [], "suffix", "floor", `${WIKTIONARY}樓`),
	near: r(ZH_HANT_DESIGNATORS_CTX, "附近", [], "suffix", "near", `${WIKTIONARY}附近`),
	beside: r(ZH_HANT_DESIGNATORS_CTX, "旁邊", [], "suffix", "beside", `${WIKTIONARY}旁边`),
	opposite: r(ZH_HANT_DESIGNATORS_CTX, "對面", [], "suffix", "opposite", `${WIKTIONARY}对面`),
	near_asker: r(
		ZH_HANT_DESIGNATORS_CTX,
		"我附近",
		[],
		"standalone",
		"near_asker",
		composedNearAskerSource("near", "我")
	),
}
