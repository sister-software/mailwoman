// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Where the undersea layer database and the downloaded gazetteer live under the data root.
 */

import { databaseRootPath, dataRootPath, snapshotSourceDirectory } from "@mailwoman/core/data-root"
import type { PathBuilder, PathBuilderLike } from "path-ts"

/**
 * `<dataRoot>/db/undersea`.
 */
export function underseaDatabaseRoot(dataRoot: PathBuilderLike): PathBuilder {
	return databaseRootPath(dataRoot)("undersea")
}

/**
 * `$MAILWOMAN_DATA_ROOT/db/undersea`, read when a path is requested.
 *
 * @see {@link underseaDatabaseRoot} for another data root.
 */
export const underseaDatabasePath: PathBuilder = underseaDatabaseRoot(dataRootPath())

/**
 * `$MAILWOMAN_DATA_ROOT/snapshots/undersea`, where each download is kept as a snapshot
 * vintage such as `2026-11-02/`, one per download date.
 */
export const underseaSourcePath: PathBuilder = snapshotSourceDirectory("undersea")

/**
 * `$MAILWOMAN_DATA_ROOT/snapshots/etopo-2022-15s`, where the 288 NOAA ETOPO 2022
 * 15-arc-second GeoTIFF tiles and their download receipt are kept.
 */
export const bathymetrySourcePath: PathBuilder = snapshotSourceDirectory("etopo-2022-15s")

/**
 * `$MAILWOMAN_DATA_ROOT/tiles/bathymetry`, where built bathymetry PMTiles archives live.
 */
export const bathymetryBuildPath: PathBuilder = dataRootPath()("tiles")("bathymetry")
