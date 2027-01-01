// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Prints the resolved Mailwoman data root directory followed by a single newline.
 */

import { dataRootPath } from "@mailwoman/platform-node/data-root"

import type { CommandSpec } from "#cli-kit"

/**
 * The command specification for `mailwoman data path`.
 */
export const spec = {
	name: "path",
	description: "Print the resolved Mailwoman data root directory",
} as const satisfies CommandSpec

/**
 * Writes the resolved data root directory followed by a single newline without Ink chrome.
 */
export async function run(_args: readonly string[]): Promise<number> {
	process.stdout.write(`${dataRootPath().toString()}\n`)

	return 0
}
