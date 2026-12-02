// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Downloads NOAA ETOPO 2022 15-arc-second ice-surface GeoTIFF tiles and builds a
 *   pre-colored cubic-spline RGBA raster PMTiles archive for Earth's ocean floor.
 *
 *   The pipeline resamples the float32 elevation mosaic through a virtual Web Mercator warp
 *   before `gdaldem color-relief` maps meters to RGBA.
 *   Offline color mapping eliminates MapLibre's Terrarium linear-filtering step artifacts.
 */

import { OCEAN_DEPTH_STOPS, type OceanDepthStop } from "@mailwoman/cartographer/base/ocean"
import { sha256File } from "@mailwoman/core/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { tryStat } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalBuffer, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { runFile } from "@mailwoman/core/scripting/process"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { dirname, PathBuilder, resolvePath, type PathBuilderLike } from "path-ts"

/**
 * NOAA NCEI base directory for ETOPO 2022 15-arc-second ice-surface GeoTIFF tiles.
 *
 * Ice-surface elevation keeps Greenland and Antarctic ice sheets above sea level,
 * so polar ice doesn't render as deep ocean.
 */
export const ETOPO_2022_BASE_URL =
	"https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/15s/15s_surface_elev_gtif"

/**
 * Official NOAA citation for the ETOPO 2022 15-arc-second model (CC0 1.0).
 */
export const ETOPO_2022_ATTRIBUTION =
	"NOAA National Centers for Environmental Information (2022): ETOPO 2022 15 Arc-Second Global Relief Model (CC0 1.0)"

const ETOPO_LAT_BANDS = ["N90", "N75", "N60", "N45", "N30", "N15", "N00", "S15", "S30", "S45", "S60", "S75"] as const

const ETOPO_LON_BANDS = [
	"W180",
	"W165",
	"W150",
	"W135",
	"W120",
	"W105",
	"W090",
	"W075",
	"W060",
	"W045",
	"W030",
	"W015",
	"E000",
	"E015",
	"E030",
	"E045",
	"E060",
	"E075",
	"E090",
	"E105",
	"E120",
	"E135",
	"E150",
	"E165",
] as const

/**
 * All 288 15-degree-by-15-degree GeoTIFF filenames in NOAA's ETOPO 2022 15s release.
 */
export const ETOPO_2022_TILE_NAMES: readonly string[] = ETOPO_LAT_BANDS.flatMap((lat) =>
	ETOPO_LON_BANDS.map((lon) => `ETOPO_2022_v1_15s_${lat}${lon}_surface.tif`)
)

/**
 * Web Mercator half-world extent in EPSG:3857 meters (`pi * 6378137`).
 */
const MERCATOR_HALF_WORLD_M = "20037508.342789244"

/**
 * Pixels per raster tile edge in MBTiles and MapLibre.
 */
const TILE_PIXELS = 256

/**
 * Default maximum zoom of the bathymetry pyramid: 306 m per pixel at the equator,
 * finer than ETOPO 2022's 15-arc-second (~463 m) native sample spacing.
 */
export const DEFAULT_BATHYMETRY_MAX_ZOOM = 9

/**
 * Highest zoom accepted by {@link buildBathymetryPMTiles}.
 *
 * At z12, a global Web Mercator grid spans 1,048,576 pixels per edge (16.7 million tiles),
 * which exceeds local single-host raster build memory and disk budgets.
 */
const MAX_BATHYMETRY_ZOOM = 12

/**
 * Supported raster tile encodings for the bathymetry MBTiles pyramid.
 */
export type BathymetryTileFormat = "png" | "webp"

/**
 * Supported GDAL float32 resampling kernels for the Web Mercator warp.
 */
export type BathymetryResampling = "cubicspline" | "lanczos" | "cubic"

/**
 * Per-file entry recorded in the ETOPO 2022 download receipt.
 */
export interface BathymetryReceiptFile {
	name: string
	bytes: number
	sha256: string
}

/**
 * Download receipt kept beside the 288 ETOPO 2022 GeoTIFF tiles as `receipt.json`.
 */
export interface BathymetryDownloadReceipt {
	baseURL: string
	sourceVintage: string
	tileCount: number
	totalBytes: number
	files: BathymetryReceiptFile[]
}

/**
 * Options for {@link downloadETOPO2022}.
 */
export interface DownloadETOPO2022Options {
	sourceVintage: string
	baseURL?: string
	tileNames?: readonly string[]
	concurrency?: number
	maxAttempts?: number
	log?: (line: string) => void
}

/**
 * Options for {@link buildBathymetryPMTiles}.
 */
export interface BuildBathymetryOptions {
	inputFiles: readonly PathBuilderLike[]
	outPath: PathBuilderLike
	maxZoom?: number
	tileFormat?: BathymetryTileFormat
	resampling?: BathymetryResampling
	stops?: readonly OceanDepthStop[]
	tilesetName?: string
	attribution?: string
	log?: (line: string) => void
}

/**
 * Summary returned by {@link buildBathymetryPMTiles}.
 */
export interface BuildBathymetryResult {
	outPath: string
	bytes: number
	sha256: string
	maxZoom: number
	tileFormat: BathymetryTileFormat
	resampling: BathymetryResampling
	inputCount: number
	commands: PathBuilderLike[][]
}

const DEFAULT_DOWNLOAD_CONCURRENCY = 8
const DEFAULT_MAX_ATTEMPTS = 4
const RETRY_BASE_DELAY_MS = 1000
const DOWNLOAD_PROGRESS_EVERY = 24

/**
 * Formats ocean depth stops into a `gdaldem color-relief -alpha` text table.
 *
 * Depths shallower than the highest stop clamp to zero alpha with the shelf RGB,
 * and nodata pixels map to transparent black.
 */
export function formatGDALColorReliefTable(stops: readonly OceanDepthStop[] = OCEAN_DEPTH_STOPS): string {
	if (!stops.length) {
		throw new Error("bathymetry color-relief requires at least one depth stop")
	}

	const ordered = [...stops].toSorted((a, b) => b.elevationM - a.elevationM)
	const shallowest = ordered[0]!
	const lines: string[] = []

	if (shallowest.elevationM < 0) {
		const [r, g, b, a] = shallowest.rgba

		lines.push(`0 ${r} ${g} ${b} ${a}`)
	}

	for (const stop of ordered) {
		const [r, g, b, a] = stop.rgba

		lines.push(`${stop.elevationM} ${r} ${g} ${b} ${a}`)
	}

	lines.push("nv 0 0 0 0")

	return `${lines.join("\n")}\n`
}

async function fetchTileWithRetry(url: string, maxAttempts: number): Promise<Buffer> {
	let lastError: unknown = null

	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		try {
			const response = await fetch(url)

			if (!response.ok) {
				throw new Error(`HTTP ${response.status} ${response.statusText}`)
			}

			const declaredLength = response.headers.get("content-length")
			const buffer = Buffer.from(await response.arrayBuffer())

			if (
				declaredLength !== null &&
				Number.isFinite(Number(declaredLength)) &&
				buffer.length !== Number(declaredLength)
			) {
				throw new Error(`truncated read: expected ${declaredLength} bytes, got ${buffer.length}`)
			}

			return buffer
		} catch (error) {
			lastError = error

			if (attempt < maxAttempts) {
				await new Promise<void>((resolve) => {
					setTimeout(resolve, RETRY_BASE_DELAY_MS * attempt)
				})
			}
		}
	}

	throw new Error(`failed to fetch ${url} after ${maxAttempts} attempts: ${String(lastError)}`)
}

/**
 * Downloads every ETOPO 2022 15s tile into `directory` and writes `receipt.json`.
 *
 * Any file already on disk whose byte count matches an earlier receipt is reused.
 */
export async function downloadETOPO2022(
	directory: PathBuilder,
	options: DownloadETOPO2022Options
): Promise<BathymetryDownloadReceipt> {
	await makeDirectories(directory)

	const baseURL = (options.baseURL ?? ETOPO_2022_BASE_URL).replace(/\/$/, "")
	const tileNames = options.tileNames ?? ETOPO_2022_TILE_NAMES
	const concurrency = options.concurrency ?? DEFAULT_DOWNLOAD_CONCURRENCY
	const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS

	const existingByName = new Map<string, BathymetryReceiptFile>()
	const receiptPath = directory("receipt.json")

	if (await tryStat(receiptPath)) {
		const prior = await readLocalJSONFile<BathymetryDownloadReceipt>(receiptPath)

		for (const entry of prior.files ?? []) {
			existingByName.set(entry.name, entry)
		}
	}

	const results: Array<BathymetryReceiptFile | null> = Array.from({ length: tileNames.length }, () => null)
	let nextIndex = 0
	let completed = 0

	const worker = async () => {
		while (nextIndex < tileNames.length) {
			const index = nextIndex++
			const name = tileNames[index]!
			const target = directory(name)
			const prior = existingByName.get(name)
			const stat = await tryStat(target)

			if (stat?.isFile() && prior && stat.size === prior.bytes) {
				results[index] = prior
			} else if (stat?.isFile() && stat.size && !prior) {
				const sha256 = await sha256File(target)

				results[index] = { name, bytes: stat.size, sha256 }
			} else {
				const bytes = await fetchTileWithRetry(`${baseURL}/${name}`, maxAttempts)

				await writeLocalBuffer(bytes, target)

				const sha256 = await sha256File(target)

				results[index] = { name, bytes: bytes.length, sha256 }
			}

			completed++

			if (completed % DOWNLOAD_PROGRESS_EVERY === 0 || completed === tileNames.length) {
				options.log?.(`etopo-2022: ${completed}/${tileNames.length} tiles ready`)
			}
		}
	}

	await Promise.all(Array.from({ length: Math.min(concurrency, tileNames.length) }, worker))

	const files = results.filter((entry): entry is BathymetryReceiptFile => entry !== null)
	const totalBytes = files.reduce((sum, entry) => sum + entry.bytes, 0)

	const receipt: BathymetryDownloadReceipt = {
		baseURL,
		sourceVintage: options.sourceVintage,
		tileCount: files.length,
		totalBytes,
		files,
	}

	await writeLocalJSONFile(receipt, receiptPath)

	return receipt
}

/**
 * Resolves all 288 ETOPO 2022 tile paths in `directory` and verifies every file exists.
 */
export async function resolveETOPO2022Tiles(
	directory: PathBuilder,
	tileNames: readonly string[] = ETOPO_2022_TILE_NAMES
): Promise<PathBuilder[]> {
	const paths: PathBuilder[] = []
	const missing: string[] = []

	for (const name of tileNames) {
		const path = directory(name)
		const stat = await tryStat(path)

		if (stat?.isFile() && stat.size) {
			paths.push(path)
		} else {
			missing.push(name)
		}
	}

	if (missing.length) {
		throw new Error(
			`${directory}: missing ${missing.length} of ${tileNames.length} ETOPO 2022 tiles (first missing: ${missing[0]})`
		)
	}

	return paths
}

async function readMBTilesZoom(mbtilesPath: PathBuilderLike): Promise<number> {
	const { stdout } = await runFile("gdalinfo", ["-json", mbtilesPath])
	const info = parseJSONStrict<{ metadata?: { ""?: { ZOOM_LEVEL?: string } } }>(stdout)
	const zoom = Number(info.metadata?.[""]?.ZOOM_LEVEL)

	if (!Number.isInteger(zoom) || zoom < 0) {
		throw new Error(`${mbtilesPath}: gdalinfo reports no ZOOM_LEVEL for the MBTiles archive`)
	}

	return zoom
}

/**
 * Builds a pre-colored cubic-spline RGBA raster PMTiles archive from elevation GeoTIFFs.
 *
 * Elevations warp into Web Mercator before `gdaldem color-relief` writes RGBA tiles.
 * Overviews use `average`, and GDAL skips all-transparent land tiles.
 */
export async function buildBathymetryPMTiles(options: BuildBathymetryOptions): Promise<BuildBathymetryResult> {
	if (!options.inputFiles.length) {
		throw new Error("buildBathymetryPMTiles requires at least one input GeoTIFF")
	}

	const maxZoom = options.maxZoom ?? DEFAULT_BATHYMETRY_MAX_ZOOM
	const tileFormat: BathymetryTileFormat = options.tileFormat ?? "png"
	const resampling: BathymetryResampling = options.resampling ?? "cubicspline"
	const stops = options.stops ?? OCEAN_DEPTH_STOPS
	const tilesetName = options.tilesetName ?? "bathymetry.v1"
	const attribution = options.attribution ?? ETOPO_2022_ATTRIBUTION

	if (!Number.isInteger(maxZoom) || maxZoom < 0 || maxZoom > MAX_BATHYMETRY_ZOOM) {
		throw new Error(`maxZoom must be an integer in 0..${MAX_BATHYMETRY_ZOOM}, received ${maxZoom}`)
	}

	await using scratch = await temporaryDirectory("undersea-bathymetry-")

	const inputListPath = resolvePath(scratch.path, "inputs.txt")
	const sourceVRT = resolvePath(scratch.path, "source.vrt")
	const mercatorElev = resolvePath(scratch.path, "mercator-elev.tif")
	const colorTablePath = resolvePath(scratch.path, "color-ramp.txt")
	const mercatorRGBA = resolvePath(scratch.path, "mercator-rgba.tif")
	const mbtilesPath = resolvePath(scratch.path, "bathymetry.mbtiles")

	await writeLocalTextFile(`${options.inputFiles.map((file) => String(file)).join("\n")}\n`, inputListPath)
	await writeLocalTextFile(formatGDALColorReliefTable(stops), colorTablePath)

	const gdalEnv = { GDAL_CACHEMAX: "2048", GDAL_NUM_THREADS: "ALL_CPUS" }
	const commands: PathBuilderLike[][] = []

	// 1. Stitch all input GeoTIFFs into a zero-copy virtual mosaic.
	const vrtArgs: PathBuilderLike[] = ["-overwrite", "-input_file_list", inputListPath, sourceVRT]

	options.log?.(`gdalbuildvrt: stitching ${options.inputFiles.length} GeoTIFF(s)`)
	await runFile("gdalbuildvrt", vrtArgs, { env: gdalEnv })
	commands.push(["gdalbuildvrt", ...vrtArgs])

	// 2. Warp elevations to Web Mercator on all CPUs, aligned pixel-for-pixel to z=maxZoom.
	// Signed Int16 covers -32,768 m to +32,767 m at 1 m precision (finer than 8-bit alpha stops).
	const pixelSpan = String(TILE_PIXELS * 2 ** maxZoom)

	const warpArgs: PathBuilderLike[] = [
		"-overwrite",
		"-t_srs",
		"EPSG:3857",
		"-te",
		`-${MERCATOR_HALF_WORLD_M}`,
		`-${MERCATOR_HALF_WORLD_M}`,
		MERCATOR_HALF_WORLD_M,
		MERCATOR_HALF_WORLD_M,
		"-ts",
		pixelSpan,
		pixelSpan,
		"-r",
		resampling,
		"-ot",
		"Int16",
		"-multi",
		"-wm",
		"2048",
		"-wo",
		"NUM_THREADS=ALL_CPUS",
		"-wo",
		"SOURCE_EXTRA=100",
		"-wo",
		"SAMPLE_GRID=YES",
		"-co",
		"TILED=YES",
		"-co",
		"BIGTIFF=YES",
		"-co",
		"COMPRESS=DEFLATE",
		"-co",
		"PREDICTOR=2",
		"-co",
		"NUM_THREADS=ALL_CPUS",
		sourceVRT,
		mercatorElev,
	]

	options.log?.(`gdalwarp: ${resampling} warp to z${maxZoom} (${pixelSpan}x${pixelSpan})`)
	await runFile("gdalwarp", warpArgs, { env: gdalEnv })
	commands.push(["gdalwarp", ...warpArgs])

	// 3. Evaluate the RGBA depth ramp on warped elevations into a tiled, compressed RGBA GeoTIFF.
	const reliefArgs: PathBuilderLike[] = [
		"color-relief",
		"-alpha",
		"-co",
		"TILED=YES",
		"-co",
		"BIGTIFF=YES",
		"-co",
		"COMPRESS=DEFLATE",
		"-co",
		"NUM_THREADS=ALL_CPUS",
		mercatorElev,
		colorTablePath,
		mercatorRGBA,
	]

	options.log?.("gdaldem color-relief: rendering float32 depth ramp to RGBA GeoTIFF")
	await runFile("gdaldem", reliefArgs, { env: gdalEnv })
	commands.push(["gdaldem", ...reliefArgs])

	// 4. Write the z=maxZoom MBTiles pyramid.
	// GDAL skips tiles whose alpha channel is all zero.
	const formatCo = tileFormat === "webp" ? ["TILE_FORMAT=WEBP", "QUALITY=90"] : ["TILE_FORMAT=PNG"]

	const translateArgs: PathBuilderLike[] = [
		"-of",
		"MBTILES",
		...formatCo.flatMap((option) => ["-co", option]),
		"-co",
		"ZOOM_LEVEL_STRATEGY=AUTO",
		"-co",
		`NAME=${tilesetName}`,
		"-co",
		"DESCRIPTION=Pre-colored cubic-spline ocean bathymetry from NOAA ETOPO 2022 15-arc-second relief",
		"-co",
		`ATTRIBUTION=${attribution}`,
		"-co",
		"TYPE=overlay",
		mercatorRGBA,
		mbtilesPath,
	]

	options.log?.(`gdal_translate: tiling z${maxZoom} MBTiles (${tileFormat.toUpperCase()})`)
	await runFile("gdal_translate", translateArgs, { env: gdalEnv })
	commands.push(["gdal_translate", ...translateArgs])

	const actualZoom = await readMBTilesZoom(mbtilesPath)

	if (actualZoom !== maxZoom) {
		throw new Error(`${mbtilesPath}: GDAL tiled at zoom ${actualZoom}, expected ${maxZoom}`)
	}

	// 5. Build anti-aliased RGBA overviews down to z0.
	if (maxZoom > 0) {
		const factors = Array.from({ length: maxZoom }, (_, index) => String(2 ** (index + 1)))
		const overviewArgs: PathBuilderLike[] = ["-r", "average", mbtilesPath, ...factors]

		options.log?.(`gdaladdo: building overviews z${maxZoom - 1}..z0`)
		await runFile("gdaladdo", overviewArgs, { env: gdalEnv })
		commands.push(["gdaladdo", ...overviewArgs])
	}

	// 6. Convert the MBTiles database into a deduplicated PMTiles archive.
	const outPath = PathBuilder.from(options.outPath)

	await makeDirectories(dirname(outPath))

	const convertArgs: PathBuilderLike[] = ["convert", "--force", mbtilesPath, outPath]

	options.log?.(`pmtiles convert: writing ${outPath}`)
	await runFile("pmtiles", convertArgs)
	commands.push(["pmtiles", ...convertArgs])

	const outStat = await tryStat(outPath)

	if (!outStat?.isFile()) {
		throw new Error(`pmtiles convert did not write ${outPath}`)
	}

	const sha256 = await sha256File(outPath)

	return {
		outPath: outPath.toString(),
		bytes: outStat.size,
		sha256,
		maxZoom,
		tileFormat,
		resampling,
		inputCount: options.inputFiles.length,
		commands,
	}
}
