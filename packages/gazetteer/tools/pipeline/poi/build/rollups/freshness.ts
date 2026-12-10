// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Freshness verification and default path helpers for `poi-rollups.db`.
 */

import { md5File } from "@mailwoman/core/crypto/hash"
import { sortedGlob } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { poiRollupsDatabasePath } from "@mailwoman/resolver-wof-sqlite/poi"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { PathBuilder, type PathBuilderLike } from "path-ts"

/**
 * Character prefix shown in staleness diagnostics when comparing input md5 digests.
 */
const MD5_PREVIEW_LENGTH = 12

/**
 * Freshness verdict returned by {@link checkPOIRollupsFreshness}.
 */
export interface POIRollupsFreshness {
	artifact: string
	present: boolean
	manifestPresent: boolean
	builtAt: string | null
	staleReason: string | null
	rebuildCommand: string
}

/**
 * Default output location for `poi-rollups.db`.
 */
export function defaultPOIRollupsOutPath(): PathBuilder {
	return poiRollupsDatabasePath()
}

/**
 * Resolves the default polygon sidecar path under `$MAILWOMAN_DATA_ROOT/db/wof/`.
 */
export async function resolveDefaultPolygonsDBPath(): Promise<PathBuilder | null> {
	const canonical = wofDatabasePath("wof-polygons.db")

	if (await pathExists(canonical)) return canonical

	if (!(await pathExists(wofDatabasePath))) return null

	const matches = await sortedGlob(wofDatabasePath, "wof-polygons-*.db")
	const latest = matches.at(-1)

	return latest ? PathBuilder.from(latest) : null
}

function findStampedDigest(transformations: readonly string[] | null | undefined, prefix: string): string | null {
	const entry = transformations?.find((item) => item.startsWith(prefix)) ?? null

	return entry ? entry.slice(prefix.length) : null
}

/**
 * Checks whether `poi-rollups.db` matches the live `poi.db`, `admin-global-priority.db`,
 * and optional polygon sidecar by comparing its `layer_manifest` md5 stamps.
 *
 * @public
 */
export async function checkPOIRollupsFreshness(
	poiDBPath: PathBuilderLike,
	adminDBPath: PathBuilderLike,
	rollupsDBPath: PathBuilderLike = defaultPOIRollupsOutPath(),
	polygonsDBPath?: PathBuilderLike | null
): Promise<POIRollupsFreshness> {
	const artifact = String(PathBuilder.from(rollupsDBPath))
	const rebuildCommand = "mailwoman gazetteer build poi rollups"

	if (!(await pathExists(rollupsDBPath))) {
		return {
			artifact,
			present: false,
			manifestPresent: false,
			builtAt: null,
			staleReason: null,
			rebuildCommand,
		}
	}

	using db = new DatabaseClient<layerschemadatabase>(rollupsDBPath, { readOnly: true })

	if (!tableExists(db, "layer_manifest")) {
		return {
			artifact,
			present: true,
			manifestPresent: false,
			builtAt: null,
			staleReason: "missing layer_manifest in poi-rollups.db",
			rebuildCommand,
		}
	}

	const manifest = await readLayerManifest(db)

	if (!manifest) {
		return {
			artifact,
			present: true,
			manifestPresent: false,
			builtAt: null,
			staleReason: "empty layer_manifest in poi-rollups.db",
			rebuildCommand,
		}
	}

	const stampedPOIMD5 = findStampedDigest(manifest.transformations, "poi_md5:")
	const stampedAdminMD5 = findStampedDigest(manifest.transformations, "admin_md5:")
	const stampedPolygonsMD5 = findStampedDigest(manifest.transformations, "polygons_md5:")

	const hasPolygonsDB = polygonsDBPath != null && (await pathExists(polygonsDBPath))

	const [livePOIMD5, liveAdminMD5, livePolygonsMD5] = await Promise.all([
		md5File(poiDBPath),
		md5File(adminDBPath),
		hasPolygonsDB ? md5File(polygonsDBPath) : Promise.resolve(null),
	])

	const mismatches: string[] = []

	if (!stampedPOIMD5 || stampedPOIMD5 !== livePOIMD5) {
		mismatches.push(
			`poi_md5 ${(stampedPOIMD5 ?? "missing").slice(0, MD5_PREVIEW_LENGTH)} differs from live ${livePOIMD5.slice(0, MD5_PREVIEW_LENGTH)}`
		)
	}

	if (!stampedAdminMD5 || stampedAdminMD5 !== liveAdminMD5) {
		mismatches.push(
			`admin_md5 ${(stampedAdminMD5 ?? "missing").slice(0, MD5_PREVIEW_LENGTH)} differs from live ${liveAdminMD5.slice(0, MD5_PREVIEW_LENGTH)}`
		)
	}

	if (livePolygonsMD5 && stampedPolygonsMD5 !== livePolygonsMD5) {
		mismatches.push(
			`polygons_md5 ${(stampedPolygonsMD5 ?? "missing").slice(0, MD5_PREVIEW_LENGTH)} differs from live ${livePolygonsMD5.slice(0, MD5_PREVIEW_LENGTH)}`
		)
	}

	return {
		artifact,
		present: true,
		manifestPresent: true,
		builtAt: manifest.createdAt,
		staleReason: mismatches.length ? mismatches.join("; ") : null,
		rebuildCommand,
	}
}
