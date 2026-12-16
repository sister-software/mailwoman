// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Typed configuration, validation, and EC2 user-data assembly for cloud `hrt` builds.
 *
 * Replaces `packages/hrt/aws/build-region.sh`.
 * Launch parameters, bucket guards, worker counts, and EC2 size checks live under Vitest.
 */

import { gzipSync } from "@mailwoman/core/fs/compression"
import { CommandError } from "@mailwoman/core/scripting/command"
import { isoSeconds } from "@mailwoman/core/utils"

import { CLOUD_BOOTSTRAP_LINES } from "#tools/tiles/cloud/bootstrap"

/**
 * Split basemap layers that a cloud `hrt` build can produce, in upload priority order.
 */
export const CLOUD_TILE_LAYERS = [
	"geography",
	"streets",
	"districts",
	"buildings",
	"buildings3d",
	"nature",
	"trees",
	"land-texture",
] as const

export type CloudTileLayer = (typeof CLOUD_TILE_LAYERS)[number]

/**
 * Building footprint modes supported by `hrt basemap-test`.
 */
export const BUILDINGS_MODES = ["full", "address-only"] as const

export type BuildingsMode = (typeof BUILDINGS_MODES)[number]

/**
 * EC2 user-data hard size limit (16 KiB) minus a small margin for CLI framing.
 */
export const MAX_EC2_USER_DATA_BYTES = 16_000

/**
 * Default private R2 bucket for built tile archives and build inputs.
 */
export const DEFAULT_TILES_BUCKET = "mailwoman-tiles"

/**
 * Number of comma-separated degrees in a bounding box (`west,south,east,north`).
 */
const BBOX_COORD_COUNT = 4

/**
 * Highest tile gzip compression level accepted by `hrt`.
 */
const MAX_GZIP_LEVEL = 9

/**
 * Upper bound on the EC2 hard shutdown timer (72 hours) to bound runaway compute spend.
 */
const MAX_CUTOFF_HOURS = 72

/**
 * Upper bound on concurrent ESA WorldCover tile workers (`r8gd.24xlarge` and below).
 */
const MAX_WORLDCOVER_JOBS = 64

/**
 * Parameters that define one cloud `hrt` build run on EC2.
 */
export interface CloudTileBuildConfig {
	/**
	 * Geofabrik area name (such as `"japan"`) or `"planet"`.
	 */
	area: string
	/**
	 * Geofabrik relative path without suffix (such as `"asia/japan"`).
	 * Unused when `area === "planet"`.
	 */
	geofabrikPath?: string
	/**
	 * Regional extract bounds (`west,south,east,north` in degrees).
	 * Unused when `area === "planet"`.
	 */
	bbox?: string
	/**
	 * Destination R2 key prefix under `tiles/`, such as `"tiles/planet-2026-12"`.
	 */
	outputPrefix: string
	/**
	 * Ordered split archives to build and upload.
	 */
	layers: readonly CloudTileLayer[]
	/**
	 * `"full"` to build MVT `buildings.pmtiles`, or `"address-only"` to skip MVT footprints.
	 */
	buildingsMode: BuildingsMode
	/**
	 * R2 key of the prebuilt arm64 `hrt` binary in `bucket`.
	 */
	hrtBinaryKey: string
	/**
	 * R2 prefix holding WOF-generated `borders.json`, `places.csv`, and `wof-wikidata.csv`.
	 */
	hrtInputsPrefix: string
	/**
	 * AWS SSM Parameter Store prefix for R2 credentials and endpoint.
	 */
	ssmPrefix: string
	/**
	 * Run `hrt commercial-analyze` over Overture Places and Buildings before tiling.
	 */
	enableCommercial: boolean
	/**
	 * Optional R2 prefix under `osm-staging/` to fuse `#3515` `hrt extract` into `streets`.
	 */
	osmStagingPrefix?: string
	/**
	 * Stream ESA WorldCover 2021 GeoTIFFs when building `nature`.
	 */
	enableWorldCover: boolean
	/**
	 * Optional R2 prefix to reuse or cache extracted WorldCover GeoParquet tiles.
	 */
	worldCoverCachePrefix?: string
	/**
	 * Concurrent ESA WorldCover extraction workers.
	 * Omit to derive from host RAM at boot.
	 */
	worldCoverJobs?: number
	/**
	 * Optional single R2 key for pre-extracted WorldCover GeoParquet.
	 */
	worldCoverKey?: string
	/**
	 * Optional R2 key for canopy treetops GeoParquet.
	 */
	treetopsKey?: string
	/**
	 * Minimum `GHS_SMOD` settlement class (`11..30`) for Option A2 streaming CHM extraction.
	 */
	chmSmodMinClass?: number
	/**
	 * Optional R2 key for a cached `GHS_SMOD` GeoTIFF used by `hrt canopy-plan`.
	 */
	chmSmodKey?: string
	/**
	 * Optional R2 prefix under `inputs/` to cache extracted CHM treetops (`qk-*.parquet`).
	 *
	 * Defaults to `inputs/chm-2020-parquet/smod-<class>` when `chmSmodMinClass` is set.
	 */
	chmCachePrefix?: string
	/**
	 * Concurrent streaming CHM quadkey workers (`1..48`).
	 */
	chmJobs?: number
	/**
	 * Optional semicolon-separated `w,s,e,n` extra bounding boxes for `hrt canopy-plan`.
	 */
	chmExtraBboxes?: string
	/**
	 * Tile gzip compression level (`0..9`).
	 */
	gzipLevel: number
	/**
	 * Hard shutdown timer in hours for host `shutdown` and EventBridge Scheduler.
	 */
	maxHours: number
	/**
	 * Destination R2 bucket.
	 * Must remain `mailwoman-tiles`.
	 */
	bucket: string
}

/**
 * Baseline defaults for a planet build on `r7gd.8xlarge` or `r8gd.16xlarge`.
 */
export const DEFAULT_PLANET_BUILD_CONFIG: CloudTileBuildConfig = {
	area: "planet",
	outputPrefix: "tiles/planet-2026-12",
	layers: CLOUD_TILE_LAYERS,
	buildingsMode: "full",
	hrtBinaryKey: "bin/hrt-linux-aarch64",
	hrtInputsPrefix: "inputs/wof-hrt",
	ssmPrefix: "/mailwoman/tile-build",
	enableCommercial: true,
	enableWorldCover: true,
	worldCoverCachePrefix: "inputs/worldcover-2021-parquet",
	gzipLevel: 6,
	maxHours: 24,
	bucket: DEFAULT_TILES_BUCKET,
}

/**
 * Computes safe ESA WorldCover worker concurrency from host memory in GiB.
 *
 * Each single-threaded `hrt nature-extract worldcover` worker peaks around `2.3–5.4 GiB` RSS.
 * A cap of one worker per `10 GiB` (bounded to `4..48`) stays under half of host RAM.
 */
export function computeWorldCoverJobs(hostRAMGiB: number, hostVCPUs?: number): number {
	const byRAM = Math.max(4, Math.min(48, Math.floor(hostRAMGiB / 10)))

	if (typeof hostVCPUs === "number" && hostVCPUs > 0) {
		return Math.max(1, Math.min(byRAM, Math.max(1, hostVCPUs - 4)))
	}

	return byRAM
}

/**
 * Returns whether the requested layers require downloading the OSM PBF archive.
 */
export function buildNeedsPBF(layers: readonly CloudTileLayer[]): boolean {
	return (
		layers.includes("geography") ||
		layers.includes("streets") ||
		layers.includes("trees") ||
		layers.includes("buildings3d")
	)
}

/**
 * Parses a comma-separated layer list and rejects unknown or duplicate names.
 */
export function parseCloudTileLayers(raw: string): CloudTileLayer[] {
	const allowed = new Set<string>(CLOUD_TILE_LAYERS)
	const seen = new Set<CloudTileLayer>()
	const result: CloudTileLayer[] = []

	for (const part of raw.split(",")) {
		const name = part.trim()

		if (!name) continue

		if (!allowed.has(name)) {
			throw new CommandError(`unknown cloud tile layer "${name}" (expected one of: ${CLOUD_TILE_LAYERS.join(", ")})`)
		}

		const layer = name as CloudTileLayer

		if (!seen.has(layer)) {
			seen.add(layer)
			result.push(layer)
		}
	}

	if (!result.length) {
		throw new CommandError("at least one cloud tile layer is required")
	}

	return result
}

/**
 * Validates all invariants before launching a paid EC2 tile-build host.
 */
export function validateCloudTileBuildConfig(config: CloudTileBuildConfig): void {
	if (config.bucket !== DEFAULT_TILES_BUCKET) {
		throw new CommandError(
			`refusing bucket "${config.bucket}": builds write only to ${DEFAULT_TILES_BUCKET} under tiles/`
		)
	}

	if (!config.outputPrefix.startsWith("tiles/") || config.outputPrefix.length <= "tiles/".length) {
		throw new CommandError(`refusing outputPrefix "${config.outputPrefix}": must start with "tiles/"`)
	}

	if (config.osmStagingPrefix?.length && !config.osmStagingPrefix.startsWith("osm-staging/")) {
		throw new CommandError(`refusing osmStagingPrefix "${config.osmStagingPrefix}": must start with "osm-staging/"`)
	}

	if (config.chmCachePrefix?.length && !config.chmCachePrefix.startsWith("inputs/")) {
		throw new CommandError(`refusing chmCachePrefix "${config.chmCachePrefix}": must start with "inputs/"`)
	}

	if (!config.layers.length) {
		throw new CommandError("layers must contain at least one layer")
	}

	if (config.area !== "planet") {
		if (!config.geofabrikPath) {
			throw new CommandError(`geofabrikPath is required when area is "${config.area}"`)
		}

		if (!config.bbox || config.bbox.split(",").length !== BBOX_COORD_COUNT) {
			throw new CommandError(`bbox (west,south,east,north) is required when area is "${config.area}"`)
		}
	}

	if (!Number.isInteger(config.gzipLevel) || config.gzipLevel < 0 || config.gzipLevel > MAX_GZIP_LEVEL) {
		throw new CommandError(`gzipLevel must be an integer in 0..${MAX_GZIP_LEVEL}, got ${config.gzipLevel}`)
	}

	if (!Number.isInteger(config.maxHours) || config.maxHours < 1 || config.maxHours > MAX_CUTOFF_HOURS) {
		throw new CommandError(`maxHours must be an integer in 1..${MAX_CUTOFF_HOURS}, got ${config.maxHours}`)
	}

	if (
		config.worldCoverJobs != null &&
		(!Number.isInteger(config.worldCoverJobs) ||
			config.worldCoverJobs < 1 ||
			config.worldCoverJobs > MAX_WORLDCOVER_JOBS)
	) {
		throw new CommandError(
			`worldCoverJobs must be an integer in 1..${MAX_WORLDCOVER_JOBS}, got ${config.worldCoverJobs}`
		)
	}
}

/**
 * Resolves the R2 cache prefix for extracted CHM treetops Parquet tiles.
 *
 * Keys the default prefix by `chmSmodMinClass` so runs with different settlement cutoffs do not mix caches.
 */
export function resolveCHMCachePrefix(
	config: Pick<CloudTileBuildConfig, "chmCachePrefix" | "chmSmodMinClass">
): string {
	if (config.chmCachePrefix?.length) {
		return config.chmCachePrefix
	}

	if (config.chmSmodMinClass != null) {
		return `inputs/chm-2020-parquet/smod-${config.chmSmodMinClass}`
	}

	return ""
}

/**
 * Computes the R2 log key written by a cloud build host for `outputPrefix` and `layers`.
 */
export function cloudBuildLogKey(outputPrefix: string, layers?: readonly CloudTileLayer[]): string {
	if (layers?.length) {
		return `${outputPrefix}-${layers.join("-")}.log`
	}

	return `${outputPrefix}.log`
}

/**
 * Formats an EventBridge Scheduler one-shot `at(...)` timestamp `maxHours` from `now`.
 */
export function formatSchedulerDeadline(now: Date, maxHours: number): string {
	const deadline = new Date(now.getTime() + maxHours * 3_600_000)

	return isoSeconds(deadline).replace(/Z$/u, "")
}

function shellQuote(value: string): string {
	return `'${value.replaceAll("'", "'\"'\"'")}'`
}

/**
 * Renders the EC2 user-data bootstrap payload from a validated {@linkcode CloudTileBuildConfig}.
 *
 * TypeScript assembly keeps parameters, bucket guards, and EC2 size checks under Vitest.
 */
export function renderCloudInitUserData(config: CloudTileBuildConfig): { raw: string; gzipped: Buffer } {
	validateCloudTileBuildConfig(config)

	const envAssignments: Array<[string, string]> = [
		["AREA", config.area],
		["GEOFABRIK_PATH", config.geofabrikPath ?? ""],
		["BBOX", config.bbox ?? ""],
		["OUTPUT_PREFIX", config.outputPrefix],
		["LAYERS", config.layers.join(",")],
		["BUILDINGS_MODE", config.buildingsMode],
		["HRT_BINARY_KEY", config.hrtBinaryKey],
		["HRT_INPUTS_PREFIX", config.hrtInputsPrefix],
		["SSM_PREFIX", config.ssmPrefix],
		["ENABLE_COMMERCIAL", config.enableCommercial ? "true" : "false"],
		["OSM_STAGING_PREFIX", config.osmStagingPrefix ?? ""],
		["ENABLE_WORLDCOVER", config.enableWorldCover ? "true" : "false"],
		["WORLDCOVER_CACHE_PREFIX", config.worldCoverCachePrefix ?? ""],
		["WORLDCOVER_JOBS", config.worldCoverJobs != null ? String(config.worldCoverJobs) : ""],
		["WORLDCOVER_KEY", config.worldCoverKey ?? ""],
		["TREETOPS_KEY", config.treetopsKey ?? ""],
		["CHM_SMOD_MIN_CLASS", config.chmSmodMinClass != null ? String(config.chmSmodMinClass) : ""],
		["CHM_SMOD_KEY", config.chmSmodKey ?? ""],
		["CHM_CACHE_PREFIX", resolveCHMCachePrefix(config)],
		["CHM_JOBS", config.chmJobs != null ? String(config.chmJobs) : ""],
		["CHM_EXTRA_BBOXES", config.chmExtraBboxes ?? ""],
		["GZIP_LEVEL", String(config.gzipLevel)],
		["MAX_HOURS", String(config.maxHours)],
		["BUCKET", config.bucket],
	]

	const headerLines = envAssignments.map(([key, value]) => `export ${key}=${shellQuote(value)}`)

	const raw = [
		"#!/usr/bin/env bash",
		"set -euo pipefail",
		"ulimit -n 65536 || true",
		...headerLines,
		"",
		...CLOUD_BOOTSTRAP_LINES,
		"",
	].join("\n")

	const gzipped = gzipSync(Buffer.from(raw, "utf8"), { level: 9 })

	if (gzipped.length >= MAX_EC2_USER_DATA_BYTES) {
		throw new CommandError(`gzipped EC2 user-data exceeds limit: ${gzipped.length} bytes >= ${MAX_EC2_USER_DATA_BYTES}`)
	}

	return { raw, gzipped }
}
