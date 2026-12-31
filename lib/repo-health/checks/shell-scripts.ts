// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"

const SHELL_SCRIPT_EXTENSION = /\.(?:sh|bash|zsh)$/iu

/**
 * Checks that no tracked shell script (`*.sh`, `*.bash`, `*.zsh`) exists in the repository.
 *
 * Build, maintenance, and cloud orchestration scripts belong in typed TypeScript
 * (`*.run.ts` with `parseArguments` and `@mailwoman/core`) or Rust (`hrt`).
 * That keeps them under linting, type checking, unit tests, and repository-health checks.
 */
export const noShellScriptsCheck: RepoCheck = {
	id: "no-shell-scripts",
	description: "No tracked .sh, .bash, or .zsh shell script lives in the repository.",
	async run(context) {
		const diagnostics: Diagnostic[] = []

		for (const tracked of context.trackedFiles) {
			if (!SHELL_SCRIPT_EXTENSION.test(tracked)) continue

			diagnostics.push({
				severity: DiagnosticSeverity.Error,
				file: tracked,
				line: null,
				message:
					"Tracked shell scripts are forbidden. Move this script into a typed TypeScript `*.run.ts` tool or a Rust command.",
				details: null,
			})
		}

		return diagnostics
	},
}
