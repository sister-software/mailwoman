// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Freshness verification and default output path helpers for `poi-rollups.db`.
 */

import { manifestTransformationValue, readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { md5File } from "@mailwoman/platform-node/crypto/hash"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { poiRollupsDatabasePath } from "@mailwoman/resolver-wof-sqlite/poi"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { PathBuilder, type PathBuilderLike } from "path-ts"

/**
 * Character prefix shown in staleness diagnostics when comparing input md5 digests.
 */
const MD5_PREVIEW_LENGTH = 12

/**
 * Freshness verdict returned by {@link inspectPOIRollupsFreshness}.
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
 * Checks whether `poi-rollups.db` matches the live `poi.db`, `admin-global-priority.db`,
 * and optional polygon sidecar by comparing its `layer_manifest` md5 stamps.
 *
 * @public
 */
export async function inspectPOIRollupsFreshness(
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

	const stampedPOIMD5 = manifestTransformationValue(manifest.transformations, "poi_md5:")
	const stampedAdminMD5 = manifestTransformationValue(manifest.transformations, "admin_md5:")
	const stampedPolygonsMD5 = manifestTransformationValue(manifest.transformations, "polygons_md5:")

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
