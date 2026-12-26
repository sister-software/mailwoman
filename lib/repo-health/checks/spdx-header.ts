// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Checks that every tracked first-party source file starts with its workspace's SPDX header.
 *
 * Oxlint's `sister-software/spdx-header` rule covers JavaScript and TypeScript, using the parser's comment ranges.
 * This check covers the tracked files oxlint never reads: Rust, Java, C++, CSS and shell.
 * Both resolve per-workspace license expressions from `@mailwoman/core/repo/workspace-license-policy`.
 */

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { SPDX_HEADER_EXEMPT_PATHS, spdxHeaderOptionsForPath } from "@mailwoman/core/repo/spdx-header"
import {
	type PermissiveLicenseExpression,
	WORKSPACE_LICENSE_OVERRIDES,
} from "@mailwoman/core/repo/workspace-license-policy"
import { isScriptSourcePath, sourceHeaderProblem, sourceHeaderSyntax } from "@sister.software/oxlint-config"
import { resolvePath } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck, type RepoContext } from "#repo-health/check"

/**
 * The command that rewrites every failing file.
 */
const FIX_COMMAND = "node packages/mailwoman/tools/dev-tools/repository/spdx-header.run.ts"

/**
 * Runs the non-script SPDX header check against an explicit workspace license override map.
 *
 * @public
 */
export async function checkSPDXHeaders(
	context: RepoContext,
	overrides: Readonly<Record<string, PermissiveLicenseExpression>> = WORKSPACE_LICENSE_OVERRIDES
): Promise<Diagnostic[]> {
	const diagnostics: Diagnostic[] = []

	for (const path of context.trackedFiles) {
		const syntax = sourceHeaderSyntax(path, SPDX_HEADER_EXEMPT_PATHS)

		// Oxlint's rule reads these with the parser's comment ranges.
		// This check has no parser.
		if (syntax == null || isScriptSourcePath(path)) continue

		const text = await readLocalTextFile(resolvePath(context.repoRoot, path))
		const options = spdxHeaderOptionsForPath(path, overrides)
		const problem = sourceHeaderProblem(text, options, undefined, syntax)

		if (problem == null) continue

		diagnostics.push({
			severity: DiagnosticSeverity.Error,
			message: `${problem} Run \`${FIX_COMMAND}\` to rewrite every failing file.`,
			file: path,
			line: 1,
			details: null,
		})
	}

	return diagnostics
}

/**
 * Reports tracked non-script files missing their workspace SPDX header and blank line.
 */
export const spdxHeaderCheck: RepoCheck = {
	id: "spdx-header",
	description: "Every first-party source file starts with its workspace's SPDX header.",
	async run(context) {
		return checkSPDXHeaders(context, WORKSPACE_LICENSE_OVERRIDES)
	},
}
