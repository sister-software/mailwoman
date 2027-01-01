// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CompositeEngine, type Engine, TemplateContent } from "@aws/cloudformation-validate"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { relative } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"
import { trackedSourcePaths } from "#repo-health/tracked-sources"

/**
 * Validates one CloudFormation YAML or JSON template string with the offline WASM engine.
 */
export function validateCloudFormationSource(source: string, file: string, sharedEngine?: Engine): Diagnostic[] {
	const engine = sharedEngine ?? new CompositeEngine()

	try {
		const report = engine.validateTemplate(new TemplateContent(source, file), {
			detailLevel: "DETAILED",
			severityLevel: "WARN",
		})

		return report.diagnostics.map((finding) => {
			const severity =
				finding.severity === "FATAL" || finding.severity === "ERROR"
					? DiagnosticSeverity.Error
					: DiagnosticSeverity.Warning

			const location = finding.propertyPath ? ` (${finding.propertyPath})` : ""

			return {
				severity,
				file,
				line: finding.startLine ?? null,
				message: `[${finding.ruleId}]${location} ${finding.message}`,
				details: finding.suggestedFix ? [finding.suggestedFix] : null,
			}
		})
	} finally {
		if (!sharedEngine) {
			engine.free()
		}
	}
}

/**
 * Validates tracked AWS CloudFormation templates under `deploy/aws/` with the offline WASM engine.
 */
export const cloudformationTemplatesCheck: RepoCheck = {
	id: "cloudformation-templates",
	description:
		"Every tracked CloudFormation template under deploy/aws/ passes @aws/cloudformation-validate with zero errors or warnings.",
	async run(context) {
		const templates = await trackedSourcePaths(context, {
			globs: ["deploy/aws/*.yaml", "deploy/aws/*.yml"],
			existingOnly: true,
		})

		if (!templates.length) return []

		const diagnostics: Diagnostic[] = []
		const engine = new CompositeEngine()

		try {
			for (const filePath of templates) {
				const file = relative(context.repoRoot, filePath)
				const source = await readLocalTextFile(filePath)

				diagnostics.push(...validateCloudFormationSource(source, file, engine))
			}
		} finally {
			engine.free()
		}

		return diagnostics
	},
}
