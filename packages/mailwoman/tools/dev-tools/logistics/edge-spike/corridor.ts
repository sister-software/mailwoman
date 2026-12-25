// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Valhalla hierarchical tile sizing and R2 transfer analyzer for a pinned freight corridor.
 *
 * Partitions OSM ways into Levels 0, 1, and 2 tiles and models `.gph` sizes and gzip speed.
 */

import { gunzip, gzipSync } from "@mailwoman/core/fs/compression"
import { extractOSMHighways, type OSMHighwayWay } from "@mailwoman/osm/sdk/extract/highway"
import type { PathBuilderLike } from "path-ts"

/**
 * Valhalla hierarchy levels and equirectangular tile grid dimensions in degrees.
 */
export const VALHALLA_LEVEL_DEG = {
	0: 4,
	1: 1,
	2: 0.25,
} as const

export type ValhallaLevel = keyof typeof VALHALLA_LEVEL_DEG

/**
 * Valhalla 3.x binary GraphTile fixed struct sizes in bytes.
 */
export const VALHALLA_STRUCT_BYTES = {
	header: 272,
	nodeInfo: 32,
	directedEdge: 48,
	nodeTransition: 8,
	accessRestriction: 16,
	edgeInfoHeader: 16,
	shapeBytesPerVertex: 4,
	nameOffsetOverhead: 4,
} as const

/**
 * Quantitative go/no-go thresholds from Issue `#4168` for plain Cloudflare Workers.
 */
export const WORKER_FEASIBILITY_GATES = {
	maxUncompressedWasmMiB: 32,
	maxPeakWorkerRamMiB: 96,
	cloudflareUploadLimitMiB: 64,
	cloudflareIsolateRamLimitMiB: 128,
} as const

const LEVEL_0_HIGHWAYS = new Set(["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link"])

const LEVEL_1_HIGHWAYS = new Set(["secondary", "secondary_link", "tertiary", "tertiary_link"])

const LEVEL_2_HIGHWAYS = new Set(["unclassified", "residential", "service", "living_street", "track", "road"])

const ONEWAY_VALUES = new Set(["yes", "1", "-1", "true"])
const BYTES_PER_MIB = 1024 * 1024
const LAT_OFFSET_DEG = 90
const LON_OFFSET_DEG = 180
const FULL_LON_SPAN_DEG = 360
const GZIP_SYNTHETIC_SAMPLE_CAP_BYTES = 4 * 1024 * 1024
const DECOMPRESS_BENCH_ITERS = 10

/**
 * Maps an OSM `highway` tag to its Valhalla hierarchy level, or `null` when non-drivable.
 */
export function valhallaTileLevel(highway: string): ValhallaLevel | null {
	if (LEVEL_0_HIGHWAYS.has(highway)) return 0

	if (LEVEL_1_HIGHWAYS.has(highway)) return 1

	if (LEVEL_2_HIGHWAYS.has(highway)) return 2

	return null
}

/**
 * Computes the equirectangular Valhalla tile identifier for `(level, lat, lon)`.
 */
export function valhallaTileID(level: ValhallaLevel, lat: number, lon: number): number {
	const size = VALHALLA_LEVEL_DEG[level]
	const cols = FULL_LON_SPAN_DEG / size
	const row = Math.floor((lat + LAT_OFFSET_DEG) / size)
	const col = Math.floor((lon + LON_OFFSET_DEG) / size)

	return row * cols + col
}

/**
 * Geographic bounding box for selecting corridor tiles.
 */
export interface GeoBoundingBox {
	minLat: number
	maxLat: number
	minLon: number
	maxLon: number
}

/**
 * Pinned 500-mile Pacific Northwest I-5 freight corridor specification.
 */
export interface FreightCorridorSpec {
	name: string
	roadMilesApprox: number
	level0Box: GeoBoundingBox
	level1Boxes: readonly GeoBoundingBox[]
	level2Boxes: readonly GeoBoundingBox[]
}

/**
 * Pinned ~480-mile I-5 corridor from Port of Seattle to the Oregon/California border near Ashland.
 */
export const I5_PNW_FREIGHT_CORRIDOR: FreightCorridorSpec = {
	name: "I-5 Seattle WA -> Portland OR -> Ashland OR/CA Border",
	roadMilesApprox: 480,
	level0Box: { minLat: 41.9, maxLat: 47.9, minLon: -123.4, maxLon: -121.8 },
	level1Boxes: [
		{ minLat: 47, maxLat: 48, minLon: -123, maxLon: -122 },
		{ minLat: 45, maxLat: 46, minLon: -123, maxLon: -122 },
		{ minLat: 42, maxLat: 43, minLon: -123, maxLon: -122 },
	],
	level2Boxes: [
		{ minLat: 47.4, maxLat: 47.7, minLon: -122.45, maxLon: -122.2 },
		{ minLat: 42.1, maxLat: 42.4, minLon: -122.95, maxLon: -122.6 },
	],
}

/**
 * Aggregated counts and modeled `.gph` byte footprint for one Valhalla tile.
 */
export interface MeasuredTileStats {
	level: ValhallaLevel
	tileID: number
	wayCount: number
	nodeCount: number
	directedEdgeCount: number
	accessRestrictionCount: number
	vertexCount: number
	estimatedRawBytes: number
	inCorridor: boolean
}

/**
 * Summary per hierarchy level across an analyzed PBF corpus and corridor subset.
 */
export interface LevelSummary {
	level: ValhallaLevel
	tileSizeDeg: number
	totalTiles: number
	corridorTiles: number
	totalWays: number
	corridorWays: number
	corridorDirectedEdges: number
	corridorRawBytes: number
	maxSingleTileRawBytes: number
	maxCorridorTileRawBytes: number
}

/**
 * End-to-end measured corridor sizing and decompression report.
 */
export interface CorridorFeasibilityReport {
	corridorName: string
	roadMilesApprox: number
	pbfFiles: string[]
	totalWaysScanned: number
	drivableWays: number
	skippedNonDrivableWays: number
	levels: LevelSummary[]
	corridorTileCount: number
	corridorR2Subrequests: number
	corridorRawBytes: number
	corridorRawMiB: number
	measuredGzipRatio: number
	estimatedCorridorGzipBytes: number
	estimatedCorridorGzipMiB: number
	localGunzipMedianMsPerMiB: number
	largestCorridorTileMiB: number
	largestCorpusTileMiB: number
	topCorridorTiles: MeasuredTileStats[]
}

function boxesIntersectTile(level: ValhallaLevel, tileID: number, boxes: readonly GeoBoundingBox[]): boolean {
	const size = VALHALLA_LEVEL_DEG[level]
	const cols = FULL_LON_SPAN_DEG / size
	const row = Math.floor(tileID / cols)
	const col = tileID % cols
	const tileMinLat = row * size - LAT_OFFSET_DEG
	const tileMaxLat = tileMinLat + size
	const tileMinLon = col * size - LON_OFFSET_DEG
	const tileMaxLon = tileMinLon + size

	return boxes.some(
		(box) =>
			tileMaxLat >= box.minLat && tileMinLat <= box.maxLat && tileMaxLon >= box.minLon && tileMinLon <= box.maxLon
	)
}

interface MutableTileAcc {
	level: ValhallaLevel
	tileID: number
	wayCount: number
	endpointKeys: Set<string>
	directedEdgeCount: number
	accessRestrictionCount: number
	vertexCount: number
	edgeInfoBytes: number
}

/**
 * Estimates Valhalla `.gph` binary tile size in bytes from way, node, edge, and geometry counts.
 */
export function estimateValhallaTileBytes(acc: {
	nodeCount: number
	directedEdgeCount: number
	accessRestrictionCount: number
	edgeInfoBytes: number
}): number {
	const transitions = Math.ceil(acc.nodeCount * 0.15)

	return (
		VALHALLA_STRUCT_BYTES.header +
		acc.nodeCount * VALHALLA_STRUCT_BYTES.nodeInfo +
		acc.directedEdgeCount * VALHALLA_STRUCT_BYTES.directedEdge +
		transitions * VALHALLA_STRUCT_BYTES.nodeTransition +
		acc.accessRestrictionCount * VALHALLA_STRUCT_BYTES.accessRestriction +
		acc.edgeInfoBytes
	)
}

function accumulateWay(tiles: Map<string, MutableTileAcc>, way: OSMHighwayWay): boolean {
	const level = valhallaTileLevel(way.highway)

	if (level === null || !way.coordinates.length) return false

	const mid = way.coordinates[Math.floor(way.coordinates.length / 2)]!
	const tileID = valhallaTileID(level, mid[1], mid[0])
	const key = `${level}:${tileID}`

	let acc = tiles.get(key)

	if (!acc) {
		acc = {
			level,
			tileID,
			wayCount: 0,
			endpointKeys: new Set<string>(),
			directedEdgeCount: 0,
			accessRestrictionCount: 0,
			vertexCount: 0,
			edgeInfoBytes: 0,
		}

		tiles.set(key, acc)
	}

	const first = way.coordinates[0]!
	const last = way.coordinates.at(-1)!
	const startKey = `${Math.round(first[1] * 100_000)},${Math.round(first[0] * 100_000)}`
	const endKey = `${Math.round(last[1] * 100_000)},${Math.round(last[0] * 100_000)}`
	const isOneway = way.oneway ? ONEWAY_VALUES.has(way.oneway.toLowerCase()) : false
	const directedEdges = isOneway ? 1 : 2
	const nameBytes = (way.name?.length ?? 0) + (way.ref?.length ?? 0)

	const hasRestriction =
		way.maxheightMeters != null || way.hasWeightRestriction || way.hgv != null || way.hazmat != null

	acc.wayCount += 1
	acc.endpointKeys.add(startKey)
	acc.endpointKeys.add(endKey)
	acc.directedEdgeCount += directedEdges
	acc.accessRestrictionCount += hasRestriction ? directedEdges : 0
	acc.vertexCount += way.coordinates.length

	acc.edgeInfoBytes +=
		VALHALLA_STRUCT_BYTES.edgeInfoHeader +
		way.coordinates.length * VALHALLA_STRUCT_BYTES.shapeBytesPerVertex +
		nameBytes +
		VALHALLA_STRUCT_BYTES.nameOffsetOverhead

	return true
}

async function benchmarkTileCompression(sampleText: string): Promise<{ ratio: number; medianMsPerMiB: number }> {
	const raw = Buffer.from(sampleText, "utf8")

	if (!raw.length) {
		return { ratio: 0.45, medianMsPerMiB: 0 }
	}

	const compressed = gzipSync(raw, { level: 6 })
	const ratio = compressed.length / raw.length
	const timesMs: number[] = []

	for (let i = 0; i < DECOMPRESS_BENCH_ITERS; i++) {
		const t0 = performance.now()
		await gunzip(compressed)
		timesMs.push(performance.now() - t0)
	}

	const sorted = timesMs.toSorted((a, b) => a - b)
	const medianMs = sorted[Math.floor(sorted.length / 2)]!
	const rawMiB = raw.length / BYTES_PER_MIB

	return {
		ratio: Math.round(ratio * 1000) / 1000,
		medianMsPerMiB: rawMiB > 0 ? Math.round((medianMs / rawMiB) * 100) / 100 : 0,
	}
}

function maxByteSize(tiles: readonly MeasuredTileStats[]): number {
	let best = 0

	for (const tile of tiles) {
		if (tile.estimatedRawBytes > best) {
			best = tile.estimatedRawBytes
		}
	}

	return best
}

/**
 * Analyzes an iterable of OSM highway ways against a corridor specification.
 */
export async function analyzeCorridorWays(
	ways: AsyncIterable<OSMHighwayWay> | Iterable<OSMHighwayWay>,
	corridor: FreightCorridorSpec,
	pbfFiles: string[]
): Promise<CorridorFeasibilityReport> {
	const tiles = new Map<string, MutableTileAcc>()
	const sampleChunks: string[] = []

	let sampleBytes = 0
	let totalWaysScanned = 0
	let drivableWays = 0
	let skippedNonDrivableWays = 0

	for await (const way of ways) {
		totalWaysScanned += 1

		if (accumulateWay(tiles, way)) {
			drivableWays += 1

			if (sampleBytes < GZIP_SYNTHETIC_SAMPLE_CAP_BYTES) {
				const line = `${way.osmID}|${way.highway}|${way.name ?? ""}|${way.ref ?? ""}|${way.coordinates.length}\n`

				sampleChunks.push(line)
				sampleBytes += line.length
			}
		} else {
			skippedNonDrivableWays += 1
		}
	}

	const measured: MeasuredTileStats[] = []

	for (const acc of tiles.values()) {
		const nodeCount = acc.endpointKeys.size

		const estimatedRawBytes = estimateValhallaTileBytes({
			nodeCount,
			directedEdgeCount: acc.directedEdgeCount,
			accessRestrictionCount: acc.accessRestrictionCount,
			edgeInfoBytes: acc.edgeInfoBytes,
		})

		let inCorridor: boolean

		if (acc.level === 0) {
			inCorridor = boxesIntersectTile(0, acc.tileID, [corridor.level0Box])
		} else if (acc.level === 1) {
			inCorridor = boxesIntersectTile(1, acc.tileID, corridor.level1Boxes)
		} else {
			inCorridor = boxesIntersectTile(2, acc.tileID, corridor.level2Boxes)
		}

		measured.push({
			level: acc.level,
			tileID: acc.tileID,
			wayCount: acc.wayCount,
			nodeCount,
			directedEdgeCount: acc.directedEdgeCount,
			accessRestrictionCount: acc.accessRestrictionCount,
			vertexCount: acc.vertexCount,
			estimatedRawBytes,
			inCorridor,
		})
	}

	const levels: LevelSummary[] = ([0, 1, 2] as const).map((level) => {
		const allAtLevel = measured.filter((tile) => tile.level === level)
		const corridorAtLevel = allAtLevel.filter((tile) => tile.inCorridor)

		return {
			level,
			tileSizeDeg: VALHALLA_LEVEL_DEG[level],
			totalTiles: allAtLevel.length,
			corridorTiles: corridorAtLevel.length,
			totalWays: allAtLevel.reduce((s, t) => s + t.wayCount, 0),
			corridorWays: corridorAtLevel.reduce((s, t) => s + t.wayCount, 0),
			corridorDirectedEdges: corridorAtLevel.reduce((s, t) => s + t.directedEdgeCount, 0),
			corridorRawBytes: corridorAtLevel.reduce((s, t) => s + t.estimatedRawBytes, 0),
			maxSingleTileRawBytes: maxByteSize(allAtLevel),
			maxCorridorTileRawBytes: maxByteSize(corridorAtLevel),
		}
	})

	const corridorTiles = measured.filter((tile) => tile.inCorridor)
	const corridorRawBytes = corridorTiles.reduce((s, t) => s + t.estimatedRawBytes, 0)
	const largestCorridorTileBytes = maxByteSize(corridorTiles)
	const largestCorpusTileBytes = maxByteSize(measured)
	const compression = await benchmarkTileCompression(sampleChunks.join(""))
	const estimatedCorridorGzipBytes = Math.round(corridorRawBytes * compression.ratio)

	return {
		corridorName: corridor.name,
		roadMilesApprox: corridor.roadMilesApprox,
		pbfFiles,
		totalWaysScanned,
		drivableWays,
		skippedNonDrivableWays,
		levels,
		corridorTileCount: corridorTiles.length,
		corridorR2Subrequests: corridorTiles.length + 1,
		corridorRawBytes,
		corridorRawMiB: Math.round((corridorRawBytes / BYTES_PER_MIB) * 100) / 100,
		measuredGzipRatio: compression.ratio,
		estimatedCorridorGzipBytes,
		estimatedCorridorGzipMiB: Math.round((estimatedCorridorGzipBytes / BYTES_PER_MIB) * 100) / 100,
		localGunzipMedianMsPerMiB: compression.medianMsPerMiB,
		largestCorridorTileMiB: Math.round((largestCorridorTileBytes / BYTES_PER_MIB) * 100) / 100,
		largestCorpusTileMiB: Math.round((largestCorpusTileBytes / BYTES_PER_MIB) * 100) / 100,
		topCorridorTiles: corridorTiles.toSorted((a, b) => b.estimatedRawBytes - a.estimatedRawBytes).slice(0, 12),
	}
}

/**
 * Streams one or more `.osm.pbf` extracts through {@link extractOSMHighways} and analyzes corridor sizing.
 */
export async function analyzeCorridorPBFs(
	pbfPaths: readonly PathBuilderLike[],
	corridor: FreightCorridorSpec = I5_PNW_FREIGHT_CORRIDOR
): Promise<CorridorFeasibilityReport> {
	async function* allWays(): AsyncIterable<OSMHighwayWay> {
		for (const pbfPath of pbfPaths) {
			for await (const way of extractOSMHighways(pbfPath.toString())) {
				yield way
			}
		}
	}

	return analyzeCorridorWays(
		allWays(),
		corridor,
		pbfPaths.map((p) => p.toString())
	)
}
