// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reads the package's shipped `data/` tables.
 *
 *   This module runs only in Node.
 *   The browser-safe `./table` entry takes its table from the caller instead.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { resolvePackagedDataPath } from "@mailwoman/platform-node/module/packaged-data"

const moduleDir = import.meta.dirname

/**
 * Reads and parses one of the package's shipped `data/` tables.
 */
export async function readPackagedTable<T>(filename: string): Promise<T> {
	const path = await resolvePackagedDataPath(moduleDir, filename)

	// A corrupt shipped table means a broken build, so the parse error propagates with its offset.
	return readLocalJSONFile<T>(path)
}
