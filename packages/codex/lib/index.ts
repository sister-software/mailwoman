// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Per-address-system postal reference data and branded types.
 *
 *   Each address system (the USPS for the United States, La Poste for France, Deutsche Post for Germany
 *   and others) has its own conventions for a postcode, a street suffix or a unit designator.
 *   This package is the shared, dependency-free home for that reference knowledge,
 *   kept apart from the tokenizer and solver in `@mailwoman/core`.
 */

export {
	ADDRESS_SYSTEM_CONVENTIONS,
	conventionsForSystem,
	type AddressSystemConventions,
} from "#address/system/conventions"

export {
	isPostalStandard,
	POSTAL_STANDARDS,
	PostalStandard,
	resolvePostalStandard,
	STANDARDIZATION_ISSUE_CODES,
	StandardizationIssueCode,
	standardizeComponents,
	type StandardizationChange,
	type StandardizationIssue,
	type StandardizeComponentsOptions,
	type StandardizedAddress,
} from "#address/standardize"

export * from "#labels/street/abbreviations"
export * from "#component"
export * from "#names/normalize"
export * from "#labels/placetype-map"
export * from "#designators/guideline"
export * as au from "#au"
export * as ca from "#ca"
export * as de from "#de"
export * as fr from "#fr"
export * as gb from "#gb"
export * as jp from "#jp"
export * as levels from "#designators/level-semantics"
export * as nz from "#nz"

export type { SystemCode } from "#address/system/code"

export * as us from "#us"
