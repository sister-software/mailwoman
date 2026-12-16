// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ComponentDict } from "@mailwoman/codex/address/render"

import type { CountryCitationSummary, CountryGuide } from "./types.ts"

/**
 * Address fields from one example in the guide's primary postal document, without the recipient.
 */
const POSTAL_SAMPLES: Readonly<Partial<Record<string, ComponentDict>>> = {
	AE: { po_box: "PO BOX 111", locality: "DUBAI" },
	AR: {
		street: "SAN MARTIN",
		house_number: "230",
		unit: "PISO 4 DPTO. A",
		postcode: "Y5900FNF",
		locality: "VILLA MARIA",
	},
	AT: { street: "Rennbahnweg", house_number: "25/2/15", postcode: "1220", locality: "WIEN" },
	AU: { house_number: "4360", street: "DUKES RD", locality: "KALGOORLIE", region: "WA", postcode: "6430" },
	BE: { street: "Rue du Vivier", house_number: "7", postcode: "1000", locality: "Bruxelles" },
	BR: {
		street: "Rua Afonso Camargo",
		house_number: "805",
		dependent_locality: "Santana",
		locality: "GUARAPUAVA",
		region: "PR",
		postcode: "85070-200",
	},
	BW: { po_box: "P.O. Box 231", locality: "HUKUNTSI" },
	CA: {
		unit: "10",
		house_number: "123 ½",
		street: "MAIN STREET NW",
		locality: "MONTREAL",
		region: "QC",
		postcode: "H3Z 2Y7",
	},
	CH: { street: "Solothurnerstrasse", house_number: "28", postcode: "2544", locality: "BETTLACH" },
	CL: {
		street: "Moneda",
		house_number: "1152",
		postcode: "8340648",
		locality: "SANTIAGO",
		region: "REGION METROPOLITANA",
	},
	CR: {
		street: "Ca 15 Av 37",
		house_number: "# 55",
		region: "Heredia",
		locality: "San Rafael",
		dependent_locality: "San Rafael",
		postcode: "40501",
	},
	DE: { street: "Wacholderweg", house_number: "52a", postcode: "26133", locality: "OLDENBURG" },
	DK: {
		street: "Kastanievej",
		house_number: "15",
		unit: "2",
		dependent_locality: "Agerskov",
		postcode: "8660",
		locality: "SKANDERBORG",
	},
	EG: {
		house_number: "30",
		street: "Moussa Galal street",
		dependent_locality: "Al-Mohandessine",
		locality: "GIZA",
		postcode: "3759914",
	},
	ES: {
		street: "Plaza de las Descalzas",
		house_number: "27",
		unit: "Esc 2, 3º, C",
		postcode: "45012",
		locality: "TOLEDO",
	},
	ET: { street: "K. 3 W.47", house_number: "house no 268", postcode: "1000", locality: "ADDIS ABABA" },
	FI: { street: "Mäkelänkatu", house_number: "25", unit: "B 13", postcode: "00550", locality: "HELSINKI" },
	FR: { house_number: "25", street: "RUE DES FLEURS", postcode: "33500", locality: "LIBOURNE" },
	GB: { house_number: "49", street: "Featherstone Street", locality: "LONDON", postcode: "EC1Y 8SY" },
	HK: {
		unit: "Flat 25, 12/F",
		venue: "Acacia Building",
		house_number: "150",
		street: "Kennedy Road",
		locality: "WAN CHAI",
	},
	ID: { street: "Jl. Ciburial Indah", house_number: "No. 47", locality: "BANDUNG", postcode: "40198" },
	IE: { house_number: "56", street: "BROOMFIELD", locality: "MACROOM", region: "CO. CORK", postcode: "T37 F8HK" },
	IL: { house_number: "16", street: "Yafo Street", postcode: "9414219", locality: "JERUSALEM" },
	IN: { house_number: "4", street: "Amrita Shergill Road", locality: "New Delhi", postcode: "110003" },
	IT: { street: "VIALE EUROPA", house_number: "22", postcode: "00122", locality: "ROMA", region: "RM" },
	JP: {
		postcode: "100-0013",
		region: "東京都",
		locality: "千代田区",
		dependent_locality: "霞ヶ関",
		house_number: "1丁目3-2",
	},
	KG: { house_number: "193", street: "Avenue Chuy", unit: "apt. 28", postcode: "720001", locality: "BISHKEK" },
	KR: {
		region: "서울특별시",
		dependent_locality: "서초구",
		street: "서초대로",
		house_number: "325",
		postcode: "06600",
	},
	MN: {
		street: "Jigjidjav street",
		house_number: "9-11 toot",
		dependent_locality: "15th khoroo, Bayanzurkh Duureg",
		region: "ULAANBAATAR",
		postcode: "14560",
	},
	MX: {
		street: "Urión",
		house_number: "30",
		dependent_locality: "Col. Tlatilco",
		postcode: "02860",
		locality: "MEXICO",
		region: "CDMX",
	},
	MY: {
		house_number: "66",
		street: "Jalan Kenari",
		dependent_locality: "Taman Kenari",
		postcode: "43000",
		locality: "KAJANG",
		region: "SELANGOR",
	},
	NI: {
		dependent_locality: "Residencial Bello Horizonte",
		house_number: "C-IV-45",
		postcode: "11147",
		locality: "Managua",
		region: "Managua",
	},
	NL: { street: "Drieslag", house_number: "5-1", postcode: "6832 AM", locality: "ARNHEM" },
	NO: { street: "Karl Johansgate", house_number: "25 B", postcode: "0025", locality: "OSLO" },
	NZ: {
		house_number: "236",
		street: "Majoribanks Street",
		dependent_locality: "Mount Victoria",
		locality: "WELLINGTON",
		postcode: "6011",
	},
	PL: { street: "Ul. Kręta", house_number: "15", unit: "m 10", postcode: "00-950", locality: "WARSZAWA" },
	PT: {
		street: "R. LEAL DA CÂMARA",
		house_number: "31",
		unit: "RC ESQ",
		dependent_locality: "ALGUEIRÃO",
		postcode: "2725-079",
		locality: "MEM MARTINS",
	},
	RU: {
		street: "ul. Orehovaya",
		house_number: "d. 25",
		locality: "pos. Lesnoe",
		region: "VORONEJSKAYA obl",
		postcode: "247112",
	},
	SA: {
		house_number: "3909",
		street: "Abdullhamid Alkatib St",
		dependent_locality: "7318 Azahrah Dist.",
		postcode: "12987",
		locality: "RIYADH",
	},
	SE: { street: "NYBY", house_number: "10", postcode: "123 45", locality: "LILLBYN" },
	SG: { house_number: "16", street: "Sandilands Road", postcode: "546080" },
	TR: {
		dependent_locality: "Doğanbey Mah.",
		street: "Şehitteğmenkalmaz Cad.",
		house_number: "28/A",
		locality: "ULUS",
		region: "ANKARA",
		postcode: "06101",
	},
	TZ: {
		venue: "Protea Apt 12",
		house_number: "22",
		street: "Ally Hassan Mwinyi",
		postcode: "14111",
		locality: "MSASANI",
		region: "DAR ES SALAM",
	},
	UA: { street: "Vul. Vatutina", house_number: "4", locality: "KYIV", postcode: "01055" },
	US: { house_number: "123", street: "MAGNOLIA ST", locality: "HEMPSTEAD", region: "NY", postcode: "11550-1234" },
	UY: {
		street: "Chaná",
		house_number: "1215",
		unit: "apto. 152",
		postcode: "70200",
		locality: "ROSARIO",
		region: "COLONIA",
	},
	UZ: {
		street: "ul. Murtso Ulyzbeka",
		house_number: "d. 4",
		unit: "kv. 23",
		postcode: "140101",
		locality: "g. Samarkand, 1",
	},
	ZA: { house_number: "442", street: "Thirteenth Avenue", locality: "FISH HOEK", postcode: "7975" },
}

/**
 * These guides' layout citations describe the line order without a sample address.
 * Both institutions publish their own contact details.
 */
export const INSTITUTION_SAMPLES: Readonly<
	Partial<Record<string, { label: string; url: string; components: ComponentDict }>>
> = {
	CN: {
		label: "Peking University",
		url: "https://www.pku.edu.cn/",
		components: {
			locality: "北京市",
			dependent_locality: "海淀区",
			street: "颐和园路",
			house_number: "5号",
			postcode: "100871",
		},
	},
	TW: {
		label: "Chunghwa Post",
		url: "https://www.post.gov.tw/post/internet/Postal/index.jsp?ID=21002",
		components: {
			locality: "臺北市",
			dependent_locality: "大安區",
			street: "金山南路2段",
			house_number: "55號",
			postcode: "106409",
		},
	},
}

/**
 * Every live formatter starts with fields transcribed from one identifiable source.
 */
export function sampleForCountryGuide(
	code: string,
	citation: CountryCitationSummary
): Pick<CountryGuide, "sampleSource" | "sampleComponents"> {
	const institution = INSTITUTION_SAMPLES[code]
	const sampleComponents = institution?.components ?? POSTAL_SAMPLES[code]

	if (!sampleComponents || !Object.keys(sampleComponents).length)
		throw new Error(`Missing cited address sample for ${code}`)

	return {
		sampleComponents,
		sampleSource: { label: institution?.label ?? citation.sourceLabel, url: institution?.url ?? citation.url },
	}
}

/**
 * What to keep together on the envelope in the shorter guides' postal examples.
 */
export const POSTAL_NOTES: Readonly<Record<string, string>> = {
	AE: "The postal guide gives a PO box and then the emirate, without a street or postcode. Keep the box number: the emirate alone does not identify the box.",
	AR: "Put the floor and apartment on a line below the street. Keep the letters at both ends of the postcode when supplied, and put the town after it.",
	BW: "Botswana has no national postcode. The postal guide gives a P.O. Box or Private Bag above the town name, and urban areas also use plot numbers and street-and-block names.",
	CL: "Write the postcode and town together, with the region on the line below. Do not drop the region when two places have the same name.",
	CN: "In Chinese, start with the larger area and work down to the district, street and building. On international mail, write the country name in an internationally understood language.",
	CR: "Keep the province, canton and district even when the names repeat. The postal guide puts these areas on one line and the postcode below them.",
	DK: "The floor and village can follow the house number on the street line. Use the postal town, which may differ from the village, after the postcode.",
	EG: "Keep the neighborhood below the street and above the city. The postal guide shows a seven-digit postcode on its own line after the city.",
	ET: "Write the kebele, woreda, and house number above the four-digit postcode and city. Keep the kebele and woreda labels together with the house number.",
	FI: "Keep the staircase letter and apartment number with the street number. A postcode may begin with zero; write all five digits before the town.",
	HK: "In an English address, put the flat, floor and building before the street address, then the district. Hong Kong does not use a postcode.",
	ID: "A street name can start with Jl. (Jalan). Keep No. with the house number. Write the city followed by the postcode.",
	IE: "Put the postal town and county below the street. Write the Eircode on its own line, with a space between the three-character routing key and the last four characters.",
	IL: "The postal guide's English example places the house number before the street. On the next line, put the seven-digit postcode before the town.",
	KG: "Write the building number, street name, and apartment above the six-digit postcode and city. Rural mail places the oblast on a line below the village.",
	KR: "In Korean, write the city and district before the road and building number. In Latin script, start with the number and road, then give the district and city.",
	MN: "Write the street and building number above the khoroo and duureg. Put the city or aimag and the five-digit postcode on the last domestic line.",
	MX: "Keep the colonia (neighborhood) on the line below the street. On the next line, write the five-digit postcode, city and state abbreviation.",
	MY: "Keep the neighborhood on a separate line above the postcode and town. Write the state on the next line.",
	NI: "Keep letters and hyphens in the property number. The postal guide places the postcode on a line of its own before the municipality and department.",
	NO: "A letter after the house number belongs to that number. Put the four-digit postcode before the town, keeping any leading zeros.",
	RU: "The postal example gives the settlement after the street, followed by the district and region. Keep those names distinct; the postcode has six digits.",
	SA: "Keep the building number before the street name. The additional number on the district line is separate from the five-digit postcode.",
	SG: "Write the house number before the street. Put Singapore and the six-digit postcode together below the street address.",
	TR: "The neighborhood (Mah.) can go above the street. Keep suffixes such as /A with the building number. The district and province follow the postcode.",
	TW: "On a horizontal domestic envelope, put the postcode first, the address on the second line, and the recipient or business name on the third.",
	TZ: "Write the building number before the street name, then the five-digit postcode with the ward or locality. Put the city or region on the line below.",
	UA: "Write the street and building number before the city. The postal guide puts the five-digit postcode on a separate line below the city; keep any leading zero.",
	UY: "Write the street name before the door number and apartment. Separate the five-digit postcode from the locality with a dash, followed by the department.",
	UZ: "Write the street, building number (d.), and apartment (kv.) above the six-digit postcode and locality. Keep the settlement prefix and administrative district when supplied.",
	ZA: "Write the house number before the street name and put the postal town below it. The four-digit postcode goes on a line of its own.",
}
