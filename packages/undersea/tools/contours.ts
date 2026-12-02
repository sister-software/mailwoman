// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds smoothed vector bathymetric contour lines (isobaths) in PMTiles from NOAA ETOPO 2022.
 *
 * A two-pass geographic warp averages single-cell 15-arc-second noise before cubic-spline
 * upsampling so `gdal_contour` traces smooth lines instead of grid staircases.
 *
 * The pipeline streams GeoJSONSeq features through length filtering and Chaikin smoothing
 * before `tippecanoe` packs the `isobaths` vector layer into PMTiles.
 */

import { sha256File } from "@mailwoman/core/crypto/hash"
import { tryStat } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { runFile } from "@mailwoman/core/scripting/process"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { centralAngle, EARTH_RADII } from "@mailwoman/spatial/distance"
import { dirname, PathBuilder, resolvePath, type PathBuilderLike } from "path-ts"
import { createNewlineWriter, JSONSpliterator } from "spliterator"

import { ETOPO_2022_ATTRIBUTION } from "#tools/bathymetry"

/**
 * Visual hierarchy of an isobath contour line.
 */
export type BathymetryContourTier = "major" | "minor"

/**
 * Configuration of one extracted depth contour level.
 */
export interface BathymetryContourLevel {
	readonly elevationM: number
	readonly depthM: number
	readonly tier: BathymetryContourTier
	readonly minZoom: number
	readonly minLengthKm: number
}

/**
 * Depth contour tiers extracted from ETOPO 2022, ordered from shelf to trench.
 *
 * The shallowest contour matches the `-100 m` shelf threshold in `@mailwoman/cartographer`
 * so lines stay offshore without crossing coastal land cells.
 */
export const BATHYMETRY_CONTOUR_LEVELS: readonly BathymetryContourLevel[] = [
	{ elevationM: -100, depthM: 100, tier: "minor", minZoom: 7, minLengthKm: 4 },
	{ elevationM: -200, depthM: 200, tier: "major", minZoom: 6, minLengthKm: 8 },
	{ elevationM: -500, depthM: 500, tier: "minor", minZoom: 6, minLengthKm: 8 },
	{ elevationM: -1000, depthM: 1000, tier: "major", minZoom: 4, minLengthKm: 12 },
	{ elevationM: -2000, depthM: 2000, tier: "major", minZoom: 4, minLengthKm: 15 },
	{ elevationM: -3000, depthM: 3000, tier: "minor", minZoom: 6, minLengthKm: 12 },
	{ elevationM: -4000, depthM: 4000, tier: "major", minZoom: 4, minLengthKm: 15 },
	{ elevationM: -5000, depthM: 5000, tier: "minor", minZoom: 6, minLengthKm: 12 },
	{ elevationM: -6000, depthM: 6000, tier: "major", minZoom: 5, minLengthKm: 10 },
	{ elevationM: -8000, depthM: 8000, tier: "major", minZoom: 5, minLengthKm: 6 },
	{ elevationM: -10_000, depthM: 10_000, tier: "major", minZoom: 6, minLengthKm: 2 },
] as const

/**
 * Vector tile layer name inside `bathymetry-contours.v2.pmtiles`.
 */
export const BATHYMETRY_CONTOURS_LAYER = "isobaths"

/**
 * Default minimum zoom of the vector isobath archive.
 */
export const DEFAULT_CONTOURS_MIN_ZOOM = 4

/**
 * Default maximum zoom of the vector isobath archive.
 *
 * MapLibre overzooms vector tiles past z10 with sharp line geometry.
 */
export const DEFAULT_CONTOURS_MAX_ZOOM = 10

/**
 * Latitude ceiling inside Web Mercator's finite domain.
 */
const MAX_MERCATOR_LAT = 85.05

/**
 * Pass-1 smoothing grid width (45 arc-seconds across 360 degrees).
 */
const DEFAULT_SMOOTH_WIDTH = 28_800

/**
 * Pass-1 smoothing grid height (45 arc-seconds across -85.05..85.05 degrees).
 */
const DEFAULT_SMOOTH_HEIGHT = 13_608

/**
 * Pass-2 cubic-spline contour grid width (30 arc-seconds across 360 degrees).
 */
const DEFAULT_CONTOUR_WIDTH = 43_200

/**
 * Pass-2 cubic-spline contour grid height (30 arc-seconds across -85.05..85.05 degrees).
 */
const DEFAULT_CONTOUR_HEIGHT = 20_412

/**
 * Chaikin subdivision iterations applied to every surviving contour line.
 */
const DEFAULT_SMOOTH_ITERATIONS = 2

/**
 * Longitude jump in degrees that indicates a segment crosses the antimeridian.
 */
const ANTIMERIDIAN_STEP_DEG = 180

/**
 * Decimal precision for serialized GeoJSON coordinates (about 1.1 m at the equator).
 */
const COORD_PRECISION = 100_000

/**
 * Maximum elevation mismatch in meters when matching a `gdal_contour` value to a configured level.
 */
const LEVEL_MATCH_TOLERANCE_M = 0.5

/**
 * Weight of the closer vertex in Chaikin's 3/4 + 1/4 subdivision rule.
 */
const CHAIKIN_NEAR = 0.75

/**
 * Weight of the farther vertex in Chaikin's 3/4 + 1/4 subdivision rule.
 */
const CHAIKIN_FAR = 0.25

/**
 * Minimum number of vertices a closed ring needs to smooth cyclically.
 */
const MIN_CLOSED_RING_VERTICES = 4

/**
 * Minimum number of vertices a line needs for subdivision to have an interior bend.
 */
const MIN_SMOOTHABLE_VERTICES = 3

/**
 * A `[longitude, latitude]` coordinate pair in WGS84 degrees.
 */
export type LonLat = readonly [lon: number, lat: number]

function roundCoord(value: number): number {
	return Math.round(value * COORD_PRECISION) / COORD_PRECISION
}

/**
 * Great-circle length of a coordinate sequence in kilometers.
 */
export function lineLengthKm(coords: readonly LonLat[]): number {
	let total = 0

	for (let index = 1; index < coords.length; index++) {
		const [lon1, lat1] = coords[index - 1]!
		const [lon2, lat2] = coords[index]!

		total += centralAngle(lat1, lon1, lat2, lon2) * EARTH_RADII.km
	}

	return total
}

function isClosedRing(coords: readonly LonLat[]): boolean {
	if (coords.length < MIN_CLOSED_RING_VERTICES) return false

	const first = coords[0]!
	const last = coords.at(-1)!

	return first[0] === last[0] && first[1] === last[1]
}

function chaikinPass(coords: readonly LonLat[]): LonLat[] {
	if (coords.length < MIN_SMOOTHABLE_VERTICES) return [...coords]

	const closed = isClosedRing(coords)
	const out: LonLat[] = []

	if (!closed) {
		out.push(coords[0]!)
	}

	const segmentCount = closed ? coords.length - 1 : coords.length - 1

	for (let index = 0; index < segmentCount; index++) {
		const a = coords[index]!
		const b = coords[index + 1]!

		if (Math.abs(b[0] - a[0]) > ANTIMERIDIAN_STEP_DEG) {
			out.push(a, b)

			continue
		}

		const q: LonLat = [CHAIKIN_NEAR * a[0] + CHAIKIN_FAR * b[0], CHAIKIN_NEAR * a[1] + CHAIKIN_FAR * b[1]]
		const r: LonLat = [CHAIKIN_FAR * a[0] + CHAIKIN_NEAR * b[0], CHAIKIN_FAR * a[1] + CHAIKIN_NEAR * b[1]]

		out.push(q, r)
	}

	if (closed && out.length) {
		out.push(out[0]!)
	} else if (!closed) {
		out.push(coords.at(-1)!)
	}

	return out
}

/**
 * Smooths a contour `LineString` with Chaikin subdivision and rounds coordinates to 5 decimals.
 *
 * Open lines keep their exact start and end coordinates.
 * Closed rings stay closed, and segments that cross the antimeridian are preserved untouched.
 */
export function smoothLineString(coords: readonly LonLat[], iterations: number = DEFAULT_SMOOTH_ITERATIONS): LonLat[] {
	let current: readonly LonLat[] = coords

	for (let pass = 0; pass < iterations; pass++) {
		current = chaikinPass(current)
	}

	return current.map(([lon, lat]) => [roundCoord(lon), roundCoord(lat)] as const)
}

interface RawContourFeature {
	geometry?: {
		type?: string
		coordinates?: unknown
	} | null
	properties?: {
		elevation?: number
	} | null
}

/**
 * Options for {@link filterAndSmoothContours}.
 */
export interface FilterContoursOptions {
	levels?: readonly BathymetryContourLevel[]
	smoothIterations?: number
	layerName?: string
}

/**
 * Counts reported by {@link filterAndSmoothContours}.
 */
export interface FilterContoursSummary {
	totalRead: number
	keptCount: number
	droppedCount: number
	keptByDepthM: Record<number, number>
}

function findContourLevel(
	elevationM: number,
	levels: readonly BathymetryContourLevel[]
): BathymetryContourLevel | null {
	for (const level of levels) {
		if (Math.abs(level.elevationM - elevationM) <= LEVEL_MATCH_TOLERANCE_M) {
			return level
		}
	}

	return null
}

function extractLineStrings(geometry: RawContourFeature["geometry"]): LonLat[][] {
	if (!geometry?.coordinates) return []

	if (geometry.type === "LineString") {
		return [geometry.coordinates as LonLat[]]
	}

	if (geometry.type === "MultiLineString") {
		return geometry.coordinates as LonLat[][]
	}

	return []
}

/**
 * Streams `gdal_contour` GeoJSONSeq output through length filtering and Chaikin smoothing,
 * writing tippecanoe-annotated NDJSON to `outNDJSONPath`.
 */
export async function filterAndSmoothContours(
	rawGeoJSONSeqPath: PathBuilderLike,
	outNDJSONPath: PathBuilderLike,
	options: FilterContoursOptions = {}
): Promise<FilterContoursSummary> {
	const levels = options.levels ?? BATHYMETRY_CONTOUR_LEVELS
	const smoothIterations = options.smoothIterations ?? DEFAULT_SMOOTH_ITERATIONS
	const layerName = options.layerName ?? BATHYMETRY_CONTOURS_LAYER

	await makeDirectories(dirname(outNDJSONPath))

	await using writer = createNewlineWriter(outNDJSONPath.toString())

	let totalRead = 0
	let keptCount = 0
	let droppedCount = 0
	const keptByDepthM: Record<number, number> = {}

	for await (const feature of JSONSpliterator.fromAsync<RawContourFeature>(rawGeoJSONSeqPath)) {
		const elevation = feature.properties?.elevation

		if (typeof elevation !== "number") continue

		const level = findContourLevel(elevation, levels)

		if (!level) continue

		for (const rawLine of extractLineStrings(feature.geometry)) {
			totalRead++

			if (rawLine.length < 2 || lineLengthKm(rawLine) < level.minLengthKm) {
				droppedCount++

				continue
			}

			const coordinates = smoothLineString(rawLine, smoothIterations)

			await writer.write(
				stringifyJSON({
					type: "Feature",
					tippecanoe: { layer: layerName, minzoom: level.minZoom },
					geometry: { type: "LineString", coordinates },
					properties: {
						elevationM: level.elevationM,
						depthM: level.depthM,
						tier: level.tier,
					},
				})
			)

			keptCount++
			keptByDepthM[level.depthM] = (keptByDepthM[level.depthM] ?? 0) + 1
		}
	}

	return { totalRead, keptCount, droppedCount, keptByDepthM }
}

/**
 * Options for {@link buildBathymetryContoursPMTiles}.
 */
export interface BuildContoursOptions {
	inputFiles: readonly PathBuilderLike[]
	outPath: PathBuilderLike
	levels?: readonly BathymetryContourLevel[]
	minZoom?: number
	maxZoom?: number
	smoothWidth?: number
	smoothHeight?: number
	contourWidth?: number
	contourHeight?: number
	smoothIterations?: number
	tilesetName?: string
	attribution?: string
	log?: (line: string) => void
}

/**
 * Summary returned by {@link buildBathymetryContoursPMTiles}.
 */
export interface BuildContoursResult {
	outPath: string
	bytes: number
	sha256: string
	minZoom: number
	maxZoom: number
	totalRead: number
	keptCount: number
	droppedCount: number
	keptByDepthM: Record<number, number>
	commands: PathBuilderLike[][]
}

/**
 * Builds the smoothed vector isobath PMTiles archive from elevation GeoTIFFs.
 *
 * Two geographic warp passes average single-cell noise and apply cubic-spline interpolation
 * before `gdal_contour` extracts depth lines for `tippecanoe`.
 */
export async function buildBathymetryContoursPMTiles(options: BuildContoursOptions): Promise<BuildContoursResult> {
	if (!options.inputFiles.length) {
		throw new Error("buildBathymetryContoursPMTiles requires at least one input GeoTIFF")
	}

	const levels = options.levels ?? BATHYMETRY_CONTOUR_LEVELS
	const minZoom = options.minZoom ?? DEFAULT_CONTOURS_MIN_ZOOM
	const maxZoom = options.maxZoom ?? DEFAULT_CONTOURS_MAX_ZOOM
	const smoothWidth = options.smoothWidth ?? DEFAULT_SMOOTH_WIDTH
	const smoothHeight = options.smoothHeight ?? DEFAULT_SMOOTH_HEIGHT
	const contourWidth = options.contourWidth ?? DEFAULT_CONTOUR_WIDTH
	const contourHeight = options.contourHeight ?? DEFAULT_CONTOUR_HEIGHT
	const smoothIterations = options.smoothIterations ?? DEFAULT_SMOOTH_ITERATIONS
	const tilesetName = options.tilesetName ?? "bathymetry-contours.v2"
	const attribution = options.attribution ?? ETOPO_2022_ATTRIBUTION

	await using scratch = await temporaryDirectory("undersea-contours-")

	const inputListPath = resolvePath(scratch.path, "inputs.txt")
	const sourceVRT = resolvePath(scratch.path, "source.vrt")
	const smoothedTif = resolvePath(scratch.path, "smoothed-4326.tif")
	const contourTif = resolvePath(scratch.path, "contour-4326.tif")
	const rawContoursPath = resolvePath(scratch.path, "raw-contours.geojsonl")
	const filteredPath = resolvePath(scratch.path, "isobaths.ndjson")

	await writeLocalTextFile(`${options.inputFiles.map((file) => String(file)).join("\n")}\n`, inputListPath)

	const gdalEnv = { GDAL_CACHEMAX: "2048", GDAL_NUM_THREADS: "ALL_CPUS" }
	const commands: PathBuilderLike[][] = []
	const extentArgs = ["-te", "-180", `-${MAX_MERCATOR_LAT}`, "180", String(MAX_MERCATOR_LAT)]

	// 1. Stitch all input GeoTIFFs into a zero-copy virtual mosaic.
	const vrtArgs: PathBuilderLike[] = ["-overwrite", "-input_file_list", inputListPath, sourceVRT]

	options.log?.(`gdalbuildvrt: stitching ${options.inputFiles.length} GeoTIFF(s)`)
	await runFile("gdalbuildvrt", vrtArgs, { env: gdalEnv })
	commands.push(["gdalbuildvrt", ...vrtArgs])

	// 2. Average single-cell 15s survey noise onto a coarser geographic grid.
	const smoothWarpArgs: PathBuilderLike[] = [
		"-overwrite",
		"-t_srs",
		"EPSG:4326",
		...extentArgs,
		"-ts",
		String(smoothWidth),
		String(smoothHeight),
		"-r",
		"average",
		"-ot",
		"Int16",
		"-multi",
		"-wm",
		"2048",
		"-wo",
		"NUM_THREADS=ALL_CPUS",
		"-wo",
		"SOURCE_EXTRA=100",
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
		smoothedTif,
	]

	options.log?.(`gdalwarp: pass 1 average smooth (${smoothWidth}x${smoothHeight})`)
	await runFile("gdalwarp", smoothWarpArgs, { env: gdalEnv })
	commands.push(["gdalwarp", ...smoothWarpArgs])

	// 3. Upsample with cubic spline so contour traces follow smooth curves.
	const splineWarpArgs: PathBuilderLike[] = [
		"-overwrite",
		"-t_srs",
		"EPSG:4326",
		...extentArgs,
		"-ts",
		String(contourWidth),
		String(contourHeight),
		"-r",
		"cubicspline",
		"-ot",
		"Int16",
		"-multi",
		"-wm",
		"2048",
		"-wo",
		"NUM_THREADS=ALL_CPUS",
		"-wo",
		"SOURCE_EXTRA=100",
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
		smoothedTif,
		contourTif,
	]

	options.log?.(`gdalwarp: pass 2 cubicspline grid (${contourWidth}x${contourHeight})`)
	await runFile("gdalwarp", splineWarpArgs, { env: gdalEnv })
	commands.push(["gdalwarp", ...splineWarpArgs])

	// 4. Extract fixed-level depth contours as streaming GeoJSONSeq.
	// GDAL requires ascending `-fl` values, and repeating `-fl` avoids flag parsing on negatives.
	const ascendingLevels = [...levels].toSorted((a, b) => a.elevationM - b.elevationM)

	const contourArgs: PathBuilderLike[] = [
		"-f",
		"GeoJSONSeq",
		"-a",
		"elevation",
		...ascendingLevels.flatMap((level) => ["-fl", String(level.elevationM)]),
		contourTif,
		rawContoursPath,
	]

	options.log?.(`gdal_contour: extracting ${levels.length} depth tiers`)
	await runFile("gdal_contour", contourArgs, { env: gdalEnv })
	commands.push(["gdal_contour", ...contourArgs])

	// 5. Filter micro-loops below each tier's minimum length and apply Chaikin smoothing.
	options.log?.("contours: filtering micro-loops and applying Chaikin smoothing")

	const summary = await filterAndSmoothContours(rawContoursPath, filteredPath, {
		levels,
		smoothIterations,
		layerName: BATHYMETRY_CONTOURS_LAYER,
	})

	options.log?.(
		`contours: kept ${summary.keptCount.toLocaleString()} of ${summary.totalRead.toLocaleString()} lines ` +
			`(dropped ${summary.droppedCount.toLocaleString()})`
	)

	// 6. Pack the smoothed NDJSON into a vector PMTiles archive with tippecanoe.
	const outPath = PathBuilder.from(options.outPath)

	await makeDirectories(dirname(outPath))

	const tippecanoeArgs: PathBuilderLike[] = [
		"-o",
		outPath,
		"-l",
		BATHYMETRY_CONTOURS_LAYER,
		"-n",
		tilesetName,
		"-A",
		attribution,
		"--minimum-zoom",
		String(minZoom),
		"--maximum-zoom",
		String(maxZoom),
		"--simplification=3",
		"--simplify-only-low-zooms",
		"--drop-smallest-as-needed",
		"--extend-zooms-if-still-dropping",
		"--no-progress-indicator",
		"--force",
		filteredPath,
	]

	options.log?.(`tippecanoe: packing z${minZoom}..z${maxZoom} vector PMTiles to ${outPath}`)
	await runFile("tippecanoe", tippecanoeArgs)
	commands.push(["tippecanoe", ...tippecanoeArgs])

	const outStat = await tryStat(outPath)

	if (!outStat?.isFile()) {
		throw new Error(`tippecanoe did not write ${outPath}`)
	}

	const sha256 = await sha256File(outPath)

	return {
		outPath: outPath.toString(),
		bytes: outStat.size,
		sha256,
		minZoom,
		maxZoom,
		totalRead: summary.totalRead,
		keptCount: summary.keptCount,
		droppedCount: summary.droppedCount,
		keptByDepthM: summary.keptByDepthM,
		commands,
	}
}
