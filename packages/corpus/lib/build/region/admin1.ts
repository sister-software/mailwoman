// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readUnquotedTSV } from "@mailwoman/platform-node/fs/delimited"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import type { PathBuilder } from "path-ts"

/**
 * Loads GeoNames first-level region names keyed by `<CC>.<admin1>`.
 *
 * Returns an empty map when `admin1CodesASCII.txt` is absent.
 */
export async function loadAdmin1(dir: PathBuilder): Promise<Map<string, string>> {
	const map = new Map<string, string>()
	const fp = dir("admin1CodesASCII.txt")

	if (!(await pathExists(fp))) return map

	for await (const cols of readUnquotedTSV(fp)) {
		if (cols[0] && cols[1]) {
			map.set(cols[0], cols[1])
		}
	}

	return map
}
