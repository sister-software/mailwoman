// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Automated Collective Database guard over shipped correction, brand, and alias artifacts.
 *
 *   Verifies that shipped correction/alias data tables committed in the repository
 *   declare zero `share_alike` obligations (such as `ODbL-1.0` or `CC-BY-SA`) and reference
 *   zero OpenStreetMap inputs, keeping shipped correction artifacts isolated from build-local
 *   OpenStreetMap Collective Database layers.
 */

import { LicenseObligation } from "@mailwoman/license/obligations"
import { obligationFindings, ObligationRefusal } from "@mailwoman/license/refusals"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"

/**
 * Committed shipped correction, brand, and alias JSON artifacts audited for zero share-alike obligations.
 */
const SHIPPED_CORRECTION_ARTIFACTS: ReadonlyArray<{
	path: string
	requireExplicitSourceLicense: boolean
}> = [
	{ path: "packages/poi-taxonomy/data/brands.json", requireExplicitSourceLicense: true },
	{ path: "packages/poi-taxonomy/data/taxonomy.json", requireExplicitSourceLicense: false },
	{ path: "packages/poi-taxonomy/data/venue-heads.json", requireExplicitSourceLicense: false },
	{ path: "packages/variant-aliases/data/aliases.json", requireExplicitSourceLicense: false },
]

const OSM_SOURCE_PATTERN = /(?:^|[^a-z])(openstreetmap|poi-osm|places-osm|osm-planet)(?:[^a-z]|$)/iu

function errorDiagnostic(file: string, message: string): Diagnostic {
	return {
		severity: DiagnosticSeverity.Error,
		message,
		file,
		line: null,
		details: null,
	}
}

function inspectLicenseExpression(
	file: string,
	fieldPath: string,
	expression: string,
	diagnostics: Diagnostic[]
): void {
	const findings = obligationFindings(expression, [ObligationRefusal.ShareAlike])

	for (const finding of findings) {
		diagnostics.push(
			errorDiagnostic(
				file,
				`\`${file}\` records share-alike license \`${finding.identifier}\` at \`${fieldPath}\` (${finding.reason}). Shipped correction and alias artifacts must carry zero \`share_alike\` obligations.`
			)
		)
	}
}

function inspectProvenanceRecord(file: string, parsed: unknown, requireExplicitSourceLicense: boolean): Diagnostic[] {
	const diagnostics: Diagnostic[] = []

	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		diagnostics.push(errorDiagnostic(file, `\`${file}\` is not a JSON object.`))

		return diagnostics
	}

	const record = parsed as Record<string, unknown>
	const sourceLayer = record["sourceLayer"]

	if (requireExplicitSourceLicense) {
		if (!sourceLayer || typeof sourceLayer !== "object" || Array.isArray(sourceLayer)) {
			diagnostics.push(
				errorDiagnostic(
					file,
					`\`${file}\` is missing \`sourceLayer\`. Shipped brand/alias artifacts must record source provenance and a permissive license.`
				)
			)
		} else {
			const layer = sourceLayer as Record<string, unknown>

			if (typeof layer["license"] !== "string" || !layer["license"].trim()) {
				diagnostics.push(
					errorDiagnostic(
						file,
						`\`${file}\` is missing \`sourceLayer.license\`. Rebuild from a permissive layer (for example \`CDLA-Permissive-2.0\`) so Collective Database provenance is checkable.`
					)
				)
			} else {
				inspectLicenseExpression(file, "sourceLayer.license", layer["license"], diagnostics)
			}

			if (typeof layer["name"] === "string" && OSM_SOURCE_PATTERN.test(layer["name"])) {
				diagnostics.push(
					errorDiagnostic(
						file,
						`\`${file}\` names OpenStreetMap source \`${layer["name"]}\` in \`sourceLayer.name\`. Shipped correction and alias artifacts must not derive from OSM inputs.`
					)
				)
			}
		}
	}

	if (typeof record["license"] === "string" && record["license"].trim()) {
		inspectLicenseExpression(file, "license", record["license"], diagnostics)
	}

	if (Array.isArray(record["obligations"]) && record["obligations"].includes(LicenseObligation.ShareAlike)) {
		diagnostics.push(
			errorDiagnostic(
				file,
				`\`${file}\` declares \`share_alike\` in \`obligations\`. Shipped correction and alias artifacts must carry zero \`share_alike\` obligations.`
			)
		)
	}

	const provenance = record["provenance"]

	if (provenance && typeof provenance === "object" && !Array.isArray(provenance)) {
		for (const [key, value] of Object.entries(provenance as Record<string, unknown>)) {
			if (key === "license" && typeof value === "string" && value.trim()) {
				inspectLicenseExpression(file, "provenance.license", value, diagnostics)
			}

			if (typeof value === "string" && OSM_SOURCE_PATTERN.test(value)) {
				diagnostics.push(
					errorDiagnostic(
						file,
						`\`${file}\` references an OpenStreetMap source in \`provenance.${key}\` (\`${value}\`). Shipped correction and alias artifacts must not ingest OSM layers.`
					)
				)
			}
		}
	}

	return diagnostics
}

/**
 * Verifies that every committed shipped correction, brand, and alias artifact declares
 * zero `share_alike` obligations and contains no OpenStreetMap inputs.
 */
export const collectiveDatabaseArtifactsCheck: RepoCheck = {
	id: "collective-database-artifacts",
	description: "Shipped correction and alias artifacts declare zero share_alike obligations and zero OSM inputs",

	async run({ repoRoot, trackedFiles }): Promise<Diagnostic[]> {
		const diagnostics: Diagnostic[] = []
		const tracked = new Set(trackedFiles)

		for (const target of SHIPPED_CORRECTION_ARTIFACTS) {
			if (!tracked.has(target.path)) continue

			const raw = await readLocalTextFile(resolvePath(repoRoot, target.path))
			let parsed: unknown

			try {
				parsed = parseJSONStrict<unknown>(raw)
			} catch (error) {
				diagnostics.push(
					errorDiagnostic(
						target.path,
						`\`${target.path}\` failed JSON parsing: ${error instanceof Error ? error.message : String(error)}`
					)
				)

				continue
			}

			diagnostics.push(...inspectProvenanceRecord(target.path, parsed, target.requireExplicitSourceLicense))
		}

		// Also inspect any additional shipped alias or correction JSON tables under `packages/*/data/`.
		const extraAliasTables = trackedFiles.filter(
			(file) =>
				/^packages\/[^/]+\/data\/.*(?:alias|brand|correction).*\.json$/u.test(file) &&
				!SHIPPED_CORRECTION_ARTIFACTS.some((target) => target.path === file)
		)

		for (const file of extraAliasTables) {
			const raw = await readLocalTextFile(resolvePath(repoRoot, file))
			let parsed: unknown

			try {
				parsed = parseJSONStrict<unknown>(raw)
			} catch {
				continue
			}

			diagnostics.push(...inspectProvenanceRecord(file, parsed, false))
		}

		return diagnostics
	},
}
