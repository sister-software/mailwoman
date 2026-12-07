// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Fetches Meta/WRI 1 m Canopy Height and ESA WorldCover 10 m COGs via HTTP Range requests
 * and runs `hrt` to build a standalone `nature.pmtiles` archive.
 */

import { makeDirectories } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { runProcess } from "@mailwoman/core/scripting/process"
import type { BBox2DLiteral } from "@mailwoman/spatial/bbox"
import { fetchCOGWindowToGeoTIFF } from "@mailwoman/spatial/geotiff"
import { lonLatToQuadkey } from "@mailwoman/spatial/projection/web-mercator"
import { PathBuilder, type PathBuilderLike } from "path-ts"

const META_CHM_BASE_URL =
	"https://dataforgood-fb-data.s3.us-east-1.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm"

const ESA_WORLDCOVER_BASE_URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map"

const META_CANOPY_QUADKEY_ZOOM = 9

/**
 * Computes the zoom-9 Bing quadkey naming a Meta/WRI 1 m Global Canopy Height GeoTIFF tile.
 */
export function metaCanopyTileQuadkey(lon: number, lat: number): string {
	return lonLatToQuadkey(lon, lat, META_CANOPY_QUADKEY_ZOOM)
}

/**
 * Returns the public S3 URL of the Meta/WRI 1 m Canopy Height COG covering `(lon, lat)`.
 */
export function metaCanopyTileURL(lon: number, lat: number): string {
	return `${META_CHM_BASE_URL}/${metaCanopyTileQuadkey(lon, lat)}.tif`
}

/**
 * Computes the 3°×3° ESA WorldCover 10 m v200 tile filename covering `(lon, lat)`.
 */
export function worldCoverTileName(lon: number, lat: number): string {
	const south = Math.floor(lat / 3) * 3
	const west = Math.floor(lon / 3) * 3
	const latTag = `${south >= 0 ? "N" : "S"}${String(Math.abs(south)).padStart(2, "0")}`
	const lonTag = `${west >= 0 ? "E" : "W"}${String(Math.abs(west)).padStart(3, "0")}`

	return `ESA_WorldCover_10m_2021_v200_${latTag}${lonTag}_Map.tif`
}

/**
 * Returns the public S3 URL of the ESA WorldCover 10 m v200 COG covering `(lon, lat)`.
 */
export function worldCoverTileURL(lon: number, lat: number): string {
	return `${ESA_WORLDCOVER_BASE_URL}/${worldCoverTileName(lon, lat)}`
}

/**
 * Builds a standalone `nature.pmtiles` archive for `bounds` from Meta/WRI 1 m Canopy Height
 * and ESA WorldCover 10 m COGs via `hrt nature-extract` and `hrt nature`.
 */
export async function buildNatureArchive(options: {
	bounds: Readonly<BBox2DLiteral>
	workDir: PathBuilderLike
	outputPath: PathBuilderLike
	minHeight?: number
	minSpacing?: number
	osmPath?: PathBuilderLike
	cargoProfile?: "release" | "tools" | "dev"
}): Promise<{ treetopsParquet: PathBuilder; worldCoverParquet: PathBuilder; archivePath: PathBuilder }> {
	const work = PathBuilder.from(options.workDir)
	const output = PathBuilder.from(options.outputPath)
	await makeDirectories(work)

	const [west, south, east, north] = options.bounds
	const centerLon = (west + east) / 2
	const centerLat = (south + north) / 2

	const canopyTIFF = PathBuilder.from(work, "canopy.tif")
	const worldCoverTIFF = PathBuilder.from(work, "worldcover.tif")
	const treetopsParquet = PathBuilder.from(work, "treetops.parquet")
	const worldCoverParquet = PathBuilder.from(work, "worldcover.parquet")

	await Promise.all([
		fetchCOGWindowToGeoTIFF({
			url: metaCanopyTileURL(centerLon, centerLat),
			bounds: options.bounds,
			outputPath: canopyTIFF,
		}),
		fetchCOGWindowToGeoTIFF({
			url: worldCoverTileURL(centerLon, centerLat),
			bounds: options.bounds,
			outputPath: worldCoverTIFF,
		}),
	])

	const boundsArg = `bounds=${west},${south},${east},${north}`
	const repoRoot = repoRootPath().toString()
	const profile = options.cargoProfile ?? "tools"
	const profileArgs = profile === "dev" ? [] : ["--profile", profile]

	await runProcess(
		"cargo",
		[
			"run",
			...profileArgs,
			"-p",
			"hrt-cli",
			"--",
			"nature-extract",
			"canopy",
			canopyTIFF.toString(),
			treetopsParquet.toString(),
			boundsArg,
			`min-height=${options.minHeight ?? 3}`,
			`min-spacing=${options.minSpacing ?? 4}`,
		],
		{ cwd: repoRoot }
	)

	await runProcess(
		"cargo",
		[
			"run",
			...profileArgs,
			"-p",
			"hrt-cli",
			"--",
			"nature-extract",
			"worldcover",
			worldCoverTIFF.toString(),
			worldCoverParquet.toString(),
			boundsArg,
		],
		{ cwd: repoRoot }
	)

	const natureArgs = [
		"run",
		...profileArgs,
		"-p",
		"hrt-cli",
		"--",
		"nature",
		output.toString(),
		`treetops=${treetopsParquet.toString()}`,
		`worldcover=${worldCoverParquet.toString()}`,
		boundsArg,
	]

	if (options.osmPath != null) {
		natureArgs.push(`osm=${PathBuilder.from(options.osmPath).toString()}`)
	}

	await runProcess("cargo", natureArgs, { cwd: repoRoot })

	return { treetopsParquet, worldCoverParquet, archivePath: output }
}
