// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { resolvePath } from "path-ts"

import { $public } from "#env"

/**
 * --tiles flag → $MAILWOMAN_TILES → dataRootPath("tiles", "planet.pmtiles") if it exists → null (degrade).
 *
 * Flag and environment values pass through verbatim.
 * An `https://` archive URL is as valid as a path.
 * `TileSource.open` reads either form.
 *
 * Only the data-root fallback is existence-probed.
 * A URL is never probed here.
 */
export async function resolveTilesPath(flagValue?: string): Promise<string | null> {
	if (flagValue) return flagValue

	if ($public.MAILWOMAN_TILES) return $public.MAILWOMAN_TILES

	const fallback = dataRootPath("tiles", "planet.pmtiles")

	return (await pathExists(fallback)) ? resolvePath(fallback) : null
}
