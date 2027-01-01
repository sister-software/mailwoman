// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Validates CycloneDX 1.6 VEX documents tracked under `docker/vex/*.vex.json`.
 *
 * Enforces explicit human review metadata (`mailwoman:reviewer`, `mailwoman:reviewed-at`,
 * `mailwoman:reassess-on`) and rejects incomplete `not_affected` justifications.
 */

import { readLocalJSONFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import type { PathBuilderLike } from "path-ts"

const VALID_STATES = new Set([
	"resolved",
	"resolved_with_pedigree",
	"exploitable",
	"in_triage",
	"false_positive",
	"not_affected",
])

const VALID_JUSTIFICATIONS = new Set([
	"code_not_present",
	"code_not_reachable",
	"requires_configuration",
	"requires_dependency",
	"requires_environment",
	"protected_by_compiler",
	"protected_at_runtime",
	"protected_at_perimeter",
	"protected_by_mitigating_control",
])

const REQUIRED_PROPERTIES = ["mailwoman:reviewer", "mailwoman:reviewed-at", "mailwoman:reassess-on"] as const

/**
 * Minimum length of a CycloneDX `analysis.detail` note to prevent one-word placeholders.
 */
const MIN_TRIAGE_DETAIL_LENGTH = 16

interface VEXProperty {
	name?: unknown
	value?: unknown
}

interface VEXVulnerability {
	id?: unknown
	analysis?: {
		state?: unknown
		justification?: unknown
		detail?: unknown
	}
	affects?: unknown
	properties?: unknown
}

interface CycloneDXVEXDocument {
	bomFormat?: unknown
	specVersion?: unknown
	metadata?: {
		component?: {
			purl?: unknown
		}
	}
	vulnerabilities?: unknown
}

/**
 * Validates one parsed CycloneDX VEX document and returns its error messages (empty when valid).
 */
function validateVEXDocument(doc: unknown, label: string): string[] {
	const errors: string[] = []

	if (doc == null || typeof doc !== "object") {
		return [`${label}: document must be a JSON object`]
	}

	const vex = doc as CycloneDXVEXDocument

	if (vex.bomFormat !== "CycloneDX") {
		errors.push(`${label}: bomFormat must be "CycloneDX"`)
	}

	if (typeof vex.specVersion !== "string" || !/^1\.[4-9]$/.test(vex.specVersion)) {
		errors.push(`${label}: specVersion must be CycloneDX 1.4 or newer`)
	}

	if (typeof vex.metadata?.component?.purl !== "string" || vex.metadata.component.purl.trim() === "") {
		errors.push(`${label}: metadata.component.purl is required`)
	}

	if (!Array.isArray(vex.vulnerabilities)) {
		errors.push(`${label}: vulnerabilities must be an array`)

		return errors
	}

	for (const [index, rawEntry] of vex.vulnerabilities.entries()) {
		const prefix = `${label}#vulnerabilities[${index}]`

		if (rawEntry == null || typeof rawEntry !== "object") {
			errors.push(`${prefix}: entry must be an object`)

			continue
		}

		const entry = rawEntry as VEXVulnerability

		if (
			typeof entry.id !== "string" ||
			!/^(?:CVE-\d{4}-\d{4,}|GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})$/i.test(entry.id)
		) {
			errors.push(`${prefix}: id must be a CVE or GHSA identifier`)
		}

		const state = entry.analysis?.state

		if (typeof state !== "string" || !VALID_STATES.has(state)) {
			errors.push(`${prefix}: analysis.state must be a valid CycloneDX VEX state`)
		}

		if (state === "not_affected") {
			const justification = entry.analysis?.justification

			if (typeof justification !== "string" || !VALID_JUSTIFICATIONS.has(justification)) {
				errors.push(`${prefix}: analysis.justification is required and must be valid when state is "not_affected"`)
			}
		}

		if (typeof entry.analysis?.detail !== "string" || entry.analysis.detail.trim().length < MIN_TRIAGE_DETAIL_LENGTH) {
			errors.push(`${prefix}: analysis.detail must state concrete triage evidence`)
		}

		if (!Array.isArray(entry.affects) || !entry.affects.length) {
			errors.push(`${prefix}: affects must name at least one component reference`)
		}

		const props = Array.isArray(entry.properties) ? (entry.properties as VEXProperty[]) : []
		const propMap = new Map<string, string>()

		for (const prop of props) {
			if (typeof prop?.name === "string" && typeof prop?.value === "string" && prop.value.trim() !== "") {
				propMap.set(prop.name, prop.value.trim())
			}
		}

		for (const required of REQUIRED_PROPERTIES) {
			if (!propMap.has(required)) {
				errors.push(`${prefix}: missing required property "${required}"`)
			}
		}
	}

	return errors
}

/**
 * Validates every `*.vex.json` file inside `vexDir` and returns the validated filenames.
 *
 * @throws When any VEX file fails schema or review-metadata validation.
 */
export async function validateTrackedVEXDirectory(vexDir: PathBuilderLike): Promise<string[]> {
	const files = await sortedGlob(vexDir, "*.vex.json")
	const failures: string[] = []

	for (const file of files) {
		const doc = await readLocalJSONFile<unknown>(file)
		failures.push(...validateVEXDocument(doc, file))
	}

	if (failures.length) {
		throw new Error(`CycloneDX VEX validation failed:\n${failures.join("\n")}`)
	}

	return files
}
