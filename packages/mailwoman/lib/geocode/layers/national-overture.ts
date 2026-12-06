// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Opens the national address-point databases built from Overture, one for each country that has one under the data root.
 */

import { sortedGlob } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { ServingRole } from "@mailwoman/core/layers"
import type { RegionDatabaseProvider, RegionDatabases } from "@mailwoman/core/resolver"
import { AddressPointSqliteLookup } from "@mailwoman/resolver-wof-sqlite"
import {
	createStreetLocaleRegistry,
	streetLocaleForCountry,
	type StreetLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { addressPointDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { basename, type PathBuilderLike } from "path-ts"

import { LayerCatalog } from "#data/catalog"
import { isNationalAddressPointArtifact } from "#geocode/layers/osm"

/**
 * The countries with a national address-point database built from Overture, in ISO 3166-1 alpha-2.
 */
// country-branch: the list records which countries have a built database,
// a fact about the data root's contents.
// A read of the layer catalog's national address-point artifacts would replace it.
const NATIONAL_OVERTURE_COUNTRIES = [
	"tw",
	"it",
	"es",
	"nl",
	"mx",
	"nz",
	"cz",
	"fi",
	"no",
	"pt",
	"dk",
	"be",
	"at",
	"ch",
	"pl",
	"jp",
	"ca",
	"br",
	"lu",
	"lv",
	"si",
	"sg",
	"li",
] as const

const registry = createStreetLocaleRegistry(
	NATIONAL_OVERTURE_COUNTRIES,
	"Build its national address-point database and add it to NATIONAL_OVERTURE_COUNTRIES in national-overture.ts."
)

/**
 * Returns the street locale a country's national address-point database folds under.
 *
 * @throws For a country without a national address-point database.
 */
export function streetLocaleForOvertureCountry(countryCode: string): StreetLocale {
	return registry.localeFor(countryCode)
}

/**
 * What's known about the grant on one country's national address-point rows.
 *
 * Two documents can describe the same rows and disagree.
 * The stricter reading would state an unverified grant.
 *
 * An incorrect restrictive attribution is as incorrect as an incorrect permissive one.
 *
 * So an entry holds either a settled expression or the candidate readings and evidence for each.
 * The build refuses to stamp an unsettled expression.
 */
export interface OvertureCountryLicense {
	/**
	 * The SPDX expression, where one document states it.
	 */
	expression?: string
	/**
	 * The readings that remain, where more than one document describes the rows.
	 */
	candidates?: readonly string[]
	/**
	 * What each reading rests on, so a later reader doesn't repeat the research.
	 */
	evidence: readonly string[]
	/**
	 * The register recorded in `sources[].dataset`.
	 * Research must address this register.
	 */
	register: string
}

/**
 * The grant on each country's national address-point database comes only from the upstream register.
 *
 * Overture declares no identifier for the addresses theme.
 * Its attribution page gives every other theme one, `CDLA-Permissive-2.0` for places
 * and `ODbL-1.0` for divisions.
 *
 * For addresses, Overture states only that the sources use permissive open licenses
 * before listing the upstream register per country.
 *
 * An expression carrying a second Overture grant would assert a grant Overture doesn't make.
 *
 * `sources[].license` reads NULL on every row of every country here, so the identifier
 * comes from Overture's entry for the register that `sources[].dataset` records.
 */
const COUNTRY_LICENSES = new Map<string, OvertureCountryLicense>([
	[
		"tw",
		{
			// Two documents describe the same municipal 門牌 rows.
			// They describe two grants, rather than conflicting terms for one grant.
			// Overture's attribution page gives CC-BY-4.0 for each of the 18 Civil Affairs bodies.
			// Overture redistributes the data under those terms.
			// The counsel dossier records OGDL-Taiwan-1.0 as the originating agencies' grant.
			//
			// A consumer of a row that came through Overture is bound by both,
			// so the conjunction is the settled reading.
			// Each identifier has only Attribution in `KNOWN_OBLIGATIONS`.
			// The conjunction adds no obligation either grant lacks.
			// A row with one grant would omit the other's conditions.
			// OGDL-Taiwan-1.0 §5.2 permits an agency to withdraw its data.
			// An attribution failure voids that grant ab initio.
			expression: "CC-BY-4.0 AND OGDL-Taiwan-1.0",
			evidence: [
				"Overture attribution page, Taiwan section, read 2026-09-25: CC BY 4.0 on all 18 entries — the terms Overture redistributes under",
				"docs/superpowers/plans/counsel-dossier.md §6: OGDL-Taiwan-1.0 over the municipal 門牌 data — the originating agencies' own grant",
			],
			register: "OpenAddresses/<bureau> Civil Affairs",
		},
	],
	[
		"it",
		{
			expression: "CC-BY-4.0",
			evidence: ["Overture attribution page, Italy entry: ANNCSU under CC BY 4.0"],
			register: "OpenAddresses/Istat e dall'Agenzia delle Entrate",
		},
	],
	[
		"es",
		{
			expression: "CC-BY-4.0",
			// CartoCiudad, an IGN/CNIG product within the Sistema Cartográfico Nacional.
			// Attribution reads `CartoCiudad CC-BY 4.0 scne.es`.
			evidence: [
				"Overture attribution page, Spain entry: scne.es under CC BY 4.0",
				"IGN license PDF linked by both the CNIG product page and Overture",
			],
			register: "OpenAddresses/scne.es",
		},
	],
	[
		"nl",
		{
			expression: "CC0-1.0",
			// BAG (Basisregistratie Adressen en Gebouwen) published by Kadaster through PDOK / NGR.
			evidence: [
				"Overture attribution page, Netherlands entry: BAG via PDOK / NGR under CC0 1.0",
				"Kadaster INSPIRE Addresses ATOM feed via PDOK (packages/corpus/lib/nl/adapters/kadaster/adapter.ts): CC0-1.0",
			],
			register: "OpenAddresses/NGR",
		},
	],
	[
		"mx",
		{
			expression: "LicenseRef-INEGI-Terms",
			// INEGI publishes Mexico's address data under its Términos de Libre Uso.
			// Commercial use requires `Fuente: INEGI, Censos Económicos`, with no share-alike term.
			evidence: [
				"Overture addresses-mx.parquet (2026-05-20.0): OpenAddresses/AddressForAll/INEGI on 100% of rows",
				"INEGI Términos de Libre Uso receipt (internal/strategy/rights-receipts/mx-gb-2026-09-27/mx-inegi-terminos.html), settled as LicenseRef-INEGI-Terms in packages/license/lib/obligations.ts and elected in packages/corpus/data/license-decisions.json (unchecked-access-free-mx-mx-business-legal-1)",
			],
			register: "OpenAddresses/AddressForAll/INEGI",
		},
	],
	[
		"nz",
		{
			expression: "CC-BY-4.0",
			// Land Information New Zealand (LINZ) layer 123113 (`NZ Addresses`) under CC BY 4.0.
			evidence: [
				"Overture addresses-nz.parquet (2026-11-18.0): nz/countrywide (2,433,794 rows, CC-BY-4.0)",
				"LINZ Data Service layer 123113 elected in packages/corpus/data/license-decisions.json (unchecked-corpus-input-nz-land-information-new-zealand): CC-BY-4.0",
			],
			register: "nz/countrywide (LINZ)",
		},
	],
	[
		"cz",
		{
			expression: "CC-BY-4.0",
			// Czech Office for Surveying, Mapping and Cadastre (ČÚZK) RÚIAN address points under CC BY 4.0.
			evidence: [
				"Overture addresses-cz.parquet (2026-11-18.0): ČÚZK (3,022,663 rows, CC-BY-4.0)",
				"ČÚZK Podmínky poskytování prostorových dat elected in packages/corpus/data/license-decisions.json (unchecked-corpus-input-cz-czech-office-for-surveying-mapping-and-cadast): CC-BY-4.0",
			],
			register: "ČÚZK",
		},
	],
	[
		"fi",
		{
			expression: "CC-BY-4.0",
			// Finnish Environment Institute (SYKE) open address data under CC BY 4.0.
			evidence: [
				"Overture addresses-fi.parquet (2026-11-18.0): fi/countrywide-fi (3,670,323 rows, CC-BY-4.0); 2026-06-17.0: OpenAddresses/Syke",
				"SYKE Ryhti open_address elected in packages/corpus/data/license-decisions.json (unchecked-access-free-fi-suomen-ymp-rist-keskus): CC-BY-4.0",
			],
			register: "fi/countrywide-fi / OpenAddresses/Syke",
		},
	],
	[
		"no",
		{
			expression: "CC-BY-4.0",
			// Norwegian Mapping Authority (Kartverket) Matrikkelen - Adresse under CC BY 4.0.
			evidence: [
				"Overture addresses-no.parquet (2026-11-18.0): no/countrywide (3,592,681 rows, CC-BY-4.0); 2026-06-17.0: Kartverket",
				"Kartverket Geonorge metadata record elected in packages/corpus/data/license-decisions.json (unchecked-access-free-no-kartverket): CC-BY-4.0",
			],
			register: "no/countrywide / Kartverket",
		},
	],
	[
		"pt",
		{
			expression: "CC-BY-4.0",
			// Statistics Portugal (INE) national address register under CC BY 4.0.
			evidence: [
				"Overture addresses-pt.parquet (2026-11-18.0): pt/countrywide (5,607,450 rows, CC-BY-4.0); 2026-06-17.0: OpenAddresses/PT-INE",
				"INE Portugal elected in packages/corpus/data/license-decisions.json (unchecked-corpus-input-pt-instituto-nacional-de-estat-stica): CC-BY-4.0",
			],
			register: "pt/countrywide / OpenAddresses/PT-INE",
		},
	],
	[
		"dk",
		{
			expression: "CC-BY-4.0",
			// DMI, Kort og Grunddata (formerly Klimadatastyrelsen / SDFI) transitioned
			// all open geographic data, including Danmarks Adresseregister (DAWA),
			// exclusively to CC BY 4.0 effective 2024-05-16.
			evidence: [
				"Overture addresses-dk.parquet (2026-11-18.0): dk/countrywide (3,933,282 rows); 2026-06-17.0: OpenAddresses/DAWA",
				"DMIKG terms receipt (packages/corpus/data/licenses/dk-dmikg-cc-by-4.0.md, retrieved 2026-12-02) and INSPIRE feed elected in packages/corpus/data/license-decisions.json (unchecked-access-free-dk-klimadatastyrelsen): CC-BY-4.0",
			],
			register: "dk/countrywide / OpenAddresses/DAWA",
		},
	],
	[
		"be",
		{
			expression: "CC-BY-4.0 AND LicenseRef-Vlaanderen-Gratis-Hergebruik-1.0",
			// Belgium's three BOSA BeSt Address regional extracts declare CC BY 4.0 on Wallonia (SPW),
			// Brussels (Paradigm), and BOSA's redistribution metadata, while Flanders' own INSPIRE
			// register record names Modellicentie voor gratis hergebruik Vlaanderen v1.0.
			// Both grants require only Attribution and zero share-alike.
			evidence: [
				"Overture addresses-be.parquet (2026-11-18.0): be/vlg/bosa-region-flanders-nl (4,189,939 rows), be/wal/bosa-region-wallonia-fr (1,968,875 rows), be/bru/bosa-region-brussels-fr (849,167 rows), all CC-BY-4.0",
				"Flanders (unchecked-access-free-be-agentschap-digitaal-vlaanderen), Wallonia (unchecked-access-free-be-service-public-de-wallonie-spw), and Brussels (unchecked-access-free-be-paradigm) elected in packages/corpus/data/license-decisions.json",
			],
			register: "be/{vlg,wal,bru}/bosa-region-*",
		},
	],
	[
		"at",
		{
			expression: "CC-BY-4.0",
			// BEV publishes `Adressregister Relationale Tabelle Stichtagsdaten` under CC BY 4.0.
			evidence: [
				"Overture addresses-at.parquet (2026-11-18.0): at/countrywide (2,523,030 rows, CC-BY-4.0); 2026-06-17.0: OpenAddresses/Bundesamt für Eich- und Vermessungswesen",
				"BEV Adressregister primary receipt (packages/corpus/data/licenses/at-bev-adressregister-cc-by-4.0.md, retrieved 2026-12-02), elected in packages/corpus/data/license-decisions.json (unchecked-access-free-at-bundesamt-f-r-eich-und-vermessungswesen-bev): CC-BY-4.0",
			],
			register: "at/countrywide / OpenAddresses/Bundesamt für Eich- und Vermessungswesen",
		},
	],
	[
		"ch",
		{
			expression: "LicenseRef-swisstopo-OGD",
			// swisstopo OGD terms permit commercial use, distribution, enrichment and processing
			// against source attribution (`Federal Office of Topography swisstopo` / `©swisstopo`).
			// Overture's addresses-ch.parquet omits `BDG_NAME`, the sole raw GWR column that held person names.
			evidence: [
				"Overture addresses-ch.parquet (2026-11-18.0): ch/countrywide (3,306,298 rows; 12 schema columns, BDG_NAME absent); 2026-06-17.0: OpenAddresses/Swisstopo",
				"swisstopo OGD terms elected in packages/corpus/data/license-decisions.json (unchecked-access-free-ch-bundesamt-f-r-landestopografie-swisstopo) and personalDataReview assessed in packages/corpus/data/source-resolutions.json (ch-property-building-1)",
			],
			register: "ch/countrywide / OpenAddresses/Swisstopo",
		},
	],
	[
		"pl",
		{
			expression: "LicenseRef-PL-GUGiK-Open",
			// Polish Law on Geodesy and Cartography Art. 40a governs this dataset.
			// GUGiK's INSPIRE record states no conditions apply.
			evidence: [
				"Overture addresses-pl.parquet (2026-11-18.0): 16 pl/<województwo> datasets (8,638,513 rows, LicenseRef-Public-Domain-PL-Geodesy-Law); 2026-06-17.0: OpenAddresses/Polish Law on Geodesy and Cartography",
				"GUGiK INSPIRE dataset record elected in packages/corpus/data/license-decisions.json (unchecked-access-free-pl-g-wny-urz-d-geodezji-i-kartografii): Brak warunków dostępu i użytkowania",
			],
			register: "pl/<województwo> / OpenAddresses/Polish Law on Geodesy and Cartography",
		},
	],
	[
		"jp",
		{
			expression: "LicenseRef-PDL-1.0 OR CC-BY-4.0",
			// MLIT Location Reference Information (ISJ / 位置参照情報) is block-level
			// (`街区レベル`, one representative point per block rather than building-level `住居番号`).
			// It is governed by Japan Public Data License v1.0 (PDL 1.0), whose section
			// 1.7 also grants reuse under CC BY 4.0.
			evidence: [
				"Overture addresses-jp.parquet (2026-06-17.0): OpenAddresses/Japanese Ministry of Land, Infrastructure and Transport (19,587,926 block-level rows)",
				"MLIT ISJ and Digital Agency PDL 1.0 primary receipt (packages/corpus/data/licenses/jp-mlit-isj-pdl-1.0.md, retrieved 2026-12-02), elected in packages/corpus/data/license-decisions.json (unchecked-access-free-jp-ministry-of-land-infrastructure-transport-and)",
			],
			register: "OpenAddresses/Japanese Ministry of Land, Infrastructure and Transport",
		},
	],
	[
		"ca",
		{
			expression: "LicenseRef-StatCan-Open-Licence AND CC-BY-4.0 AND LicenseRef-OGL-Yukon-2.0",
			// Statistics Canada (68.7%), Québec MRNF (31.2%), and Yukon (0.14%) all grant reuse
			// under attribution-only terms with commercial use permitted and zero share-alike.
			evidence: [
				"Overture addresses-ca.parquet (2026-05-20.0): OpenAddresses/Statistics Canada (11,546,819 rows), OpenAddresses/Le ministère des Ressources naturelles et des Forêts (5,247,256 rows), OpenAddresses/Yukon (24,012 rows)",
				"Verified primary receipts: packages/corpus/data/licenses/ca-statcan-open-licence.md (LicenseRef-StatCan-Open-Licence) and packages/corpus/data/licenses/ca-qc-mrnf-cc-by-4.0.md (CC-BY-4.0)",
				"Operator-verified receipt (2026-12-02): packages/corpus/data/licenses/ca-yukon-ogl-2.0.md confirms Version 2.0 of the Open Government Licence for Government of Yukon Information (LicenseRef-OGL-Yukon-2.0), cited by GeoYukon Civic_Address_Point.shp.xml and elected in packages/corpus/data/license-decisions.json (unchecked-access-free-ca-government-of-yukon)",
			],
			register: "OpenAddresses/{Statistics Canada, Le ministère des Ressources naturelles et des Forêts, Yukon}",
		},
	],
	[
		"br",
		{
			expression: "LicenseRef-BR-IBGE-Open-Data",
			// Provisionally registered by operator authorization on 2026-12-02 with attribution,
			// commercial use permitted, and no share-alike term.
			// Attribution:
			// `Fonte: IBGE — Censo Demográfico 2022, Cadastro Nacional de Endereços para Fins Estatísticos (CNEFE), 2024.`
			evidence: [
				"Overture addresses-br.parquet (2026-05-20.0): br_ibge (89,899,299 rows)",
				"Operator provisional registration (2026-12-02): packages/corpus/data/licenses/br-ibge-cnefe-open-data.md (LicenseRef-BR-IBGE-Open-Data, attribution `Fonte: IBGE — Censo Demográfico 2022, Cadastro Nacional de Endereços para Fins Estatísticos (CNEFE), 2024.`), elected in packages/corpus/data/license-decisions.json (unchecked-access-free-br-instituto-brasileiro-de-geografia-e-estat-sti)",
			],
			register: "br_ibge",
		},
	],
	[
		"lu",
		{
			expression: "CC0-1.0",
			// Administration du cadastre et de la topographie (ACT) BD-Adresses published on data.public.lu under CC0 1.0.
			evidence: [
				"Overture addresses-lu.parquet (2026-06-17.0): OpenAddresses/data.public.lu (179,157 rows)",
				"ACT BD-Adresses data.public.lu record elected in packages/corpus/data/license-decisions.json (unchecked-access-free-lu-administration-du-cadastre-et-de-la-topograph): CC0-1.0",
			],
			register: "OpenAddresses/data.public.lu",
		},
	],
	[
		"lv",
		{
			expression: "CC-BY-4.0",
			// Valsts zemes dienests publishes Latvia's State Address Register (Valsts adrešu reģistrs)
			// on data.gov.lv (operated by Valsts digitālās attīstības aģentūra) under CC BY 4.0.
			evidence: [
				"Overture addresses-lv.parquet (2026-06-17.0): OpenAddresses/Valsts digitālās attīstības aģentūra (549,594 rows; OpenAddresses lv/countrywide fetches data.gov.lv dataset varis-atvertie-dati)",
				"Valsts zemes dienests CKAN record (`varis-atvertie-dati`) elected in packages/corpus/data/license-decisions.json (unchecked-national-terms-lv-valsts-zemes-dienests): CC-BY-4.0",
			],
			register: "OpenAddresses/Valsts digitālās attīstības aģentūra",
		},
	],
	[
		"si",
		{
			expression: "CC-BY-4.0",
			// GURS (Surveying and Mapping Authority of the Republic of Slovenia) publishes Register naslovov under CC BY 4.0.
			evidence: [
				"Overture addresses-si.parquet (2026-06-17.0): GURS (579,215 rows)",
				"GURS Register naslovov ISO 19139 record and Splošni pogoji uporabe geodetskih podatkov elected in packages/corpus/data/license-decisions.json (unchecked-corpus-input-si-geodetska-uprava-republike-slovenije): CC-BY-4.0",
			],
			register: "GURS",
		},
	],
	[
		"sg",
		{
			expression: "LicenseRef-Singapore-Open-Data-1.0",
			// Singapore Land Authority OneMap address data redistributed through OpenAddresses under the
			// Singapore Open Data Licence version 1.0 (attribution and indemnity, zero share-alike).
			evidence: [
				"Overture addresses-sg.parquet (2026-06-17.0): OpenAddresses/Singapore Land Authority (142,210 rows)",
				"Singapore Open Data Licence version 1.0 elected in packages/corpus/data/license-decisions.json (unchecked-corpus-input-sg-singapore-land-authority)",
			],
			register: "OpenAddresses/Singapore Land Authority",
		},
	],
	[
		"li",
		{
			expression: "LicenseRef-LI-LLV-OGD-2",
			// Liechtensteinische Landesverwaltung Verzeichnis der Gebäudeadressen under
			// Nutzungsbedingungen für Open Government Data der Liechtensteinischen
			// Landesverwaltung (ABI/OGD-Version 2, 5.2.2021): commercial use permitted,
			// zero share-alike, attribution (`Liechtensteinische Landesverwaltung`),
			// terms pass-through, and free redistribution of raw data.
			evidence: [
				"Overture addresses-li.parquet (2026-05-20.0): OpenAddresses/Liechtensteinische Landesverwaltung (12,946 rows)",
				"ABI/OGD-Version 2 (5.2.2021) PDF receipt elected in packages/corpus/data/license-decisions.json (unchecked-corpus-input-li-liechtensteinische-landesverwaltung)",
			],
			register: "OpenAddresses/Liechtensteinische Landesverwaltung",
		},
	],
])

/**
 * Returns what's known about a country's grant, or `undefined` for a country with no entry.
 *
 * A caller that needs to reason about an unsettled grant reads this.
 * A caller that needs an expression to record uses {@link licenseForOvertureCountry},
 * which refuses one that's unsettled.
 */
export function overtureCountryLicense(countryCode: string): OvertureCountryLicense | null {
	return COUNTRY_LICENSES.get(countryCode.toLowerCase()) ?? null
}

/**
 * Returns the SPDX license expression a country's national address-point database is published under.
 *
 * @throws When the country has no entry, or when its entry holds candidate readings
 * rather than a settled expression.
 * A build that stamped a candidate would record an unverified grant.
 * The artifact would preserve that claim for as long as it exists.
 */
export function licenseForOvertureCountry(countryCode: string): string {
	const entry = overtureCountryLicense(countryCode)

	if (!entry) {
		throw new Error(
			`No license registered for country "${countryCode}". Add it to COUNTRY_LICENSES in national-overture.ts.`
		)
	}

	if (!entry.expression) {
		const candidates = entry.candidates?.join(" or ") ?? "none recorded"

		throw new Error(
			`The grant on ${countryCode}'s ${entry.register} rows is unsettled: ${candidates}. ` +
				`Evidence: ${entry.evidence.join("; ")}. ` +
				`Stamping either candidate would record a grant nobody established, so this build stops. ` +
				`Settle it and give the entry an \`expression\` in COUNTRY_LICENSES.`
		)
	}

	return entry.expression
}

/**
 * Lists the lowercase country codes that have a registered national Overture address-point locale.
 */
export function supportedOvertureCountries(): string[] {
	return registry.supported()
}

/**
 * Returns the path of a country's national address-point database, in the same directory
 * the older per-state files of `#geocode/layers/us/state-files` sit in.
 *
 * The provider treats a missing file as no rooftop tier, so a path anywhere
 * else would hide an existing database.
 */
export function nationalAddressPointsPath(dataRoot: PathBuilderLike, countryCode: string): string {
	return addressPointDatabaseRoot(dataRoot)(`address-points-${countryCode.toLowerCase()}.db`).toString()
}

const NATIONAL_ADDRESS_POINTS_FILENAME = /^address-points-([a-z]{2})\.db$/u
const COUNTRY_CODE_PATTERN = /^[a-z]{2}$/u

/**
 * Opens and caches national Overture rooftop lookups by country.
 *
 * Discovers every `address-points-<cc>.db` file on disk and every country-scoped
 * national address-point entry in the active selection.
 * Keys each country under {@link streetLocaleForCountry}.
 *
 * Use {@link OvertureNationalDatabaseProvider.create}, because `for` answers
 * only from what `warm` found on disk.
 */
export class OvertureNationalDatabaseProvider implements RegionDatabaseProvider<string, RegionDatabases> {
	readonly #dataRoot: PathBuilderLike
	readonly #cache = new Map<string, RegionDatabases>()
	readonly #onDisk = new Set<string>()
	/**
	 * Per-country paths the active selection lists, read in place of the conventional path.
	 */
	readonly #selected = new Map<string, string>()
	readonly #catalog: LayerCatalog | undefined
	#warmPromise?: Promise<void>

	constructor(dataRoot: PathBuilderLike, catalog?: LayerCatalog) {
		this.#dataRoot = dataRoot
		this.#catalog = catalog
	}

	/**
	 * @param catalog One reading of the active selection.
	 * Read here when omitted.
	 */
	static async create(dataRoot: PathBuilderLike, catalog?: LayerCatalog): Promise<OvertureNationalDatabaseProvider> {
		const provider = new OvertureNationalDatabaseProvider(dataRoot, catalog)

		await provider.warm()

		return provider
	}

	readonly warm = (): Promise<void> => (this.#warmPromise ??= this.#probe())

	#path(cc: string): string {
		return this.#selected.get(cc) ?? nationalAddressPointsPath(this.#dataRoot, cc)
	}

	async #probe(): Promise<void> {
		const catalog = this.#catalog ?? (await LayerCatalog.read(this.#dataRoot))
		const countries = new Set<string>()

		for (const entry of catalog.selection?.entries ?? []) {
			if (entry.role === ServingRole.AddressPoints && entry.scope.country && entry.scope.subdivision === null) {
				const lowered = entry.scope.country.toLowerCase()

				if (COUNTRY_CODE_PATTERN.test(lowered)) {
					countries.add(lowered)
				}
			}
		}

		const root = addressPointDatabaseRoot(this.#dataRoot)

		if (await pathExists(root)) {
			for (const entry of await sortedGlob(root, "address-points-*.db")) {
				const match = NATIONAL_ADDRESS_POINTS_FILENAME.exec(basename(entry.toString()))

				if (match?.[1]) {
					countries.add(match[1])
				}
			}
		}

		for (const cc of [...countries].toSorted()) {
			// National Overture countries and BAN (fr) are disjoint today.
			// A selection entry for one of these countries lists its Overture database first.
			// An OpenStreetMap build in the same entry is consulted after this one.
			const selected = await catalog.firstPath(
				ServingRole.AddressPoints,
				{ country: cc.toUpperCase(), subdivision: null },
				isNationalAddressPointArtifact
			)

			if (selected) {
				this.#selected.set(cc, selected)
			}

			const path = this.#path(cc)

			if (await pathExists(path)) {
				this.#onDisk.add(path)
			}
		}
	}

	/**
	 * Returns the rooftop lookup for an ISO 3166-1 alpha-2 country.
	 * Returns `{}` when its database isn't on disk.
	 */
	readonly for = (country: string): RegionDatabases => {
		const cc = country.toLowerCase()
		const cached = this.#cache.get(cc)

		if (cached) return cached

		const entry: RegionDatabases = {}

		if (COUNTRY_CODE_PATTERN.test(cc)) {
			const path = this.#path(cc)

			if (this.#onDisk.has(path)) {
				// National registers can store the postal district or municipal name in `locality_norm`,
				// which differs from a village or neighborhood name written on the address line
				// (for example Danish `4050 Onsved` stored under `skibby` or `8700 Lund` under `horsens`).
				entry.addressPoints = new AddressPointSqliteLookup(path, {
					streetLocale: streetLocaleForCountry(cc),
					localityLevel: "finest",
				})
			}
		}

		this.#cache.set(cc, entry)

		return entry
	};

	[Symbol.dispose](): void {
		for (const entry of this.#cache.values()) {
			;(entry.addressPoints as Disposable | undefined)?.[Symbol.dispose]()
		}

		this.#cache.clear()
	}
}
