// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A customer's data policy, decided against a recorded license expression.
 *
 *   `MAILWOMAN_DATA_POLICY` and `--policy` name presets (`standard`, `strict`) or
 *   comma-separated exclusion rules (`no-share-alike`, `no-data-residency`, and so on).
 *   The decision reads a bundle's recorded expression, or an artifact's manifest once
 *   the artifact is on disk, through `summarizeLicense`.
 *   It reports the identifier with the refused class so a reader can look it up.
 */

import { LicenseObligation, licenseIdentifiers, summarizeLicense } from "#obligations"

/**
 * The classes of obligation a data policy can refuse.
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
 * Every refusal class, in canonical order.
 */
export const OBLIGATION_REFUSALS: readonly ObligationRefusal[] = Object.values(ObligationRefusal)

/**
 * Formats one refusal class as its `MAILWOMAN_DATA_POLICY` rule token (for example `no-share-alike`).
 */
export function dataPolicyRuleOf(refusal: ObligationRefusal): string {
	return `no-${refusal}`
}

/**
 * Every composable `no-*` rule accepted by `MAILWOMAN_DATA_POLICY` and `--policy`, in help order.
 */
export const DATA_POLICY_RULES: readonly string[] = OBLIGATION_REFUSALS.map(dataPolicyRuleOf)

const RULE_TO_REFUSAL: ReadonlyMap<string, ObligationRefusal> = new Map(
	OBLIGATION_REFUSALS.map((refusal) => [dataPolicyRuleOf(refusal), refusal])
)

/**
 * Parses `MAILWOMAN_DATA_POLICY` or repeated `--policy` flags into the refused obligation classes.
 *
 * Accepts `standard`, `strict`, or comma-separated `no-*` rules such as `no-share-alike,no-data-residency`.
 *
 * @throws When a token matches neither a preset nor a known `no-*` rule.
 */
export function parseDataPolicy(values: string | readonly string[] | null | undefined): ObligationRefusal[] {
	if (values == null) return []

	const rawList = typeof values === "string" ? [values] : values
	const parsed: ObligationRefusal[] = []

	const add = (refusal: ObligationRefusal) => {
		if (!parsed.includes(refusal)) {
			parsed.push(refusal)
		}
	}

	for (const value of rawList) {
		for (const part of value.split(",")) {
			const trimmed = part.trim()

			if (!trimmed || trimmed === "standard") continue

			if (trimmed === "strict") {
				for (const refusal of OBLIGATION_REFUSALS) {
					add(refusal)
				}

				continue
			}

			const refusal = RULE_TO_REFUSAL.get(trimmed)

			if (!refusal) {
				throw new Error(
					`unknown data policy ${JSON.stringify(trimmed)}; use standard, strict, or comma-separated rules (${DATA_POLICY_RULES.join(", ")})`
				)
			}

			add(refusal)
		}
	}

	return parsed
}

/**
 * Whether `refuse` declines licenses carrying share-alike obligations (such as `ODbL-1.0`).
 *
 * @public
 */
export function refusesShareAlike(refuse: readonly ObligationRefusal[]): boolean {
	return refuse.includes(ObligationRefusal.ShareAlike)
}

/**
 * Thrown when a caller enables OpenStreetMap-assisted field standardization while
 * `MAILWOMAN_DATA_POLICY` refuses share-alike obligations (`no-share-alike` or `strict`).
 *
 * @public
 */
export class OSMStandardizationRefusedError extends Error {
	constructor(
		message = "MAILWOMAN_DATA_POLICY refuses share-alike (ODbL-1.0), which conflicts with allowOSMStandardization: true. Keep allowOSMStandardization false or update MAILWOMAN_DATA_POLICY."
	) {
		super(message)
		this.name = "OSMStandardizationRefusedError"
	}
}

/**
 * Throws {@link OSMStandardizationRefusedError} when `allowOSMStandardization` is true
 * and `policyRaw` declines share-alike obligations (`no-share-alike` or `strict`).
 *
 * @public
 */
export function assertOSMStandardizationAccepted(
	allowOSMStandardization: boolean,
	policyRaw?: string | readonly string[] | null
): void {
	if (!allowOSMStandardization) return

	if (refusesShareAlike(parseDataPolicy(policyRaw))) {
		throw new OSMStandardizationRefusedError()
	}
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
