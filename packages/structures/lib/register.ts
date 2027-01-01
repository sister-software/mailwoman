// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Assembles the structure-source register from each jurisdiction's sources and audits it.
 *
 *   Ask {@linkcode publishProblems} whether a source may reach a published layer.
 *   A source is admitted only under an elected decision that permits every
 *   operation in {@link PUBLISH_OPERATIONS}.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import {
	auditLicenseDecision,
	LicenseReviewState,
	OperationPermission,
	operationProblems,
	operationReadingProblem,
	purposeFor,
	UsePurpose,
} from "@mailwoman/license/decision"

import { BR_LICENSES, BR_SOURCES } from "#br/sources"
import { CH_LICENSES, CH_SOURCES } from "#ch/sources"
import { DE_LICENSES, DE_SOURCES } from "#de/sources"
import { FI_LICENSES, FI_SOURCES } from "#fi/sources"
import { INTERNATIONAL_LICENSES, INTERNATIONAL_SOURCES } from "#international/sources"
import { JP_LICENSES, JP_SOURCES } from "#jp/sources"
import { NL_LICENSES, NL_SOURCES } from "#nl/sources"
import {
	AssetDistribution,
	EARTH_DELIVERY_OPERATIONS,
	INTERNATIONAL,
	PUBLISH_OPERATIONS,
	StructureOperation,
	type StructureSource,
	type StructureSourceRegister,
} from "#types"
import { US_LICENSES, US_SOURCES } from "#us/sources"

/**
 * The register as the jurisdiction modules declare it.
 */
export const STRUCTURE_SOURCE_REGISTER: StructureSourceRegister = {
	sources: [
		...INTERNATIONAL_SOURCES,
		...BR_SOURCES,
		...CH_SOURCES,
		...DE_SOURCES,
		...FI_SOURCES,
		...JP_SOURCES,
		...NL_SOURCES,
		...US_SOURCES,
	],
	licenses: [
		...INTERNATIONAL_LICENSES,
		...BR_LICENSES,
		...CH_LICENSES,
		...DE_LICENSES,
		...FI_LICENSES,
		...JP_LICENSES,
		...NL_LICENSES,
		...US_LICENSES,
	],
}

/**
 * Returns every reason a source may not reach a published layer, or an empty array when it may.
 */
export function publishProblems(
	source: StructureSource,
	register: StructureSourceRegister = STRUCTURE_SOURCE_REGISTER,
	operations: readonly StructureOperation[] = PUBLISH_OPERATIONS
): string[] {
	const decision = register.licenses.find((entry) => entry.licenseID === source.license)

	return operationProblems(source.license, decision, operations)
}

/**
 * Options for {@link earthDeliveryProblems}.
 */
export interface EarthDeliveryCheckOptions {
	readonly operations?: readonly StructureOperation[]
	readonly purposes?: readonly UsePurpose[]
}

/**
 * Returns every reason a source may not be delivered for Mailwoman Earth under the requested
 * operations and {@link UsePurpose} set, checking both `operations` and `purposeFor` reviews.
 *
 * Unlike {@link publishProblems}, missing purpose reviews (such as `commercial-use` or `sale`)
 * are reported individually so first-party service runtime delivery and downstream
 * customer sales stay independently auditable.
 */
export function earthDeliveryProblems(
	source: StructureSource,
	register: StructureSourceRegister = STRUCTURE_SOURCE_REGISTER,
	options: EarthDeliveryCheckOptions = {}
): string[] {
	const operations = options.operations ?? EARTH_DELIVERY_OPERATIONS
	const purposes = options.purposes ?? [UsePurpose.CommercialUse]
	const decision = register.licenses.find((entry) => entry.licenseID === source.license)
	const problems = operationProblems(source.license, decision, operations)

	if (!decision || decision.state !== LicenseReviewState.Elected) {
		return problems
	}

	const reportedPurposeLabels = new Set<string>()

	for (const purpose of purposes) {
		for (const operation of operations) {
			const { reading, label } = purposeFor(decision, operation, purpose)

			if (reading.permission !== OperationPermission.Permitted && !reportedPurposeLabels.has(label)) {
				reportedPurposeLabels.add(label)
				problems.push(operationReadingProblem(label, reading))
			}
		}
	}

	return problems
}

/**
 * Evaluates a structure source against one {@link AssetDistribution} channel's
 * required operations and commercial use purposes.
 */
export function distributionProblems(
	source: StructureSource,
	distribution: AssetDistribution,
	register: StructureSourceRegister = STRUCTURE_SOURCE_REGISTER
): string[] {
	switch (distribution) {
		case AssetDistribution.Private:
			return earthDeliveryProblems(source, register, {
				operations: [StructureOperation.Fetch, StructureOperation.Convert, StructureOperation.Adapt],
				purposes: [],
			})

		case AssetDistribution.ServiceRuntime:
			return earthDeliveryProblems(source, register, {
				operations: EARTH_DELIVERY_OPERATIONS,
				purposes: [UsePurpose.CommercialUse],
			})

		case AssetDistribution.CustomerDeployment:
			return earthDeliveryProblems(source, register, {
				operations: PUBLISH_OPERATIONS,
				purposes: [UsePurpose.CommercialUse, UsePurpose.Sale],
			})

		case AssetDistribution.PublicRedistribution:
			return earthDeliveryProblems(source, register, {
				operations: PUBLISH_OPERATIONS,
				purposes: [UsePurpose.CommercialUse],
			})
	}
}

/**
 * Returns every problem with the register's own records: duplicate or dangling ids,
 * a source id or region that disagrees with its jurisdiction, and each decision's audit.
 */
export function auditStructureRegister(register: StructureSourceRegister = STRUCTURE_SOURCE_REGISTER): string[] {
	const problems: string[] = []
	const sourceIDs = new Set<string>()
	const licenseIDs = new Set(register.licenses.map((decision) => decision.licenseID))
	const referenced = new Set(register.sources.map((source) => source.license))

	for (const source of register.sources) {
		const named = stringifyJSON(source.sourceID)

		if (sourceIDs.has(source.sourceID)) {
			problems.push(`source ${named} is declared twice`)
		}

		sourceIDs.add(source.sourceID)

		if (!source.sourceID.startsWith(`${source.jurisdiction}-`)) {
			problems.push(`source ${named} does not start with its jurisdiction ${stringifyJSON(source.jurisdiction)}`)
		}

		if (source.jurisdiction !== INTERNATIONAL && !/^[a-z]{2}$/.test(source.jurisdiction)) {
			problems.push(`source ${named} has jurisdiction ${stringifyJSON(source.jurisdiction)}, not an alpha-2 code`)
		}

		if (source.region && !source.region.startsWith(`${source.jurisdiction.toUpperCase()}-`)) {
			problems.push(`source ${named} has region ${stringifyJSON(source.region)} outside its jurisdiction`)
		}

		if (!licenseIDs.has(source.license)) {
			problems.push(`source ${named} points at license ${stringifyJSON(source.license)}, which is not declared`)
		}
	}

	const seenLicenses = new Set<string>()

	for (const decision of register.licenses) {
		const named = stringifyJSON(decision.licenseID)

		if (seenLicenses.has(decision.licenseID)) {
			problems.push(`license ${named} is declared twice`)
		}

		seenLicenses.add(decision.licenseID)

		if (!referenced.has(decision.licenseID)) {
			problems.push(`license ${named} is declared and no source points at it`)
		}

		problems.push(...auditLicenseDecision(decision, Object.values(StructureOperation)))
	}

	return problems
}
