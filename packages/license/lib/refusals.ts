// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A customer's refusal of an obligation class, decided against a recorded license expression.
 *
 *   `mailwoman data pull --refuse share-alike` and the `MAILWOMAN_REFUSE_OBLIGATIONS` variable name the
 *   classes of obligation an installation declines to take on. The decision reads a bundle's recorded
 *   expression, or an artifact's manifest once the artifact is on disk, through `summarizeLicense`.
 *   It reports the identifier with the refused class so a reader can look it up.
 */

import { LicenseObligation, licenseIdentifiers, summarizeLicense } from "#obligations"

/**
 * The classes of obligation a customer can refuse.
 */
export const ObligationRefusal = {
	/**
	 * A grant requiring a derived database to use the same terms, as ODbL and CC-BY-SA do.
	 */
	ShareAlike: "share-alike",
	/**
	 * A territorial or export restriction requiring data to remain within a jurisdiction,
	 * such as South Korea's Road Name Address Act (`도로명주소법 제25조 제10항`).
	 */
	DataResidency: "data-residency",
	/**
	 * A confidentiality obligation barring disclosure in public or shipped artifacts.
	 */
	Confidentiality: "confidentiality",
	/**
	 * A deletion-on-termination obligation requiring removal upon expiry or termination.
	 *
	 * It bars irreversible neural training and distributed static binaries.
	 */
	DeletionOnTermination: "deletion-on-termination",
	/**
	 * A prohibition against processing the dataset in third-party software without written consent.
	 */
	ThirdPartySoftwareRestriction: "third-party-software-restriction",
	/**
	 * An identifier whose obligations this repository hasn't recorded.
	 *
	 * The repository hasn't recorded the identifier's obligations.
	 */
	Unresolved: "unresolved",
} as const

export type ObligationRefusal = (typeof ObligationRefusal)[keyof typeof ObligationRefusal]

/**
 * Every refusal class, in the order help text lists them.
 */
export const OBLIGATION_REFUSALS: readonly ObligationRefusal[] = Object.values(ObligationRefusal)

function isObligationRefusal(value: string): value is ObligationRefusal {
	return (OBLIGATION_REFUSALS as readonly string[]).includes(value)
}

/**
 * Parse refusal classes from repeated flags or a comma-separated variable, refusing an unknown class.
 *
 * @throws When a value identifies no known class.
 */
export function parseObligationRefusals(values: readonly string[]): ObligationRefusal[] {
	const parsed: ObligationRefusal[] = []

	for (const value of values) {
		for (const part of value.split(",")) {
			const trimmed = part.trim()

			if (!trimmed) continue

			if (!isObligationRefusal(trimmed)) {
				throw new Error(
					`unknown obligation class ${JSON.stringify(trimmed)}; the classes are ${OBLIGATION_REFUSALS.join(", ")}`
				)
			}

			if (!parsed.includes(trimmed)) {
				parsed.push(trimmed)
			}
		}
	}

	return parsed
}

/**
 * One identifier in an expression with a refused class.
 */
export interface ObligationFinding {
	refusal: ObligationRefusal
	identifier: string
	reason: string
}

/**
 * Every identifier in `expression` with one of the refused classes.
 *
 * An empty list means no identifier has a refused class.
 * It doesn't mean the expression was verified against the upstream terms.
 */
export function obligationFindings(expression: string, refuse: readonly ObligationRefusal[]): ObligationFinding[] {
	const findings: ObligationFinding[] = []

	for (const identifier of licenseIdentifiers(expression)) {
		const summary = summarizeLicense(identifier)

		if (refuse.includes(ObligationRefusal.ShareAlike) && summary.obligations.includes(LicenseObligation.ShareAlike)) {
			findings.push({
				refusal: ObligationRefusal.ShareAlike,
				identifier,
				reason: `${identifier} carries share-alike`,
			})
		}

		if (
			refuse.includes(ObligationRefusal.DataResidency) &&
			summary.obligations.includes(LicenseObligation.DataResidency)
		) {
			findings.push({
				refusal: ObligationRefusal.DataResidency,
				identifier,
				reason: `${identifier} carries data-residency`,
			})
		}

		if (
			refuse.includes(ObligationRefusal.Confidentiality) &&
			summary.obligations.includes(LicenseObligation.Confidentiality)
		) {
			findings.push({
				refusal: ObligationRefusal.Confidentiality,
				identifier,
				reason: `${identifier} carries confidentiality`,
			})
		}

		if (
			refuse.includes(ObligationRefusal.DeletionOnTermination) &&
			summary.obligations.includes(LicenseObligation.DeletionOnTermination)
		) {
			findings.push({
				refusal: ObligationRefusal.DeletionOnTermination,
				identifier,
				reason: `${identifier} carries deletion-on-termination`,
			})
		}

		if (
			refuse.includes(ObligationRefusal.ThirdPartySoftwareRestriction) &&
			summary.obligations.includes(LicenseObligation.ThirdPartySoftwareRestriction)
		) {
			findings.push({
				refusal: ObligationRefusal.ThirdPartySoftwareRestriction,
				identifier,
				reason: `${identifier} carries third-party-software-restriction`,
			})
		}

		if (refuse.includes(ObligationRefusal.Unresolved) && !summary.recognized) {
			findings.push({
				refusal: ObligationRefusal.Unresolved,
				identifier,
				reason: `${identifier} resolves to no recorded obligations`,
			})
		}
	}

	return findings
}
