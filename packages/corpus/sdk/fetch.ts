// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Registers the corpus source fetchers.
 *
 * They download raw files and manifests for the adapters to read.
 */

import { fetchBrussels } from "#sdk/be/fetch/brussels"
import { fetchWallonie } from "#sdk/be/fetch/wallonie"
import { fetchCzCuzk } from "#sdk/cz/fetch/cuzk"
import { fetchDKAddresses } from "#sdk/dk/fetch/inspire"
import { fetchADSEE } from "#sdk/ee/fetch/ads"
import { fetchESBizkaia } from "#sdk/es/fetch/bizkaia"
import { fetchESCatastro } from "#sdk/es/fetch/catastro"
import { fetchESGipuzkoa } from "#sdk/es/fetch/gipuzkoa"
import { fetchESNavarra } from "#sdk/es/fetch/navarra"
import { fetchCORDIS } from "#sdk/fetch/cordis"
import { fetchGeonamesDumps } from "#sdk/fetch/geonames/dump"
import { fetchGeonamesHierarchy } from "#sdk/fetch/geonames/hierarchy"
import { fetchGeonamesPostal } from "#sdk/fetch/geonames/postal"
import { fetchGLEIF } from "#sdk/fetch/gleif"
import { fetchOpenAddresses } from "#sdk/fetch/openaddresses"
import { fetchOurAirports } from "#sdk/fetch/ourairports"
import { fetchOverturePlacesIN } from "#sdk/fetch/overture-places-in"
import { fetchVlaanderenAD } from "#sdk/fetch/vlaanderen-ad"
import { fetchWikidataSubVenue } from "#sdk/fetch/wikidata/subvenue"
import { fetchWikidataVitalPlaces } from "#sdk/fetch/wikidata/vital-places"
import { fetchRyhti } from "#sdk/fi/fetch/ryhti"
import { fetchAnnuaireEducationOverseas } from "#sdk/fr/fetch/annuaire-education"
import { fetchBan } from "#sdk/fr/fetch/ban"
import { fetchFinessOverseas } from "#sdk/fr/fetch/finess"
import { fetchLaPostePoincont } from "#sdk/fr/fetch/laposte-poincont"
import { fetchGBOSOpen } from "#sdk/gb/fetch/os-open"
import { fetchITANAC } from "#sdk/it/fetch/anac"
import { fetchHoujinJP } from "#sdk/jp/fetch/houjin"
import { fetchJusoKR } from "#sdk/kr/fetch/juso"
import { fetchLocaldataKR } from "#sdk/kr/fetch/localdata"
import { fetchBDAdresses } from "#sdk/lu/fetch/bd-adresses"
import { fetchVaris } from "#sdk/lv/fetch/varis"
import { fetchOPTNCAgences } from "#sdk/nc/fetch/opt-nc"
import { fetchNLKadaster } from "#sdk/nl/fetch/kadaster"
import { fetchMatrikkelen } from "#sdk/no/fetch/matrikkelen"
import { fetchEMUiAPL } from "#sdk/pl/fetch/emuia"
import { fetchReteaScolara } from "#sdk/ro/fetch/retea-scolara"
import { fetchACRASG } from "#sdk/sg/fetch/acra"
import { fetchSKInspire } from "#sdk/sk/fetch/inspire"
import { fetchTWChunghwaPost } from "#sdk/tw/fetch/chunghwa-post"
import { fetchGCISTW } from "#sdk/tw/fetch/gcis"
import { fetchHRSA } from "#sdk/us/fetch/hrsa"
import { fetchIMLSPLS } from "#sdk/us/fetch/imls-pls"
import { fetchNAD } from "#sdk/us/fetch/nad"
import { fetchNGAWPI } from "#sdk/us/fetch/nga-wpi"
import { fetchNPPES } from "#sdk/us/fetch/nppes"
import { fetchStateHISchools } from "#sdk/us/fetch/state/hi-schools"
import { fetchStateSources } from "#sdk/us/fetch/state/sources"
import { fetchTigerFull } from "#sdk/us/fetch/tiger-full"
import { fetchUSGSGNIS } from "#sdk/us/fetch/usgs/gnis"
import { fetchUSGSStructures } from "#sdk/us/fetch/usgs/structures"

/**
 * The fetcher for each source id that `mailwoman corpus fetch` accepts.
 */
export const FETCH_SOURCES = {
	"acra-sg": fetchACRASG,
	"ads-ee": fetchADSEE,
	ban: fetchBan,
	brussels: fetchBrussels,
	cordis: fetchCORDIS,
	"bd-adresses": fetchBDAdresses,
	"cz-cuzk": fetchCzCuzk,
	"dk-inspire": fetchDKAddresses,
	"emuia-pl": fetchEMUiAPL,
	"es-bizkaia": fetchESBizkaia,
	"es-catastro": fetchESCatastro,
	"es-gipuzkoa": fetchESGipuzkoa,
	"es-navarra": fetchESNavarra,
	"fr-annuaire-education-overseas": fetchAnnuaireEducationOverseas,
	"fr-finess-overseas": fetchFinessOverseas,
	"fr-laposte-poincont": fetchLaPostePoincont,
	"gb-os-open": fetchGBOSOpen,
	"gcis-tw": fetchGCISTW,
	gleif: fetchGLEIF,
	"houjin-jp": fetchHoujinJP,
	"it-anac": fetchITANAC,
	"juso-kr": fetchJusoKR,
	"localdata-kr": fetchLocaldataKR,
	"lv-varis": fetchVaris,
	matrikkelen: fetchMatrikkelen,
	nad: fetchNAD,
	"nc-opt-agences": fetchOPTNCAgences,
	"nl-kadaster": fetchNLKadaster,
	"ro-retea-scolara": fetchReteaScolara,
	ryhti: fetchRyhti,
	"sk-inspire": fetchSKInspire,
	"geonames-dump": fetchGeonamesDumps,
	"geonames-hierarchy": fetchGeonamesHierarchy,
	"geonames-postal": fetchGeonamesPostal,
	hrsa: fetchHRSA,
	"imls-pls": fetchIMLSPLS,
	nppes: fetchNPPES,
	"nga-wpi": fetchNGAWPI,
	openaddresses: fetchOpenAddresses,
	ourairports: fetchOurAirports,
	"overture-places-in": fetchOverturePlacesIN,
	vlaanderen: fetchVlaanderenAD,
	wallonie: fetchWallonie,
	"state-sources": fetchStateSources,
	"state-hi-schools": fetchStateHISchools,
	"tiger-full": fetchTigerFull,
	"tw-chunghwa-post-offices": fetchTWChunghwaPost,
	"usgs-gnis": fetchUSGSGNIS,
	"usgs-structures": fetchUSGSStructures,
	"wikidata-subvenue": fetchWikidataSubVenue,
	"wikidata-vital-places": fetchWikidataVitalPlaces,
} as const

/**
 * A source id in {@link FETCH_SOURCES}.
 */
export type FetchSourceID = keyof typeof FETCH_SOURCES
