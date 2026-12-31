// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Stable ids for the publications that corpus rows come from.
 */

/**
 * The publications this repository reads, keyed by stable id.
 *
 * A row's `source` identifies the adapter or recipe that emitted it.
 * A row's `register` identifies the publication behind its record.
 * That publication determines the governing terms.
 *
 * Built corpora store these ids on every row, so an existing id must never change.
 *
 * An aggregator such as OpenAddresses or Overture is recorded as itself,
 * because its per-record upstream and terms vary.
 */
export const SourceRegister = {
	/**
	 * OpenAddresses, an aggregator over national and municipal address registers.
	 */
	OpenAddresses: "openaddresses",
	/**
	 * Overture Maps addresses, an aggregator whose rows include a per-record source and license.
	 */
	Overture: "overture",
	/**
	 * Who's On First, the gazetteer of places and postal codes.
	 */
	WhosOnFirst: "whos-on-first",
	/**
	 * OpenStreetMap.
	 */
	OpenStreetMap: "openstreetmap",
	/**
	 * GeoNames, the place-name gazetteer.
	 */
	GeoNames: "geonames",
	/**
	 * Wikidata's structured data: item labels, aliases and statements, under CC0.
	 */
	Wikidata: "wikidata",
	/**
	 * GeoNames postal-code tables, published separately from the place gazetteer.
	 */
	GeoNamesPostal: "geonames-postal",
	/**
	 * France's Base Adresse Nationale.
	 */
	BaseAdresseNationale: "fr-ban",
	/**
	 * Kartverket's `Matrikkelen - Adresse`, the Norwegian cadastre's address table.
	 *
	 * The prefix is the publisher's own country, as `fr-ban`'s is, and the dataset
	 * covers Svalbard beside the mainland.
	 */
	MatrikkelenAdresse: "no-matrikkelen-adresse",
	/**
	 * `Direcciones Geográficas del Uruguay`, the national address points the Infraestructura
	 * de Datos Espaciales publishes as one CSV per department on catalogodatos.gub.uy.
	 */
	UruguayIDEDirecciones: "uy-ide-direcciones",
	/**
	 * Liechtenstein's official building-address index, the `Verzeichnis der Gebäudeadressen`,
	 * which the Landesverwaltung publishes on service.geo.llv.li under its ABI/OGD license.
	 */
	LiechtensteinGebaeudeadressen: "li-llv-gebaeudeadressen",
	/**
	 * `Adressur í Føroyum`, the Faroese national address register Umhvørvisstovan serves from gis.us.fo.
	 */
	FaroeAdressur: "fo-us-adressur",
	/**
	 * The Isle of Man Land Registry's `Land transactions` file, one row per registered sale,
	 * published under the Isle of Man Open Government Licence.
	 */
	IsleOfManLandTransactions: "im-land-registry-transactions",
	/**
	 * The Grand Bahama Port Authority's Freeport address points, published on GitHub under CC BY 4.0.
	 */
	GrandBahamaPortAuthorityAddresses: "bs-gbpa-addresses",
	/**
	 * `Azərbaycanda obyektlər və məkanlar`, the objects-and-places points the Ministry
	 * of Ecology and Natural Resources publishes on opendata.az under CC BY.
	 */
	AzerbaijanObjectsAndPlaces: "az-opendata-obyektler",
	/**
	 * The Government of Guam GISWEB Portal's `Address_Point_(Public_View)` layer,
	 * from the Bureau of Statistics & Plans GIS.
	 */
	GuamAddressPoints: "gu-bsp-address-points",
	/**
	 * The INSPIRE Addresses theme of the Czech Office for Surveying, Mapping and Cadastre.
	 *
	 * ČÚZK publishes one zipped GML per municipality, 6,258 of them, through an ATOM service.
	 */
	CuzkInspireAddresses: "cz-cuzk-inspire-addresses",
	/**
	 * Suomen ympäristökeskus' Ryhti built-environment system.
	 *
	 * Its building address data covers Åland's sixteen municipalities beside the
	 * Finnish mainland in one national file.
	 *
	 * The prefix is the publisher's own country, as `fr-ban`'s is.
	 */
	RyhtiBuildingAddress: "fi-ryhti-building-address",
	/**
	 * Klimadatastyrelsen's INSPIRE Addresses theme for Denmark, published as a GeoPackage.
	 *
	 * One address is a join across five tables rather than a row.
	 */
	DKInspireAddresses: "dk-inspire-addresses",
	/**
	 * Estonia's Aadressiandmete süsteem, served as the INSPIRE Addresses theme by Maa- ja Ruumiamet.
	 *
	 * The tail is the system the theme is served out of.
	 */
	EstoniaADS: "ee-ads-aadress",
	/**
	 * The municipal EMUiA address registers, reaching the INSPIRE Addresses theme through
	 * the Państwowy Rejestr Granic and served by Główny Urząd Geodezji i Kartografii.
	 */
	PolandEMUiA: "pl-emuia-adresy",
	/**
	 * The INSPIRE Addresses theme of agentschap Digitaal Vlaanderen.
	 *
	 * Coverage is the Flemish Region rather than Belgium.
	 * Brussels and Wallonia publish the theme through their own services,
	 * so a Belgian build reads three registers.
	 */
	VlaanderenInspireAddresses: "be-vlaanderen-inspire-ad",
	/**
	 * The INSPIRE Addresses theme of the Service public de Wallonie, out of its ICAR register.
	 *
	 * Coverage is the Walloon Region.
	 * Flanders and Brussels publish the theme through their own services,
	 * so a Belgian build reads three registers.
	 */
	WallonieInspireAddresses: "be-wallonie-inspire-ad",
	/**
	 * The INSPIRE Addresses theme of the Brussels Regional Informatics Center, out of UrbIS.
	 *
	 * Coverage is the Brussels-Capital Region.
	 * The address-source register holds no row for this publisher, so no license is elected
	 * and `createIneligibilityReader` refuses every row the adapter emits.
	 *
	 * The id exists so the adapter can name its publication once a row is written.
	 */
	BrusselsInspireAddresses: "be-brussels-inspire-ad",
	/**
	 * The INSPIRE Addresses theme of Kadaster, the Dutch cadastre.
	 *
	 * One ATOM entry serves the whole country as a single gzipped GML.
	 */
	KadasterInspireAddresses: "nl-kadaster-inspire-ad",
	/**
	 * The INSPIRE Addresses theme the Ministerstvo vnútra Slovenskej republiky serves
	 * out of the national address register, as a paged WFS 2.0.
	 */
	SlovakiaInspireAddresses: "sk-minv-inspire-ad",
	/**
	 * The INSPIRE Addresses theme of the Dirección General del Catastro.
	 *
	 * Coverage is Spain outside the foral cadastres: 52 of the 55 entries in the national
	 * ATOM feed, one province feed each, listing one zipped GML per municipality.
	 * The other three entries link the publications below.
	 *
	 * Each of those states its own terms.
	 * Spain therefore needs four registers.
	 */
	CatastroInspireAddresses: "es-catastro-inspire-ad",
	/**
	 * The INSPIRE Addresses theme of the Diputación Foral de Bizkaia.
	 *
	 * Coverage is the province of Bizkaia, as 112 municipality archives.
	 * The archives hold addresses only, and the features they reference are served
	 * by the publisher's WFS rather than by the ATOM feed.
	 */
	BizkaiaInspireAddresses: "es-bizkaia-inspire-ad",
	/**
	 * The INSPIRE Addresses theme of the Diputación Foral de Gipuzkoa.
	 *
	 * One ATOM entry serves the whole province as a single zipped GML.
	 */
	GipuzkoaInspireAddresses: "es-gipuzkoa-inspire-ad",
	/**
	 * The INSPIRE Addresses theme of the Gobierno de Navarra.
	 *
	 * The province is split across 272 zipped GML partitions, each titled
	 * `Address Navarra` The title states no municipality.
	 */
	NavarraInspireAddresses: "es-navarra-inspire-ad",
	/**
	 * BD-Adresses, the georeferenced address file the Administration du cadastre et de
	 * la topographie publishes for Luxembourg through `data.public.lu`.
	 *
	 * The publisher describes it as a subset of the national register of localities and streets,
	 * enriched with coordinates, so the publication is narrower than that register.
	 */
	BDAdresses: "lu-act-bd-adresses",
	/**
	 * The OCDS release Autorità Nazionale Anticorruzione publishes for Italy's National Database
	 * of Public Contracts, reached through the Open Contracting Partnership's Data Registry.
	 *
	 * Every address in the release belongs to a contracting authority or a paying office,
	 * because the `supplier` role holds no address object.
	 */
	ANACContracts: "it-anac-ocds-contracts",
	/**
	 * Romania's school network, the Ministry of Education's list of every education unit and its address.
	 */
	ReteaScolara: "ro-edu-retea-scolara",
	/**
	 * FINESS, the health ministry's register of health and social establishments,
	 * read from its establishment extract on data.gouv.fr.
	 */
	FINESS: "fr-finess",
	/**
	 * The education ministry's Annuaire de l'éducation, the directory of schools and education offices.
	 */
	AnnuaireEducation: "fr-annuaire-education",
	/**
	 * La Poste's list of its points of contact: post offices, postal agencies,
	 * relais poste and partner points.
	 */
	LaPostePoincont: "fr-laposte-poincont",
	/**
	 * OPT-NC's list of its agencies in New Caledonia.
	 */
	OPTNCAgences: "nc-opt-agences",
	/**
	 * The Ministerio de Sanidad's catalogue of the national health system's primary-care centers.
	 */
	SanidadCentrosAP: "es-sanidad-centros-ap",
	/**
	 * The Ministero dell'Istruzione e del Merito's register of state schools (`Anagrafe scuole statali`).
	 */
	MIURScuole: "it-miur-scuole",
	/**
	 * The Australian Charities and Not-for-profits Commission's register of charities.
	 */
	ACNCRegister: "au-acnc-register",
	/**
	 * The Charities Register that Charities Services, Department of Internal Affairs,
	 * publishes for New Zealand.
	 */
	NZCharitiesRegister: "nz-charities-register",
	/**
	 * The CORDIS organization files for the participants in the EU's research framework programmes
	 * (FP7, Horizon 2020, Horizon Europe), published by the Publications Office of the European Union.
	 *
	 * Each address is the one a participating legal entity registered with the participant register.
	 */
	CORDISParticipants: "eu-cordis-participants",
	/**
	 * Latvia's State Address Register (Valsts adrešu reģistrs), the open data Valsts zemes
	 * dienests publishes as the data.gov.lv dataset `varis-atvertie-dati`.
	 */
	VARIS: "lv-varis",
	/**
	 * GLEIF's Level 1 LEI golden copy: the legal and headquarters addresses of every LEI holder.
	 */
	GLEIFGoldenCopy: "gleif-lei-golden-copy",
	/**
	 * HM Land Registry Price Paid Data, England and Wales.
	 */
	LandRegistryPricePaid: "gb-hm-land-registry-ppd",
	/**
	 * Ordnance Survey's OpenData products under the Open Government Licence v3.0.
	 *
	 * The `gb-os-open` adapter joins three of them per row.
	 * Code-Point Open, OS Open Names and OS Open Roads share one publisher and one license.
	 */
	OrdnanceSurveyOpenData: "gb-os-opendata",
	/**
	 * Australia's Geocoded National Address File.
	 */
	GNAF: "au-gnaf",
	/**
	 * The United States Census Bureau's TIGER/Line road and address-range files.
	 */
	CensusTIGER: "us-census-tiger",
	/**
	 * The National Address Database, published by the US Department of Transportation.
	 */
	NationalAddressDatabase: "us-dot-nad",
	/**
	 * The FCC Broadband Data Collection location fabric.
	 */
	FCCBroadbandData: "us-fcc-bdc",
	/**
	 * The National Plan and Provider Enumeration System.
	 */
	NPPES: "us-nppes",
	/**
	 * HRSA's Federally Qualified Health Center file.
	 */
	HRSAHealthCenters: "us-hrsa-fqhc",
	/**
	 * The IMLS Public Libraries Survey.
	 */
	IMLSPublicLibraries: "us-imls-pls",
	/**
	 * The IRS Business Master File of tax-exempt organizations.
	 */
	IRSBusinessMasterFile: "us-irs-bmf",
	/**
	 * The USGS National Structures Dataset, served by the National Map structures MapServer.
	 */
	USGSStructures: "us-usgs-structures",
	/**
	 * SAMHSA's behavioral health treatment services locator.
	 */
	SAMHSATreatmentLocator: "us-samhsa-treatment-locator",
	/**
	 * Hawaii Department of Education's school directory.
	 */
	HawaiiSchools: "us-hi-doe-schools",
	/**
	 * New York State's notary public register.
	 */
	NewYorkNotaries: "us-ny-notaries",
	/**
	 * Texas's notary public register.
	 */
	TexasNotaries: "us-tx-notaries",
	/**
	 * Iowa's Active Construction Contractor Registrations.
	 */
	IowaContractors: "us-ia-contractor-registrations",
	/**
	 * South Korea's Ministry of the Interior and Safety coordinate-free road-name address
	 * text registers (`도로명주소 주소DB` product ID 8 and `영문도로명주소DB` product ID 2).
	 *
	 * South Korea's Road Name Address Act Article 25(10) (`도로명주소법 제25조 제10항`) prohibits
	 * exporting road-name address coordinate products (`entrc_*.txt` / `도로명주소 위치정보요약DB`).
	 * This register stores text only and never ingests Juso coordinates.
	 */
	KoreaJuso: "kr-juso",
	/**
	 * This repository's curated codex tables, such as country names, address layouts and postcode formats.
	 */
	Codex: "mailwoman-codex",
	/**
	 * Facts that a person read from a publisher and recorded here by hand.
	 *
	 * The reviewed file records the publisher.
	 */
	ReviewedByHand: "mailwoman-reviewed",
	/**
	 * A tuple extract under `$MAILWOMAN_DATA_ROOT/corpus/tuples/` whose upstream publication is unknown.
	 *
	 * A recipe whose tuples record their upstream passes that register instead.
	 */
	DerivedTuples: "mailwoman-derived-tuples",
} as const

/**
 * One of the {@link SourceRegister} ids.
 */
export type SourceRegister = (typeof SourceRegister)[keyof typeof SourceRegister]

/**
 * How coordinates may be obtained for training rows emitted from a {@link SourceRegister}.
 *
 * - `"direct-register-id"`: corpus rows preserve an upstream identifier indexed in a local
 *   georeferenced register, with gold-span resolution as fallback when an identifier misses.
 * - `"gold-span-admin-postcode"`: corpus rows store labeled postcode and admin spans
 *   resolved against WOF, GeoNames postal, and national address postcode centroids.
 * - `"admin-span-only-legal"`: statutory export or residency restrictions prohibit
 *   ingesting publisher address-point coordinates, so rows resolve strictly via WOF
 *   and GeoNames admin centroids from labeled admin spans.
 * - `"synthetic-no-coords"`: synthetic or rule-derived rows with no physical coordinate target.
 *
 * @public
 */
export const CoordinateProvenance = {
	DirectRegisterID: "direct-register-id",
	GoldSpanAdminPostcode: "gold-span-admin-postcode",
	AdminSpanOnlyLegal: "admin-span-only-legal",
	SyntheticNoCoords: "synthetic-no-coords",
} as const

/**
 * One of the {@link CoordinateProvenance} values.
 *
 * @public
 */
export type CoordinateProvenance = (typeof CoordinateProvenance)[keyof typeof CoordinateProvenance]

/**
 * Exhaustive compile-time coordinate provenance for every {@link SourceRegister}.
 *
 * Every new {@link SourceRegister} entry requires a coordinate provenance here or `yarn typecheck` fails.
 *
 * @public
 */
export const REGISTER_COORDINATE_PROVENANCE: Readonly<Record<SourceRegister, CoordinateProvenance>> = {
	[SourceRegister.OpenAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.Overture]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.WhosOnFirst]: CoordinateProvenance.DirectRegisterID,
	[SourceRegister.OpenStreetMap]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.GeoNames]: CoordinateProvenance.DirectRegisterID,
	[SourceRegister.Wikidata]: CoordinateProvenance.DirectRegisterID,
	[SourceRegister.GeoNamesPostal]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.BaseAdresseNationale]: CoordinateProvenance.DirectRegisterID,
	[SourceRegister.MatrikkelenAdresse]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.UruguayIDEDirecciones]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.LiechtensteinGebaeudeadressen]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.FaroeAdressur]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.IsleOfManLandTransactions]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.GrandBahamaPortAuthorityAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.AzerbaijanObjectsAndPlaces]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.GuamAddressPoints]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.CuzkInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.RyhtiBuildingAddress]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.DKInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.EstoniaADS]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.PolandEMUiA]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.VlaanderenInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.WallonieInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.BrusselsInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.KadasterInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.SlovakiaInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.CatastroInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.BizkaiaInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.GipuzkoaInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.NavarraInspireAddresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.BDAdresses]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.ANACContracts]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.ReteaScolara]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.FINESS]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.AnnuaireEducation]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.LaPostePoincont]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.OPTNCAgences]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.SanidadCentrosAP]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.MIURScuole]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.ACNCRegister]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.NZCharitiesRegister]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.CORDISParticipants]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.VARIS]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.GLEIFGoldenCopy]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.LandRegistryPricePaid]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.OrdnanceSurveyOpenData]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.GNAF]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.CensusTIGER]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.NationalAddressDatabase]: CoordinateProvenance.DirectRegisterID,
	[SourceRegister.FCCBroadbandData]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.NPPES]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.HRSAHealthCenters]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.IMLSPublicLibraries]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.IRSBusinessMasterFile]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.USGSStructures]: CoordinateProvenance.DirectRegisterID,
	[SourceRegister.SAMHSATreatmentLocator]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.HawaiiSchools]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.NewYorkNotaries]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.TexasNotaries]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.IowaContractors]: CoordinateProvenance.GoldSpanAdminPostcode,
	// Road Name Address Act Article 25(10): resolve strictly via WOF/GeoNames admin centroids, never Juso coordinates.
	[SourceRegister.KoreaJuso]: CoordinateProvenance.AdminSpanOnlyLegal,
	[SourceRegister.Codex]: CoordinateProvenance.SyntheticNoCoords,
	[SourceRegister.ReviewedByHand]: CoordinateProvenance.GoldSpanAdminPostcode,
	[SourceRegister.DerivedTuples]: CoordinateProvenance.GoldSpanAdminPostcode,
}

/**
 * Looks up the {@link CoordinateProvenance} declared for a corpus row's `register` value,
 * returning `null` when `register` isn't a known {@link SourceRegister}.
 *
 * @public
 */
export function lookupRegisterProvenance(register: string | null | undefined): CoordinateProvenance | null {
	if (!register || !Object.hasOwn(REGISTER_COORDINATE_PROVENANCE, register)) {
		return null
	}

	return REGISTER_COORDINATE_PROVENANCE[register as SourceRegister]
}
