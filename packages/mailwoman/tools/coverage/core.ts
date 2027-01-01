// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds the global H3 "fog of war" address-coverage PMTiles v3 archive through `hrt coverage`.
 *
 *   Each cell stores `fog = 1 − coverage` in [0, 1] (0 clear, 1 gray) alongside
 *   `fog_opt = fog ** optimisticGamma` for Earth's optimistic toggle.
 *   `hrt coverage` scans every serving SQLite rooftop, street, interpolation,
 *   postcode, and salience database in parallel Rust and tiles directly to PMTiles
 *   v3 without DuckDB, intermediate NDJSON, or `tippecanoe`.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { runProcess } from "@mailwoman/platform-node/scripting/process"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { dirname } from "path-ts"

export interface CoverageBuildOptions {
	/**
	 * Root data directory holding `db/addresses/`, `db/address-points/`, `db/streets/`,
	 * `db/interpolation/`, `db/ban/`, and `db/wof/`.
	 */
	dataRoot: string
	/**
	 * Finest H3 resolution (the fog floor). 9 ≈ 174 m (street/block).
	 */
	fineRes: number
	/**
	 * Parent H3 resolution whose occupied cells expand to fine-resolution children (7 ≈ 1.2 km, 49 children).
	 */
	haloRes: number
	/**
	 * Coarser H3 resolutions for lower zoom bands, finest-excluded (for example `[7, 5]`).
	 */
	rollup: number[]
	/**
	 * H3 resolution for global postcode coverage and uncovered-civilization holes (6 ≈ 3.2 km).
	 */
	domainRes: number
	/**
	 * Address-point count at or above which a fine cell clears completely.
	 */
	saturation: number
	/**
	 * Street or segment count at or above which the street signal saturates.
	 */
	satSeg: number
	/**
	 * Weight (< 1) of the street-level signal relative to rooftop address points.
	 */
	interpWeight: number
	optimisticGamma: number
	/**
	 * Include permissive street-network tables from `db/streets/index.json`.
	 */
	includeStreets: boolean
	/**
	 * Include interpolation segments from `db/interpolation/`.
	 */
	includeInterp: boolean
	/**
	 * Include the global uncovered-civilization holes layer (postcode coverage against WOF salience).
	 */
	includePostcodeHoles: boolean
	/**
	 * Optional explicit path to `candidate.db` supplying global postcode coverage.
	 */
	candidateDB?: string | null
	/**
	 * Optional path to `admin-global-priority-importance-*.db` for fallback salience.
	 */
	importanceDB?: string | null
	/**
	 * Optional explicit path to the EU JRC GHSL `GHS_SMOD` GeoTIFF supplying global 1 km settlement classes.
	 */
	ghslSMOD?: string | null
	/**
	 * Coverage a postcode cell contributes (<= 1) toward clearing a salience hole.
	 */
	postcodeCeiling: number
	/**
	 * Minimum place importance (in [0, 1]) flagged as settled in the fallback holes layer.
	 */
	salienceFloor: number
	/**
	 * Highest zoom baked.
	 * MapLibre overzooms above it.
	 */
	tileMaxZoom: number
	out: string
	/**
	 * Optional split ceiling PMTiles path (`maxzoom: 9`, admin polygons + disjoint GHSL settlement cells).
	 */
	ceilingOut?: string | null
	/**
	 * Explicit path to the `hrt` binary, defaulting to `<repo>/target/release/hrt`
	 * when built or `hrt` on PATH.
	 */
	hrt?: string
}

export type CoverageProgress = (stage: string, message: string) => void

export interface CoverageBuildResult {
	out: string
	ceilingOut: string | null
	pointDBs: number
	streetDBs: number
	admin0Polygons: number
	admin1Polygons: number
	fineOccupiedCells: number
	fineEmittedCells: number
	postcodeCells: number
	holeCells: number
	features: number
	tiles: number
	pmtilesBytes: number
	ceilingFeatures: number
	ceilingTiles: number
	ceilingBytes: number
}

interface HRTCoverageJSON {
	out: string
	ceiling_out?: string | null
	point_dbs: number
	street_dbs: number
	admin0_polygons: number
	admin1_polygons: number
	fine_occupied_cells: number
	fine_emitted_cells: number
	postcode_cells: number
	hole_cells: number
	features: number
	tiles: number
	bytes: number
	ceiling_features?: number
	ceiling_tiles?: number
	ceiling_bytes?: number
}

/**
 * Resolves the `hrt` executable: an explicit override, the repository's release
 * build under `target/release/hrt`, or `hrt` on `PATH`.
 */
export async function resolveHRTBinary(override?: string): Promise<string> {
	if (override) return override

	const localRelease = repoRootPath("target", "release", "hrt").toString()

	if (await pathExists(localRelease)) return localRelease

	return "hrt"
}

/**
 * Builds the global H3 address-coverage PMTiles v3 archive via `hrt coverage`.
 */
export async function buildCoverageTiles(
	opts: CoverageBuildOptions,
	onProgress: CoverageProgress = () => {}
): Promise<CoverageBuildResult> {
	const hrtBin = await resolveHRTBinary(opts.hrt)

	await makeDirectories(dirname(opts.out))

	if (opts.ceilingOut) {
		await makeDirectories(dirname(opts.ceilingOut))
	}

	const args = [
		"coverage",
		opts.out,
		`data-root=${opts.dataRoot}`,
		`fine-res=${opts.fineRes}`,
		`halo-res=${opts.haloRes}`,
		`domain-res=${opts.domainRes}`,
		`max-zoom=${opts.tileMaxZoom}`,
		`saturation=${opts.saturation}`,
		`sat-seg=${opts.satSeg}`,
		`interp-weight=${opts.interpWeight}`,
		`optimistic-gamma=${opts.optimisticGamma}`,
		`postcode-ceiling=${opts.postcodeCeiling}`,
		`salience-floor=${opts.salienceFloor}`,
	]

	if (opts.ceilingOut) {
		args.push(`ceiling-out=${opts.ceilingOut}`)
	}

	if (opts.rollup.length) {
		args.push(`rollup=${opts.rollup.join(",")}`)
	}

	if (!opts.includeStreets) {
		args.push("no-streets")
	}

	if (!opts.includeInterp) {
		args.push("no-interp")
	}

	if (!opts.includePostcodeHoles) {
		args.push("no-postcode")
	}

	if (opts.candidateDB) {
		args.push(`candidate=${opts.candidateDB}`)
	}

	if (opts.ghslSMOD) {
		args.push(`ghsl=${opts.ghslSMOD}`)
	}

	if (opts.importanceDB) {
		args.push(`importance=${opts.importanceDB}`)
	}

	onProgress("hrt", opts.ceilingOut ? `${hrtBin} coverage → ${opts.ceilingOut} + ${opts.out}` : `${hrtBin} coverage → ${opts.out}`)

	const run = await runProcess(hrtBin, args, { reject: false })

	if (run.exitCode !== 0) {
		throw new Error(`hrt coverage exited ${run.exitCode}: ${run.stderr.slice(-600)}`)
	}

	const summaryLine = run.stdout
		.trim()
		.split(/\r?\n/u)
		.findLast((line) => line.startsWith("{"))

	if (!summaryLine) {
		throw new Error(`hrt coverage returned no JSON summary on stdout: ${run.stdout.slice(-300)}`)
	}

	const parsed = parseJSONStrict<HRTCoverageJSON>(summaryLine)

	return {
		out: parsed.out,
		ceilingOut: parsed.ceiling_out ?? null,
		pointDBs: parsed.point_dbs,
		streetDBs: parsed.street_dbs,
		admin0Polygons: parsed.admin0_polygons,
		admin1Polygons: parsed.admin1_polygons,
		fineOccupiedCells: parsed.fine_occupied_cells,
		fineEmittedCells: parsed.fine_emitted_cells,
		postcodeCells: parsed.postcode_cells,
		holeCells: parsed.hole_cells,
		features: parsed.features,
		tiles: parsed.tiles,
		pmtilesBytes: parsed.bytes,
		ceilingFeatures: parsed.ceiling_features ?? 0,
		ceilingTiles: parsed.ceiling_tiles ?? 0,
		ceilingBytes: parsed.ceiling_bytes ?? 0,
	}
}
