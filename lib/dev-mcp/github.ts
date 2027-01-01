// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   GitHub CLI runner shared by check-kit utilities.
 */

import { runFile } from "@mailwoman/platform-node/scripting/process"

/**
 * Runs one GitHub CLI operation.
 */
export type RunGitHub = (args: string[], options?: { cwd?: string }) => Promise<string>

export const runGitHub: RunGitHub = async (args, options = {}) =>
	(
		await runFile("gh", args, {
			cwd: options.cwd,
			timeout: 30_000,
			maxBuffer: 16 * 1024 * 1024,
		})
	).stdout
