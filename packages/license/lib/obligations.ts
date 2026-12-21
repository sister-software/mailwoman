// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Summarizes the obligations of an SPDX license expression for `mailwoman doctor`.
 *   The summary is a debugging aid and gives no legal advice.
 */

import { z } from "zod"

import { ExpressionOperator, licenseExpressionTerms, licenseWithoutException } from "#expression"

/**
 * The obligation classes the summary reports.
 *
 * - `attribution` requires crediting the source where derived results are shown or redistributed.
 * - `share_alike` requires a derived work or database to use the same license, as in ODbL and AGPL.
 * - `source_offer` requires offering the source, including modifications,
 *   to network users (AGPL-3.0 section 13).
 *
 * Seven more classes arise from a publisher's own terms or statutory rules rather than from SPDX licenses.
 * A license decision records them in its `obligations` field with the publisher's words.
 *
 * Repository-defined `LicenseRef-` entries (such as `LicenseRef-Open-GNAF-EULA-2016`,
 * `LicenseRef-KR-Juso-Coordinates-Domestic-Only`, or `LicenseRef-UPU-POSTCODE-Proprietary`)
 * also record them in `KNOWN_OBLIGATIONS`.
 *
 * - `use_restriction` limits a use of the data without withholding it, such as a
 *   mailing-list ban or `not intended for use in mapping products for resale`.
 *   The quoted limit is the obligation.
 * - `notice_pass_through` requires a text, such as a disclaimer, to travel with the data
 *   or with an application built on it.
 *   The text is printed verbatim wherever the data is passed on.
 * - `indemnity` requires the user to indemnify, defend or hold harmless the publisher.
 *   It allocates liability and restricts no use, so it decides no operation's permission.
 * - `data_residency` restricts processing, storage, or distribution of the data to one jurisdiction,
 *   or prohibits cross-border export without statutory approval (such as 도로명주소법 제25조 제10항 and 시행령 제46조).
 *   A layer with `data_residency` cannot be published at tier `shipped`
 *   and stays `build-local` or `private`.
 * - `confidentiality` treats the dataset or its terms as confidential or trade-secret material.
 *   It bars disclosure or embedding in public, commercial, or shipped artifacts.
 * - `deletion_on_termination` requires complete deletion upon expiry or termination.
 *   That duty bars irreversible neural training and distributed static binaries.
 * - `third_party_software_restriction` prohibits loading, merging, or processing the dataset
 *   in third-party software without explicit written authorization from the upstream licensor.
 */
export const LicenseObligation = {
	Attribution: "attribution",
	ShareAlike: "share_alike",
	SourceOffer: "source_offer",
	UseRestriction: "use_restriction",
	NoticePassThrough: "notice_pass_through",
	Indemnity: "indemnity",
	DataResidency: "data_residency",
	Confidentiality: "confidentiality",
	DeletionOnTermination: "deletion_on_termination",
	ThirdPartySoftwareRestriction: "third_party_software_restriction",
} as const

/**
 * An obligation class.
 */
export type LicenseObligation = (typeof LicenseObligation)[keyof typeof LicenseObligation]

/**
 * Every recorded obligation class, in declaration order.
 */
export const LICENSE_OBLIGATIONS = [
	LicenseObligation.Attribution,
	LicenseObligation.ShareAlike,
	LicenseObligation.SourceOffer,
	LicenseObligation.UseRestriction,
	LicenseObligation.NoticePassThrough,
	LicenseObligation.Indemnity,
	LicenseObligation.DataResidency,
	LicenseObligation.Confidentiality,
	LicenseObligation.DeletionOnTermination,
	LicenseObligation.ThirdPartySoftwareRestriction,
] as const

/**
 * Zod schema for {@link LicenseObligation}.
 */
export const LicenseObligationSchema = z
	.enum(LICENSE_OBLIGATIONS)
	.meta({ id: "LicenseObligation", description: "A recorded license obligation class." })

/**
 * The known obligations of each SPDX identifier.
 *
 * An empty list means the license has no obligations.
 * An identifier missing from the table is reported as unrecognized so that an
 * unknown license never reads as obligation-free.
 */
const KNOWN_OBLIGATIONS: ReadonlyMap<string, readonly LicenseObligation[]> = new Map<
	string,
	readonly LicenseObligation[]
>([
	["AGPL-3.0-only", [LicenseObligation.Attribution, LicenseObligation.ShareAlike, LicenseObligation.SourceOffer]],
	["AGPL-3.0-or-later", [LicenseObligation.Attribution, LicenseObligation.ShareAlike, LicenseObligation.SourceOffer]],
	// Section 4 of commercial-LICENSE.md requires attribution.
	["LicenseRef-Commercial", [LicenseObligation.Attribution]],
	["ODbL-1.0", [LicenseObligation.Attribution, LicenseObligation.ShareAlike]],
	// Open Data Commons publishes an attribution-only license beside ODbL.
	// Readers confuse them because both are ODC.
	// This one has no share-alike term.
	["ODC-By-1.0", [LicenseObligation.Attribution]],
	// Every identifier `readLicenseRecord` can resolve a share-alike mention to belongs here,
	// so a stated CC-BY-SA grant reads as carrying share-alike rather than as an unrecognized identifier.
	["CC-BY-SA-4.0", [LicenseObligation.Attribution, LicenseObligation.ShareAlike]],
	["CC-BY-SA-3.0", [LicenseObligation.Attribution, LicenseObligation.ShareAlike]],
	["CC-BY-SA-2.0", [LicenseObligation.Attribution, LicenseObligation.ShareAlike]],
	["OGL-UK-3.0", [LicenseObligation.Attribution]],
	["CDLA-Permissive-2.0", [LicenseObligation.Attribution]],
	["CC-BY-4.0", [LicenseObligation.Attribution]],
	// Creative Commons Attribution 3.0 Intergovernmental Organization (used by HDX COD-AB datasets).
	["CC-BY-3.0-IGO", [LicenseObligation.Attribution]],
	["CC0-1.0", []],
	["PDDL-1.0", []],
	// The Datenlizenz Deutschland pair.
	// Zero permits any use without restrictions or conditions.
	// Namensnennung requires a source note naming the provider, the license and the dataset URI.
	// It also requires a mark on changed data.
	// Both texts are retained at internal/strategy/rights-receipts/address-skeletons-2026-10-17/.
	["DL-DE-ZERO-2.0", []],
	["DL-DE-BY-2.0", [LicenseObligation.Attribution]],
	// US Government works have no copyright under 17 U.S.C. § 105. SPDX has no identifier for them, so this
	// `LicenseRef` is defined in docs/engineering/reference/layer-interface.mdx.
	["LicenseRef-USGov-Public-Domain", []],
	// BAN publishes under Licence Ouverte 2.0.
	["etalab-2.0", [LicenseObligation.Attribution]],
	// The Taiwanese address registers behind Overture-TW use this license.
	// The grant is void without the attribution statement, so the per-agency
	// attribution list ships with the data.
	["OGDL-Taiwan-1.0", [LicenseObligation.Attribution]],
	// Mexico's national statistics institute publishes under its own "Términos de Libre Uso de la
	// Información del INEGI", which identifies no Creative Commons license and includes no version.
	// The terms permit copying, publishing, adapting, extracting and commercial use.
	// They require the credit `Fuente: INEGI, <product name>`.
	// They state no share-alike term.
	// Retrieved 2026-09-27 and retained at internal/strategy/rights-receipts/mx-gb-2026-09-27/mx-inegi-terminos.html.
	["LicenseRef-INEGI-Terms", [LicenseObligation.Attribution]],
	// The Flemish Region's Modellicentie voor gratis hergebruik Vlaanderen v1.0,
	// governing agentschap Digitaal Vlaanderen's address register.
	// Article 4 requires source attribution (`Bron: Digitaal Vlaanderen`) as its sole condition.
	// Article 5 vests intellectual property in derived works in the licensee, with no share-alike term.
	// Retrieved 2026-09-30 and retained at internal/strategy/rights-receipts/eu-inspire-addresses-2026-09-30/.
	["LicenseRef-Vlaanderen-Gratis-Hergebruik-1.0", [LicenseObligation.Attribution]],
	// Poland's Head Office of Geodesy and Cartography (GUGiK) publishes national address
	// data under Article 40a of the Polish Law on Geodesy and Cartography.
	// The INSPIRE dataset record states `Brak warunków dostępu i użytkowania` (no conditions apply).
	// Retrieved 2026-10-01 and retained at internal/strategy/rights-receipts/eu-inspire-addresses-2026-09-30/.
	["LicenseRef-PL-GUGiK-Open", []],
	// Switzerland's Federal Office of Topography (swisstopo) publishes open geodata under
	// its `Nutzungsbedingungen für kostenlose Geodaten und Geodienste (OGD)`.
	// The terms permit use, distribution, enrichment, processing and commercial use
	// against a mandatory source reference, with no share-alike term.
	// Retrieved 2026-10-01 and retained at internal/strategy/rights-receipts/eu-inspire-addresses-2026-09-30/.
	["LicenseRef-swisstopo-OGD", [LicenseObligation.Attribution]],
	// Japan's Public Data License v1.0 (`公共データ利用規約（第1.0版）`, PDL 1.0), published by the
	// Digital Agency and applied by MLIT to Location Reference Information (ISJ / 位置参照情報).
	// Section 1 permits reproduction, adaptation and commercial use with attribution and no share-alike term.
	// Section 1.7 declares compatibility with CC BY 4.0 and permits reuse under CC BY 4.0.
	// Retrieved 2026-12-02 and retained at packages/corpus/data/licenses/jp-mlit-isj-pdl-1.0.md.
	["LicenseRef-PDL-1.0", [LicenseObligation.Attribution]],
	// The `Statistics Canada Open Licence`, governing the National Address Register.
	// The grant permits worldwide, royalty-free use, reproduction, adaptation,
	// distribution, sale and sublicensing of the Information and Value-added Products
	// against source acknowledgement, with no share-alike term.
	// Retrieved 2026-12-02 and retained at `packages/corpus/data/licenses/ca-statcan-open-licence.md`.
	["LicenseRef-StatCan-Open-Licence", [LicenseObligation.Attribution]],
	// The `Open Government Licence for Government of Yukon Information, Version 2.0`,
	// governing GeoYukon's civic address points in Overture `addresses-ca.parquet`.
	// Permits commercial use, reproduction and adaptation against source attribution,
	// with no share-alike term.
	// Operator-verified 2026-12-02 and recorded at `packages/corpus/data/licenses/ca-yukon-ogl-2.0.md`.
	["LicenseRef-OGL-Yukon-2.0", [LicenseObligation.Attribution]],
	// Brazil's IBGE Censo Demográfico 2022 CNEFE dataset, provisionally registered
	// by operator authorization on 2026-12-02.
	// Commercial use is permitted with no share-alike term and mandatory attribution:
	// `Fonte: IBGE — Censo Demográfico 2022, Cadastro Nacional de Endereços para Fins Estatísticos (CNEFE), 2024.`
	// Recorded at `packages/corpus/data/licenses/br-ibge-cnefe-open-data.md`.
	["LicenseRef-BR-IBGE-Open-Data", [LicenseObligation.Attribution]],
	// Government Open Data License – India (GODL-India), Gazette of India Extraordinary
	// Part I—Section 1 No. 42 (2017-02-13, Notification No. 8 (2)/2013-EG-I).
	// Section 3 grants a worldwide, royalty-free, non-exclusive license to use, adapt, publish,
	// translate, add value, and create derivative works (including products and services) for commercial
	// and non-commercial purposes, conditioned on attribution (Sections 4a–b, 5) and non-endorsement
	// (Section 4c), with no share-alike term and excluding personal information (Section 6a).
	// Retrieved 2026-12-18 and retained at `packages/corpus/data/licenses/in-godl-india-2017.md`.
	["LicenseRef-GODL-India", [LicenseObligation.Attribution]],
	// The `Singapore Open Data Licence version 1.0`, governing Singapore Land Authority
	// OneMap address data redistributed through OpenAddresses and Overture.
	// The license permits commercial use, adaptation, and distribution with no share-alike term,
	// requires conspicuous source attribution with a link to the license, and includes an indemnity clause.
	// Retrieved 2026-10-17 and retained at internal/strategy/rights-receipts/training-sources-2026-10-17/C/.
	["LicenseRef-Singapore-Open-Data-1.0", [LicenseObligation.Attribution, LicenseObligation.Indemnity]],
	// Liechtenstein's Nutzungsbedingungen für Open Government Data der Liechtensteinischen
	// Landesverwaltung (ABI/OGD-Version 2, 5.2.2021), governing Verzeichnis der Gebäudeadressen.
	// Commercial use, adaptation, and combination are permitted with no share-alike term.
	// Redistribution of the data requires crediting `Liechtensteinische Landesverwaltung`, enclosing
	// or linking the terms, and distributing the raw data without charge (`kostenfrei weitergegeben`).
	// Retrieved 2026-10-18 and retained at internal/strategy/rights-receipts/training-sources-2026-10-18/H/.
	[
		"LicenseRef-LI-LLV-OGD-2",
		[LicenseObligation.Attribution, LicenseObligation.NoticePassThrough, LicenseObligation.UseRestriction],
	],
	// The GEBCO undersea gazetteer, under the operator's own election of 2026-11-02 (#2896).
	// GEBCO and NOAA NCEI publish it with a citation request and no stated restriction.
	// The disclaimer excludes only navigation and safety-at-sea use.
	// The election rests on that publication without a written grant, and a request for one has gone to GEBCO.
	// The citation is the obligation it records.
	["LicenseRef-GEBCO-Operator-Election", [LicenseObligation.Attribution]],
	// OurAirports' data page states "All data is released to the Public Domain"
	// and cites no license instrument.
	// Its request for credit adds "you're not required to", so the table records no obligation.
	["LicenseRef-OurAirports-Public-Domain", []],
	// The Who's On First records (#3163).
	// Each repository's `LICENSE.md` requires a link back to that license.
	// The attribution notice holds the link.
	// Its sources' grants require their credits.
	// Wikipedia supplies 14 point geometries and 2,338 populations under CC BY-SA 3.0.
	// Those are facts.
	// The license's Section 2 leaves uses free from copyright unrestricted.
	// Its share-alike term therefore reaches none of them.
	// No record the admin build reads takes geometry or a stored property from
	// a source the WOF source list types as restricted or non-commercial.
	// docs/engineering/reference/layer-interface.mdx records the count.
	["LicenseRef-WhosOnFirst-Mixed", [LicenseObligation.Attribution]],
	// Australia's Open Geo-coded National Address File (G-NAF) End User License Agreement
	// (26 February 2016), published through data.gov.au by Geoscape Australia (PSMA).
	// Its text follows CC BY 4.0 (§3(a) attribution) with no share-alike term,
	// and §2(a)(2) adds a use restriction barring use of the data to generate an address
	// or a compilation of addresses for sending mail unless each address is verified
	// as deliverable against a secondary source other than G-NAF.
	// Retained at internal/strategy/rights-receipts/training-sources-2026-10-17/C/ and elected as
	// `unchecked-corpus-input-au-geoscape-australia` in packages/corpus/data/license-decisions.json.
	["LicenseRef-Open-GNAF-EULA-2016", [LicenseObligation.Attribution, LicenseObligation.UseRestriction]],
	// South Korea's Ministry of the Interior and Safety (행정안전부) coordinate and electronic-map
	// products (도로명주소 위치정보요약DB and 도로명주소 전자지도, including OpenAddresses `kr/*` `entrc_*` extracts).
	// Provision requires a separate application and purpose-of-use review under 도로명주소법
	// 시행령 제46조 (시행규칙 제53조). 도로명주소법 제25조 제10항 prohibits taking restricted spatial
	// address maps out of Korea without ministerial permission.
	// See `docs/superpowers/plans/counsel-dossier.md` §4 and `packages/corpus/lib/kr/AGENTS.md`.
	[
		"LicenseRef-KR-Juso-Coordinates-Domestic-Only",
		[LicenseObligation.Attribution, LicenseObligation.DataResidency, LicenseObligation.UseRestriction],
	],
	// Universal Postal Union (UPU) POST*CODE® Universal DataBase proprietary contract.
	// The contract treats the dataset and terms as confidential material.
	// It requires complete deletion upon expiry or termination and restricts use.
	// It prohibits processing the dataset in third-party software without written consent.
	// Refused under `unchecked-access-licensed-ch-universal-postal-union` in license-decisions.json.
	[
		"LicenseRef-UPU-POSTCODE-Proprietary",
		[
			LicenseObligation.Confidentiality,
			LicenseObligation.DeletionOnTermination,
			LicenseObligation.ThirdPartySoftwareRestriction,
			LicenseObligation.UseRestriction,
		],
	],
	// Customer-owned private BYOD layers (`custom-address-points`, `custom-entity-aliases`).
	// The operator owns or holds private rights to these rows.
	// They impose zero external open-data obligations.
	["LicenseRef-Customer-Private", []],
	// `LicenseRef-US-Mixed`, the US address layer, is deliberately absent.
	// Its sources owe different obligations, and the build admits only those the register lets it
	// serve. docs/engineering/reference/layer-interface.mdx counts them by basis and obligation class.
	["MIT", [LicenseObligation.Attribution]],
	["Apache-2.0", [LicenseObligation.Attribution]],
])

/**
 * A summarized license expression.
 */
export interface LicenseSummary {
	/**
	 * The expression as recorded.
	 */
	expression: string
	/**
	 * The expression's identifiers in order.
	 * `AGPL-3.0-only OR LicenseRef-Commercial` has two.
	 */
	identifiers: string[]
	/**
	 * The union of the known obligations of every identifier.
	 *
	 * For `OR`, this union applies until a branch is chosen, as `chooseLicenseBranch` in
	 * `@mailwoman/core/license/branch` does for Mailwoman's own license.
	 */
	obligations: LicenseObligation[]
	/**
	 * Whether every identifier is in the known table.
	 *
	 * `NOASSERTION`, a vendor-suffixed identifier such as `pddl-1.0-USGov-nrcs`
	 * and a misspelling are all unrecognized.
	 */
	recognized: boolean
	/**
	 * The identifiers missing from the known table.
	 */
	unrecognized: string[]
}

/**
 * Splits an SPDX expression into its identifiers.
 *
 * The function removes parentheses and splits on `AND` and `OR`.
 * A `WITH` exception stays attached to its license.
 */
export function licenseIdentifiers(expression: string): string[] {
	return licenseExpressionTerms(expression, [ExpressionOperator.And, ExpressionOperator.Or])
}

/**
 * Summarizes the known obligations of an SPDX expression.
 */
export function summarizeLicense(expression: string): LicenseSummary {
	const identifiers = licenseIdentifiers(expression)
	const obligations = new Set<LicenseObligation>()
	const unrecognized: string[] = []

	for (const identifier of identifiers) {
		const known = KNOWN_OBLIGATIONS.get(licenseWithoutException(identifier))

		if (!known) {
			unrecognized.push(identifier)

			continue
		}

		for (const obligation of known) {
			obligations.add(obligation)
		}
	}

	return {
		expression,
		identifiers,
		obligations: [...obligations],
		recognized: identifiers.length > 0 && unrecognized.length === 0,
		unrecognized,
	}
}

const LICENSE_REF = /^LicenseRef-[A-Za-z0-9.-]+$/u

/**
 * Throws unless every identifier in the expression may be recorded in a layer manifest.
 *
 * An admissible identifier is in the obligations table, matches `LicenseRef-…`, or is `NOASSERTION`.
 * A `WITH` exception is ignored, as it is in {@link summarizeLicense}.
 * The doctor reports `NOASSERTION` as degraded.
 *
 * A manifest is sealed, so an unknown identifier is rejected at build time.
 */
export function assertAdmissibleLicenseExpression(expression: string, context = "license"): void {
	for (const identifier of licenseIdentifiers(expression)) {
		const license = licenseWithoutException(identifier)

		if (license === "NOASSERTION" || KNOWN_OBLIGATIONS.has(license) || LICENSE_REF.test(license)) continue

		throw new Error(
			`${context}: ${JSON.stringify(identifier)} is not an admissible license identifier. Use the SPDX identifier the obligations table knows (packages/license/lib/obligations.ts), a LicenseRef- this repository defines, or NOASSERTION.`
		)
	}
}
