// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Dual-regime addressing conventions for the six MOIS K-Address international
 * rollout partner countries: Botswana (`BW`), Ethiopia (`ET`), Kyrgyzstan (`KG`),
 * Mongolia (`MN`), Tanzania (`TZ`), and Uzbekistan (`UZ`).
 *
 * Each entry keeps verified primary citations from `LAYOUT_CITATIONS` and
 * `UPU_PAS_LAYOUT_RECORDS` alongside archived UPU S42 SAFD records (`S42_LAYOUT_RECORDS`).
 * Active rendering tables and support promises stay unchanged.
 */

import { addr, numberFirstStreet, numberLastStreet, SLOTS } from "#address/layout"
import { layoutCitationForCountry, layoutForCountry } from "#address/layouts"
import { S42_LAYOUT_RECORDS } from "#address/layouts/s42"
import { joinRendering, renderAddress, type ComponentDict } from "#address/render"
import { BW_ADDRESSING_CONVENTION, formatBotswanaAddress } from "#bw/conventions"
import { COUNTRY_SCRIPTS, type ScriptCode } from "#country/writing-systems"
import { AddressingRegime, type DualRegimeCountryConvention, type KAddressPartnerCountry } from "#k-address/types"

const { attention, country, dependent_locality, locality, postcode, region, subregion, venue } = SLOTS

function scriptsWithLatin(code: KAddressPartnerCountry): readonly ScriptCode[] {
	const base = COUNTRY_SCRIPTS[code] ?? []

	return base.includes("Latn") ? base : [...base, "Latn"]
}

const ET_K_ADDRESS_LAYOUT = addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${country}`

const KG_K_ADDRESS_LAYOUT = addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${region}
${country}`

const MN_K_ADDRESS_LAYOUT = addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${subregion}
${locality} ${postcode}
${country}`

const TZ_K_ADDRESS_LAYOUT = addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${postcode} ${locality}
${subregion}
${region}
${country}`

const UZ_K_ADDRESS_LAYOUT = addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${subregion}
${region}
${country}`

/**
 * Dual-regime addressing convention table keyed by ISO 3166-1 alpha-2 country code
 * for all six K-Address international rollout partner countries.
 *
 * @public
 */
export const K_ADDRESS_CONVENTIONS: Readonly<Record<KAddressPartnerCountry, DualRegimeCountryConvention>> = {
	BW: BW_ADDRESSING_CONVENTION,
	ET: {
		country: "ET",
		name: "Ethiopia",
		scripts: scriptsWithLatin("ET"),
		postcodePattern: /^\d{4}$/u,
		postcodePlacement: "before-locality",
		supportsSubNumber: true,
		legacyRegime: {
			summary:
				"Sub-city (`kifle ketema`), woreda, kebele, and house-number addressing (`K. 3 W.47 house no 268`, `1000 ADDIS ABABA`) in Ge'ez (`Ethi`) and Latin (`Latn`).",
			roadFirst: false,
			localAdminUnits: ["Sub-City", "Kifle Ketema", "Woreda", "Wereda", "Kebele", "ክፍለ ከተማ", "ወረዳ", "ቀበሌ"],
			streetTypes: ["Street", "Road", "Avenue", "ጎዳና", "መንገድ"],
			layout: layoutForCountry("ET")!,
			examples: [
				"K. 3 W.47 house no 268, 1000 ADDIS ABABA, ETHIOPIA",
				"Bole Sub-City, Woreda 03, House No 268, 1000 Addis Ababa",
			],
		},
		kAddressRegime: {
			summary:
				"ISO 19160-1 and K-Address road-name plus building-number addressing paired with sub-city and four-digit Ethiopian postcode.",
			roadFirst: true,
			localAdminUnits: ["Sub-City", "Woreda", "ክፍለ ከተማ", "ወረዳ"],
			streetTypes: ["Road", "Street", "Avenue", "Boulevard", "ጎዳና", "መንገድ"],
			layout: ET_K_ADDRESS_LAYOUT,
			examples: ["Bole Road 14-2, Bole Sub-City, 1000 Addis Ababa, Ethiopia"],
		},
		primaryCitation: layoutCitationForCountry("ET")!,
		s42Record: S42_LAYOUT_RECORDS["ET"] ?? null,
		cooperationNote:
			"Ethiopia holds a K-Address cooperation agreement with South Korea's MOIS; UPU S42 lists no Ethiopia SAFD, so active postal conventions cite UPU PAS `ethEn.pdf` (2002-7).",
	},
	KG: {
		country: "KG",
		name: "Kyrgyzstan",
		scripts: scriptsWithLatin("KG"),
		postcodePattern: /^\d{6}$/u,
		postcodePlacement: "before-locality",
		supportsSubNumber: true,
		legacyRegime: {
			summary:
				"Microdistrict (`микрорайон` / `кичи район`), street (`көчө` / `улица`), house/apartment (`д.`, `кв.`, `үй`, `батир`), and oblast addressing with six-digit postcode.",
			roadFirst: false,
			localAdminUnits: ["микрорайон", "кичи район", "область", "облусу", "район"],
			streetTypes: ["көчөсү", "көчө", "проспектиси", "улица", "ул.", "проспект", "пр.", "Avenue", "str."],
			layout: layoutForCountry("KG")!,
			examples: ["193, Avenue Chuy, apt. 28, 720001 BISHKEK, KYRGYZSTAN", "7 микрорайон, д. 24, кв. 12, 720028 Бишкек"],
		},
		kAddressRegime: {
			summary:
				"ISO 19160-1 and K-Address road-name plus building-number addressing in Kyrgyz Cyrillic and Latin transliteration with six-digit postcode.",
			roadFirst: true,
			localAdminUnits: ["район", "область", "облусу"],
			streetTypes: ["көчөсү", "проспектиси", "улица", "проспект", "Street", "Avenue"],
			layout: KG_K_ADDRESS_LAYOUT,
			examples: ["Chuy Avenue 193, 720001 Bishkek, Kyrgyzstan", "Чүй проспектиси 193, 720001 Бишкек, Кыргызстан"],
		},
		primaryCitation: layoutCitationForCountry("KG")!,
		s42Record: S42_LAYOUT_RECORDS["KG"] ?? null,
		cooperationNote:
			"Kyrgyzstan holds a K-Address cooperation agreement with South Korea's MOIS; UPU S42 lists no Kyrgyzstan SAFD, so active postal conventions cite UPU PAS `kgzEn.pdf` (2019-3).",
	},
	MN: {
		country: "MN",
		name: "Mongolia",
		scripts: scriptsWithLatin("MN"),
		postcodePattern: /^\d{5}(?:-\d{4})?$/u,
		postcodePlacement: "after-locality",
		supportsSubNumber: true,
		legacyRegime: {
			summary:
				"Microdistrict (`хороолол` / `khoroolol`), sub-district (`хороо` / `khoroo`, `баг` / `bagh`), district (`дүүрэг` / `duureg`, `сум` / `sum`), and aimag addressing with five-digit or nine-digit postcode.",
			roadFirst: true,
			localAdminUnits: [
				"аймаг",
				"aimag",
				"сум",
				"sum",
				"баг",
				"bagh",
				"дүүрэг",
				"duureg",
				"хороо",
				"khoroo",
				"хороолол",
				"khoroolol",
			],
			streetTypes: ["гудамж", "gudamj", "өргөн чөлөө", "талбай", "street", "avenue", "square"],
			layout: layoutForCountry("MN")!,
			examples: [
				"Jigjidjav street 9-11 toot, 15th khoroo, Bayanzurkh Duureg, ULAANBAATAR 14560, MONGOLIA",
				"10-р хороолол, 8-р хороо, Баянгол дүүрэг, Улаанбаатар 13345, Монгол Улс",
			],
		},
		kAddressRegime: {
			summary:
				"ISO 19160-1 and K-Address road-name plus building-number and sub-number addressing deployed under Mongolia's funded MOIS implementation through 2029.",
			roadFirst: true,
			localAdminUnits: ["дүүрэг", "duureg", "хороо", "khoroo", "аймаг", "aimag", "сум", "sum"],
			streetTypes: ["гудамж", "өргөн чөлөө", "тойруу", "street", "avenue"],
			layout: MN_K_ADDRESS_LAYOUT,
			examples: [
				"Chingis Avenue 23, 2-r khoroo, Khan-Uul District, Ulaanbaatar 17040-0046, Mongolia",
				"Чингисийн өргөн чөлөө 23, 2-р хороо, Хан-Уул дүүрэг, Улаанбаатар 17040-0046, Монгол Улс",
			],
		},
		primaryCitation: layoutCitationForCountry("MN")!,
		s42Record: S42_LAYOUT_RECORDS["MN"] ?? null,
		cooperationNote:
			"Mongolia conducts a funded K-Address implementation with South Korea's MOIS running through 2029; verified against UPU S42 SAFD `mngEn.pdf` (2018-9) and UPU PAS `mngEn.pdf` (2019-1).",
	},
	TZ: {
		country: "TZ",
		name: "Tanzania",
		scripts: COUNTRY_SCRIPTS["TZ"]!,
		postcodePattern: /^\d{5}$/u,
		postcodePlacement: "before-locality",
		supportsSubNumber: true,
		legacyRegime: {
			summary:
				"Plot, hamlet, village, ward (`kata`), district (`wilaya`), and region (`mkoa`) addressing with five-digit postcode printed before the ward.",
			roadFirst: false,
			localAdminUnits: ["Ward", "Kata", "District", "Wilaya", "Region", "Mkoa", "Village", "Mtaa", "Hamlet"],
			streetTypes: ["Street", "Road", "Avenue", "Drive", "Barabara", "Mtaa"],
			layout: layoutForCountry("TZ")!,
			examples: [
				"15 Shiri, Kimashuku Village, 25204 Machame Kusini, HAI, KILIMANJARO, TANZANIA",
				"22 Ally Hassan Mwinyi, 14111 MSASANI, DAR ES SALAAM, TANZANIA",
			],
		},
		kAddressRegime: {
			summary:
				"ISO 19160-1 and K-Address road-name and house-number addressing paired with Tanzania's five-digit ward postcode, district, and region.",
			roadFirst: false,
			localAdminUnits: ["Ward", "District", "Region"],
			streetTypes: ["Street", "Road", "Avenue", "Drive", "Close", "Lane"],
			layout: TZ_K_ADDRESS_LAYOUT,
			examples: ["22 Samora Avenue, 11101 Kivukoni, Dar es Salaam, Tanzania"],
		},
		primaryCitation: layoutCitationForCountry("TZ")!,
		s42Record: S42_LAYOUT_RECORDS["TZ"] ?? null,
		cooperationNote:
			"Tanzania holds a K-Address cooperation agreement with South Korea's MOIS; verified against UPU S42 SAFD `tzaEn.pdf` (2013-4 / 2017-5) and UPU PAS `tzaEn.pdf` (2013-6).",
	},
	UZ: {
		country: "UZ",
		name: "Uzbekistan",
		scripts: COUNTRY_SCRIPTS["UZ"]!,
		postcodePattern: /^\d{6}$/u,
		postcodePlacement: "before-locality",
		supportsSubNumber: true,
		legacyRegime: {
			summary:
				"Mahalla (`mahalla` / `MFY`), qishloq (`qishloq` / `кишлак`), street (`ko'cha` / `улица`), tuman (`район`), and viloyat (`область`) addressing in parallel Uzbek Latin and Russian Cyrillic.",
			roadFirst: true,
			localAdminUnits: ["mahalla", "маҳалла", "tuman", "район", "viloyat", "область", "shahar", "qishloq"],
			streetTypes: [
				"ko'chasi",
				"ko'cha",
				"shohko'chasi",
				"tor ko'chasi",
				"berk ko'chasi",
				"ул.",
				"пр-т",
				"проезд",
				"переулок",
				"тупик",
			],
			layout: layoutForCountry("UZ")!,
			examples: [
				"Amir Temur shohko'chasi, 18 uy, 35 xonadon, 100047, Toshkent shahri",
				"пр-т Амира Темура, д.18, кв. 35, 100047, г. Ташкент",
			],
		},
		kAddressRegime: {
			summary:
				"ISO 19160-1 and K-Address road-name plus building-number addressing in Uzbek Latin and Cyrillic with six-digit postcode.",
			roadFirst: true,
			localAdminUnits: ["mahalla", "tuman", "viloyat", "shahar"],
			streetTypes: ["ko'chasi", "shohko'chasi", "tor ko'chasi", "berk ko'chasi", "ul.", "pr-t"],
			layout: UZ_K_ADDRESS_LAYOUT,
			examples: ["Amir Temur shohko'chasi 18, 100047 Toshkent, Uzbekistan"],
		},
		primaryCitation: layoutCitationForCountry("UZ")!,
		s42Record: S42_LAYOUT_RECORDS["UZ"] ?? null,
		cooperationNote:
			"Uzbekistan holds a K-Address cooperation agreement with South Korea's MOIS; verified against UPU S42 SAFD `uzbEn.pdf` (2015-4 / 2018-9) and UPU PAS `uzbEn.pdf` (2019-7).",
	},
}

/**
 * Returns the dual-regime K-Address convention record for `countryCode`, or `null` when
 * `countryCode` isn't one of the six partner countries (`BW`, `ET`, `KG`, `MN`, `TZ`, `UZ`).
 *
 * @public
 */
export function kAddressConventionFor(countryCode: string | null | undefined): DualRegimeCountryConvention | null {
	if (!countryCode) return null

	const code = countryCode.trim().toUpperCase()

	return (K_ADDRESS_CONVENTIONS as Readonly<Record<string, DualRegimeCountryConvention>>)[code] ?? null
}

/**
 * Options for {@link formatDualRegimeAddress}.
 *
 * @public
 */
export interface FormatDualRegimeOptions {
	/**
	 * The regime to render (`"legacy"` or `"k-address"`).
	 * Defaults to `"k-address"`.
	 */
	regime?: typeof AddressingRegime.Legacy | typeof AddressingRegime.KAddress
	singleLine?: boolean
	separator?: string
}

/**
 * Formats an address for one of the six K-Address partner countries under its legacy regime
 * or its ISO 19160-1 K-Address road-name regime.
 *
 * Returns `""` when `countryCode` isn't a registered K-Address partner country
 * or when no components render.
 *
 * @public
 */
export function formatDualRegimeAddress(
	components: ComponentDict,
	countryCode: string,
	options: FormatDualRegimeOptions = {}
): string {
	const convention = kAddressConventionFor(countryCode)

	if (!convention) return ""

	const regime = options.regime ?? AddressingRegime.KAddress

	if (convention.country === "BW") {
		return formatBotswanaAddress(components, {
			regime,
			...(options.singleLine != null ? { singleLine: options.singleLine } : {}),
			...(options.separator != null ? { separator: options.separator } : {}),
		})
	}

	const separator = options.separator ?? (options.singleLine ? ", " : "\n")
	const layout = regime === AddressingRegime.Legacy ? convention.legacyRegime.layout : convention.kAddressRegime.layout

	return joinRendering(renderAddress(layout, components), separator)
}
