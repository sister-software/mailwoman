// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Declarative Wave 2 multi-continental permissive road-network adapter specifications.
 *
 * Covers five inhabited continents under registered permissive licenses.
 * South Korea Juso coordinate road tables are excluded from public shipped adapters
 * under `LicenseObligation.DataResidency` (도로명주소법 제25조 제10항).
 */

/**
 * Geographic continent bucket for a permissive road-network adapter.
 */
export type AdapterContinent = "africa" | "asia" | "europe" | "latin-america" | "north-america" | "oceania"

/**
 * Declarative specification for one permissive road-network adapter.
 */
export interface PermissiveRoadAdapterSpec {
	readonly id: string
	readonly country: string
	readonly continent: AdapterContinent
	readonly source: string
	readonly defaultRelease: string
	readonly license: string
	readonly attribution: string
	readonly sourceURL: string
	readonly epistemicStatus: "designated" | "observed"
	readonly defaultSourceSubpath: readonly [string, ...string[]]
	readonly defaultEncoding?: string
	readonly nameFields: readonly string[]
	readonly nameParts?: ReadonlyArray<readonly string[]>
	readonly alternateNameFields?: readonly string[]
	readonly startNodeFields?: readonly string[]
	readonly endNodeFields?: readonly string[]
	readonly ignoreNames?: readonly string[]
	readonly gpkgTables?: readonly string[]
}

/**
 * Mexico INEGI Red Nacional de Caminos (RNC) specification under `LicenseRef-INEGI-Terms`.
 */
export const MX_INEGI_SPEC: PermissiveRoadAdapterSpec = {
	id: "mx-inegi",
	country: "MX",
	continent: "latin-america",
	source: "inegi-rnc:mx",
	defaultRelease: "RNC-2024",
	license: "LicenseRef-INEGI-Terms",
	attribution: "Fuente: INEGI, Red Nacional de Caminos (RNC).",
	sourceURL: "https://www.inegi.org.mx/app/biblioteca/ficha.html?upc=794551132173",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["mx-inegi", "rnc"],
	defaultEncoding: "utf8",
	nameFields: ["NOMBRE", "NOM_VIAL", "NAME"],
	nameParts: [["TIPOVIAL", "NOMVIAL"]],
	alternateNameFields: ["CODIGO", "NUM_CARR", "NOM_ALT", "ALT_NAME"],
	startNodeFields: ["UNION_INI", "NODO_INI", "START_NODE"],
	endNodeFields: ["UNION_FIN", "NODO_FIN", "END_NODE"],
	ignoreNames: ["sin nombre", "no disponible"],
}

/**
 * Brazil IBGE Face de Logradouros (Censo 2022) specification under `LicenseRef-BR-IBGE-Open-Data`.
 */
export const BR_IBGE_SPEC: PermissiveRoadAdapterSpec = {
	id: "br-ibge",
	country: "BR",
	continent: "latin-america",
	source: "ibge-faces:br",
	defaultRelease: "Censo-2022",
	license: "LicenseRef-BR-IBGE-Open-Data",
	attribution:
		"Fonte: IBGE — Censo Demográfico 2022, Cadastro Nacional de Endereços para Fins Estatísticos (CNEFE) e Malha de Faces de Logradouros.",
	sourceURL: "https://www.ibge.gov.br/geociencias/downloads-geociencias.html",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["br-ibge", "faces"],
	defaultEncoding: "utf8",
	nameFields: ["TOT_NM_LOG", "NM_LOGRADO", "NOME", "NAME"],
	nameParts: [["NM_TIP_LOG", "NM_TIT_LOG", "NM_LOG"]],
	alternateNameFields: ["NM_ALT_LOG", "NOM_ALT", "ALT_NAME"],
	startNodeFields: ["NO_INI", "NODO_INI", "START_NODE"],
	endNodeFields: ["NO_FIN", "NODO_FIN", "END_NODE"],
	ignoreNames: ["sem denominacao", "sem denominação", "sem nome"],
}

/**
 * Taiwan MOI / TGOS road network specification under `OGDL-Taiwan-1.0`.
 */
export const TW_MOI_SPEC: PermissiveRoadAdapterSpec = {
	id: "tw-moi",
	country: "TW",
	continent: "asia",
	source: "moi-tgos:tw",
	defaultRelease: "2025",
	license: "OGDL-Taiwan-1.0",
	attribution: "Ministry of the Interior (MOI) / TGOS Road Network, Taiwan (Open Government Data License v1.0).",
	sourceURL: "https://data.gov.tw/dataset/7441",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["tw-moi", "roads"],
	defaultEncoding: "cp950",
	nameFields: ["ROADNAME", "RDNAME", "ROAD_NAME", "NAME"],
	alternateNameFields: ["ENAME", "ENG_NAME", "ROAD_ENG", "ALT_NAME"],
	startNodeFields: ["FNODE", "FNODE_", "START_NODE"],
	endNodeFields: ["TNODE", "TNODE_", "END_NODE"],
}

/**
 * Japan GSI / MLIT Digital Road Map specification under `LicenseRef-PDL-1.0`.
 */
export const JP_GSI_SPEC: PermissiveRoadAdapterSpec = {
	id: "jp-gsi",
	country: "JP",
	continent: "asia",
	source: "gsi-drm:jp",
	defaultRelease: "2025",
	license: "LicenseRef-PDL-1.0",
	attribution: "Geospatial Information Authority of Japan (GSI) / MLIT Digital Road Map (Public Data License v1.0).",
	sourceURL: "https://fgd.gsi.go.jp/",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["jp-gsi", "roads"],
	defaultEncoding: "shift_jis",
	nameFields: ["NAME", "ROAD_NAME", "ROSEN_NAME", "RN_NAME", "KANJI_NAME", "NAME_JA"],
	alternateNameFields: ["KANA_NAME", "NAME_EN", "ENG_NAME", "ALT_NAME", "ROUTE_NO"],
	startNodeFields: ["START_NODE", "FNODE", "S_NODE_ID"],
	endNodeFields: ["END_NODE", "TNODE", "E_NODE_ID"],
}

/**
 * Singapore LTA / SLA road network specification under `LicenseRef-Singapore-Open-Data-1.0`.
 */
export const SG_LTA_SPEC: PermissiveRoadAdapterSpec = {
	id: "sg-lta",
	country: "SG",
	continent: "asia",
	source: "lta-sla:sg",
	defaultRelease: "2025",
	license: "LicenseRef-Singapore-Open-Data-1.0",
	attribution:
		"Contains information from Land Transport Authority / Singapore Land Authority accessed via data.gov.sg under the Singapore Open Data Licence v1.0 (https://data.gov.sg/open-data-licence).",
	sourceURL: "https://datamall.lta.gov.sg/",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["sg-lta", "roads"],
	defaultEncoding: "utf8",
	nameFields: ["RD_NAME", "ROAD_NAME", "STR_NAME", "NAME"],
	alternateNameFields: ["ALT_NAME", "RD_NAME_2", "ALIAS"],
	startNodeFields: ["START_NODE", "FNODE", "FROM_NODE"],
	endNodeFields: ["END_NODE", "TNODE", "TO_NODE"],
}

/**
 * South Africa open municipal / CD:NGI street centerlines specification under `CC-BY-4.0`.
 */
export const ZA_MUNICIPAL_SPEC: PermissiveRoadAdapterSpec = {
	id: "za-municipal",
	country: "ZA",
	continent: "africa",
	source: "za-municipal:za",
	defaultRelease: "2025",
	license: "CC-BY-4.0",
	attribution: "South Africa Open Municipal / CD:NGI Street Centerlines (CC BY 4.0).",
	sourceURL: "https://odp-cctegis.opendata.arcgis.com/",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["za-municipal", "roads"],
	defaultEncoding: "utf8",
	nameFields: ["FULL_NAME", "STREET_NAME", "RD_NAME", "ROAD_NAME", "NAME"],
	nameParts: [
		["STR_NAME", "STR_TYPE"],
		["PREFIX", "NAME", "SUFFIX"],
	],
	alternateNameFields: ["ALT_NAME", "OLD_NAME", "ALIAS"],
	startNodeFields: ["FROM_NODE", "FNODE", "START_NODE"],
	endNodeFields: ["TO_NODE", "TNODE", "END_NODE"],
}

/**
 * New Zealand LINZ NZ Road Centrelines specification under `CC-BY-4.0`.
 */
export const NZ_LINZ_SPEC: PermissiveRoadAdapterSpec = {
	id: "nz-linz",
	country: "NZ",
	continent: "oceania",
	source: "linz-roads:nz",
	defaultRelease: "2025",
	license: "CC-BY-4.0",
	attribution: "Sourced from the LINZ Data Service (NZ Road Centrelines) and licensed for reuse under CC BY 4.0.",
	sourceURL: "https://data.linz.govt.nz/layer/53382-nz-road-centrelines-topo-150k/",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["nz-linz", "roads"],
	defaultEncoding: "utf8",
	nameFields: ["FULL_ROAD_NAME", "FULL_ROAD_", "ROAD_NAME", "NAME"],
	alternateNameFields: ["FULL_ROAD_NAME_ASCII", "NAME_ASCII", "ALT_NAME"],
	startNodeFields: ["START_NODE", "FROM_NODE", "FNODE"],
	endNodeFields: ["END_NODE", "TO_NODE", "TNODE"],
}

/**
 * Australian state open road networks (NSW, VIC, QLD, WA) specification under `CC-BY-4.0`.
 */
export const AU_ROADS_SPEC: PermissiveRoadAdapterSpec = {
	id: "au-roads",
	country: "AU",
	continent: "oceania",
	source: "au-state-roads:au",
	defaultRelease: "2025",
	license: "CC-BY-4.0",
	attribution:
		"State of New South Wales (Spatial Services), State of Victoria (DEECA), State of Queensland (Department of Resources), and Western Australian Land Information Authority (Landgate) under CC BY 4.0.",
	sourceURL: "https://data.gov.au/",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["au-roads", "roads"],
	defaultEncoding: "utf8",
	nameFields: ["ROADNAME", "FULL_NAME", "EZI_RDNAME", "STREET_NAME", "NAME"],
	nameParts: [
		["ROAD_NAME", "ROAD_TYPE", "ROAD_SUFFIX"],
		["RD_NAME", "RD_TYPE", "RD_SUF"],
	],
	alternateNameFields: ["ALT_NAME", "ALIAS_NAME", "ROUTE_NO"],
	startNodeFields: ["FROM_NODE", "FNODE", "START_NODE"],
	endNodeFields: ["TO_NODE", "TNODE", "END_NODE"],
}

/**
 * Canada Statistics Canada National Road Network (NRN) specification under `LicenseRef-StatCan-Open-Licence`.
 */
export const CA_STATCAN_SPEC: PermissiveRoadAdapterSpec = {
	id: "ca-statcan",
	country: "CA",
	continent: "north-america",
	source: "statcan-nrn:ca",
	defaultRelease: "NRN-2025",
	license: "LicenseRef-StatCan-Open-Licence",
	attribution: "Statistics Canada, National Road Network (NRN), Statistics Canada Open Licence.",
	sourceURL: "https://open.canada.ca/data/en/dataset/3d282116-e556-400c-9306-ca1a3cada77f",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["ca-statcan", "nrn"],
	defaultEncoding: "utf8",
	nameFields: ["L_STNAME_C", "R_STNAME_C", "STNAME_C", "ROAD_NAME", "NAME"],
	alternateNameFields: ["R_STNAME_C", "L_STNAME_A", "R_STNAME_A", "RTENAME1EN", "RTENAME1FR", "ALT_NAME"],
	startNodeFields: ["FROM_NODE", "FNODE", "START_NODE", "NID_START"],
	endNodeFields: ["TO_NODE", "TNODE", "END_NODE", "NID_END"],
	ignoreNames: ["inconnu", "aucun"],
}

/**
 * France IGN BD TOPO (`troncon_de_route`) specification under `etalab-2.0`.
 */
export const FR_BD_TOPO_SPEC: PermissiveRoadAdapterSpec = {
	id: "fr-bd-topo",
	country: "FR",
	continent: "europe",
	source: "ign-bd-topo:fr",
	defaultRelease: "BDTOPO-2025",
	license: "etalab-2.0",
	attribution: "IGN — BD TOPO (Licence Ouverte / Open Licence Etalab 2.0).",
	sourceURL: "https://geoservices.ign.fr/bdtopo",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["fr-bd-topo", "roads"],
	defaultEncoding: "utf8",
	nameFields: [
		"NOM_COLLABORATIF_GAUCHE",
		"NOM_1_G",
		"NOM_VOIE_G",
		"NOM_RUE_G",
		"NOM_COLLABORATIF_DROITE",
		"NOM_1_D",
		"NAME",
	],
	alternateNameFields: ["NOM_COLLABORATIF_DROITE", "NOM_1_D", "NOM_2_G", "NUMERO", "ALT_NAME"],
	startNodeFields: ["NOEUD_INITIAL", "NOEUD_INI", "START_NODE"],
	endNodeFields: ["NOEUD_FINAL", "NOEUD_FIN", "END_NODE"],
}

/**
 * Netherlands Rijkswaterstaat Nationaal Wegenbestand (NWB) specification under `CC0-1.0`.
 */
export const NL_NWB_SPEC: PermissiveRoadAdapterSpec = {
	id: "nl-nwb",
	country: "NL",
	continent: "europe",
	source: "rws-nwb:nl",
	defaultRelease: "NWB-2025",
	license: "CC0-1.0",
	attribution: "Rijkswaterstaat — Nationaal Wegenbestand (NWB), CC0 1.0.",
	sourceURL: "https://www.rijkswaterstaat.nl/zakelijk/open-data/nationaal-wegenbestand",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["nl-nwb", "roads"],
	defaultEncoding: "utf8",
	nameFields: ["STT_NAAM", "STRAATNAAM", "WEGNAAM", "NAME"],
	alternateNameFields: ["WEGNUMMER", "STT_NAAM_2", "ALT_NAME"],
	startNodeFields: ["JTE_ID_BEG", "START_NODE", "FNODE"],
	endNodeFields: ["JTE_ID_END", "END_NODE", "TNODE"],
}

/**
 * Spain IGN Redes de Transporte (IGR-RT) specification under `CC-BY-4.0`.
 */
export const ES_IGN_SPEC: PermissiveRoadAdapterSpec = {
	id: "es-ign",
	country: "ES",
	continent: "europe",
	source: "ign-igr-rt:es",
	defaultRelease: "IGR-RT-2025",
	license: "CC-BY-4.0",
	attribution: "Instituto Geográfico Nacional (IGN España) — IGR Redes de Transporte, CC BY 4.0.",
	sourceURL: "https://centrodedescargas.cnig.es/",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["es-ign", "igr-rt"],
	defaultEncoding: "utf8",
	nameFields: ["NOMBRE", "NOM_VIA", "NOMBRE_ALT", "NAME"],
	alternateNameFields: ["CODIGO", "NOMBRE_ALT", "ALT_NAME"],
	startNodeFields: ["ID_NODO_INI", "ID_NODO_IN", "NODO_INI", "START_NODE"],
	endNodeFields: ["ID_NODO_FIN", "ID_NODO_FI", "NODO_FIN", "END_NODE"],
	ignoreNames: ["sin nombre"],
}

/**
 * Norway Kartverket Elveg 2.0 specification under `CC-BY-4.0`.
 */
export const NO_ELVEG_SPEC: PermissiveRoadAdapterSpec = {
	id: "no-elveg",
	country: "NO",
	continent: "europe",
	source: "kartverket-elveg:no",
	defaultRelease: "Elveg-2025",
	license: "CC-BY-4.0",
	attribution: "© Kartverket — Elveg 2.0 (CC BY 4.0).",
	sourceURL: "https://kartkatalog.geonorge.no/",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["no-elveg", "roads"],
	defaultEncoding: "utf8",
	nameFields: ["ADRESSENAVN", "GATENAVN", "VEGNAVN", "NAME"],
	alternateNameFields: ["KORTFORM", "VEGNUMMER", "ALT_NAME"],
	startNodeFields: ["STARTNODE", "FRA_NODE", "FNODE"],
	endNodeFields: ["SLUTTNODE", "TIL_NODE", "TNODE"],
}

/**
 * Finland Väylävirasto Digiroad specification under `CC-BY-4.0`.
 */
export const FI_DIGIROAD_SPEC: PermissiveRoadAdapterSpec = {
	id: "fi-digiroad",
	country: "FI",
	continent: "europe",
	source: "digiroad:fi",
	defaultRelease: "Digiroad-2025",
	license: "CC-BY-4.0",
	attribution: "Väylävirasto (Finnish Transport Infrastructure Agency) — Digiroad (CC BY 4.0).",
	sourceURL: "https://vayla.fi/en/transport-network/data/digiroad",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["fi-digiroad", "roads"],
	defaultEncoding: "utf8",
	nameFields: ["TIENIMI_SU", "TIENIMI_RU", "TIENIMI_SA", "NAME"],
	alternateNameFields: ["TIENIMI_RU", "TIENIMI_SA", "ALT_NAME"],
	startNodeFields: ["ALKUNODE", "FNODE", "START_NODE"],
	endNodeFields: ["LOPPUNODE", "TNODE", "END_NODE"],
}

/**
 * Switzerland swisstopo swissTLM3D (`tlm_strasse`) specification under `LicenseRef-swisstopo-OGD`.
 */
export const CH_SWISSTOPO_SPEC: PermissiveRoadAdapterSpec = {
	id: "ch-swisstopo",
	country: "CH",
	continent: "europe",
	source: "swisstopo-tlm3d:ch",
	defaultRelease: "swissTLM3D-2025",
	license: "LicenseRef-swisstopo-OGD",
	attribution: "Source: Federal Office of Topography swisstopo — swissTLM3D.",
	sourceURL: "https://www.swisstopo.admin.ch/en/landscape-model-swisstlm3d",
	epistemicStatus: "designated",
	defaultSourceSubpath: ["ch-swisstopo", "roads"],
	defaultEncoding: "utf8",
	nameFields: ["STRASSENNAME", "NAME", "BEZEICHNUNG"],
	alternateNameFields: ["STRASSENNAME_2", "ROUTENNUMMER", "ALT_NAME"],
	startNodeFields: ["ANFANGSKNOTEN", "START_NODE", "FNODE"],
	endNodeFields: ["ENDKNOTEN", "END_NODE", "TNODE"],
}

/**
 * Wave 2 permissive road-network adapter specifications across all five inhabited continents.
 */
export const PERMISSIVE_ROAD_ADAPTER_SPECS: readonly PermissiveRoadAdapterSpec[] = [
	AU_ROADS_SPEC,
	BR_IBGE_SPEC,
	CA_STATCAN_SPEC,
	CH_SWISSTOPO_SPEC,
	ES_IGN_SPEC,
	FI_DIGIROAD_SPEC,
	FR_BD_TOPO_SPEC,
	JP_GSI_SPEC,
	MX_INEGI_SPEC,
	NL_NWB_SPEC,
	NO_ELVEG_SPEC,
	NZ_LINZ_SPEC,
	SG_LTA_SPEC,
	TW_MOI_SPEC,
	ZA_MUNICIPAL_SPEC,
]

/**
 * Sorted `--source` identifiers for Wave 2 permissive road-network adapters.
 */
export const PERMISSIVE_STREET_ADAPTER_IDS = [
	"au-roads",
	"br-ibge",
	"ca-statcan",
	"ch-swisstopo",
	"es-ign",
	"fi-digiroad",
	"fr-bd-topo",
	"jp-gsi",
	"mx-inegi",
	"nl-nwb",
	"no-elveg",
	"nz-linz",
	"sg-lta",
	"tw-moi",
	"za-municipal",
] as const
