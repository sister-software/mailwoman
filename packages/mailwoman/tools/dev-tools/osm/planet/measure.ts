// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Measurement and benchmark wrapper for `hrt extract` staging runs.
 *
 *   Executes `hrt extract` under GNU `/usr/bin/time -v` to record wall-clock time,
 *   CPU time, and peak resident memory (`Maximum resident set size`), then reads
 *   `<staging-dir>/staging-manifest.json` and any optional PMTiles output to emit
 *   a structured JSON report and Markdown summary table.
 *   Unmeasured fields remain `null` rather than zero so `--from-existing`
 *   summaries never fabricate runtime numbers.
 */

import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists, readFileSize, tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { spawnProcess } from "@mailwoman/platform-node/scripting/process"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { z } from "zod"

/**
 * Canonical staging partition kinds written by `hrt extract`, in reporting order.
 */
export const STAGING_KINDS = ["address", "road", "poi", "place", "feature"] as const

/**
 * Reference `planet-latest.osm.pbf` size in bytes documented on #2972 (2026-11-05 snapshot, 89 GB).
 */
export const DEFAULT_REFERENCE_PLANET_BYTES = 89_000_000_000

/**
 * Default AWS `r7gd.8xlarge` spot hourly estimate in USD used for cost projections.
 */
export const DEFAULT_SPOT_HOURLY_USD = 1.1

/**
 * Default AWS `r7gd.8xlarge` on-demand hourly rate in USD documented on #2972.
 */
export const DEFAULT_ON_DEMAND_HOURLY_USD = 2.177

const BYTES_PER_GB = 1_000_000_000
const BYTES_PER_MB = 1_000_000
const BYTES_PER_KB = 1000
const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600
const HMS_PARTS_COUNT = 3

const PartitionStatsSchema = z.object({
	rows: z.number().int().nonnegative(),
	files: z.number().int().nonnegative(),
	bytes: z.number().int().nonnegative(),
})

const CountrySummarySchema = PartitionStatsSchema.extend({
	by_kind: z.record(z.string(), PartitionStatsSchema),
})

const PBFHeaderSchema = z.object({
	bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
	replication_timestamp: z.number().int().nullable(),
	snapshot_date: z.string().nullable(),
	replication_sequence_number: z.number().int().nullable(),
	replication_base_url: z.string().nullable(),
	writing_program: z.string().nullable(),
	source: z.string().nullable(),
})

const InputProvenanceSchema = z.object({
	filename: z.string(),
	path: z.string(),
	bytes: z.number().int().positive(),
	sha256: z.string(),
	pbf_header: PBFHeaderSchema,
})

/**
 * Schema matching `packages/hrt/crates/hrt-profile/src/extract/manifest.rs` (`staging-manifest.json`).
 */
export const StagingManifestSchema = z.object({
	schema_version: z.number().int().positive(),
	tool: z.string(),
	tool_version: z.string(),
	git_commit: z.string().nullable(),
	generated_at: z.string(),
	input: InputProvenanceSchema,
	borders: z
		.object({
			filename: z.string(),
			bytes: z.number().int().nonnegative(),
			sha256: z.string(),
		})
		.nullable(),
	options: z.object({
		flush_rows: z.number().int().positive(),
		row_group_rows: z.number().int().positive(),
		compression: z.string(),
		tiles_output: z.string().nullable(),
	}),
	pass2: z.object({
		tagged_nodes: z.number().int().nonnegative(),
		ways: z.number().int().nonnegative(),
		multipolygons: z.number().int().nonnegative(),
		skipped_missing_geometry: z.number().int().nonnegative(),
	}),
	totals: PartitionStatsSchema,
	by_kind: z.record(z.string(), PartitionStatsSchema),
	by_country: z.record(z.string(), CountrySummarySchema),
	transforms: z.array(z.string()),
})

export type StagingManifest = z.infer<typeof StagingManifestSchema>

/**
 * Resource metrics parsed from GNU `/usr/bin/time -v` output.
 */
export interface GnuTimeStats {
	wall_seconds: number | null
	user_seconds: number | null
	system_seconds: number | null
	peak_rss_bytes: number | null
	cpu_percent: number | null
	exit_status: number | null
}

/**
 * Per-kind Parquet staging summary derived from `staging-manifest.json`.
 */
export interface KindMeasurement {
	kind: string
	rows: number
	files: number
	bytes: number
	bytes_per_row: number | null
}

/**
 * Linear planet-scale projection derived from one measured extract run.
 */
export interface PlanetProjection {
	reference_planet_bytes: number
	size_scale_factor: number
	projected_wall_seconds: number | null
	projected_wall_hours: number | null
	projected_staging_bytes: number
	projected_tileset_bytes: number | null
	spot_hourly_usd: number
	on_demand_hourly_usd: number
	projected_spot_usd: number | null
	projected_on_demand_usd: number | null
	note: string
}

/**
 * Complete structured measurement record emitted by `measure.run.ts`.
 */
export interface PlanetMeasurementReport {
	mode: "measured_run" | "from_existing"
	recorded_at: string
	wall_seconds: number | null
	user_seconds: number | null
	system_seconds: number | null
	peak_rss_bytes: number | null
	cpu_percent: number | null
	input_pbf_filename: string
	input_pbf_bytes: number
	input_pbf_sha256: string
	planet_date: string | null
	git_commit: string | null
	countries_count: number
	totals: {
		rows: number
		files: number
		bytes: number
		bytes_per_row: number | null
	}
	kinds: KindMeasurement[]
	tileset_path: string | null
	tileset_bytes: number | null
	projection: PlanetProjection
}

/**
 * Hourly rate and reference-size parameters used to project planet scale and AWS compute cost.
 */
export interface ProjectionOptions {
	referencePlanetBytes?: number
	spotHourlyUSD?: number
	onDemandHourlyUSD?: number
}

/**
 * Parameters for constructing a `hrt extract` command line.
 */
export interface ExtractCommandSpec {
	hrtBin?: string
	inputPath: string
	stagingDir: string
	bordersPath?: string
	tilesPath?: string
	layers?: string
	flushRows?: number
}

/**
 * Options for summarizing an already-completed staging run.
 */
export interface MeasureFromExistingOptions extends ProjectionOptions {
	manifestOrDirPath: PathBuilderLike
	timeLogPath?: PathBuilderLike
	tilesPath?: PathBuilderLike
	recordedAt?: string
}

/**
 * Options for executing and measuring a live `hrt extract` run under `/usr/bin/time -v`.
 */
export interface RunAndMeasureOptions extends ExtractCommandSpec, ProjectionOptions {
	timeBin?: string
	cwd?: PathBuilderLike
}

function roundTwo(value: number): number {
	return Math.round(value * 100) / 100
}

function parseElapsedClock(raw: string): number | null {
	const parts = raw.trim().split(":")

	if (parts.length === 2) {
		const minutes = Number(parts[0])
		const seconds = Number(parts[1])

		if (Number.isFinite(minutes) && Number.isFinite(seconds)) {
			return roundTwo(minutes * SECONDS_PER_MINUTE + seconds)
		}

		return null
	}

	if (parts.length === HMS_PARTS_COUNT) {
		const hours = Number(parts[0])
		const minutes = Number(parts[1])
		const seconds = Number(parts[2])

		if (Number.isFinite(hours) && Number.isFinite(minutes) && Number.isFinite(seconds)) {
			return roundTwo(hours * SECONDS_PER_HOUR + minutes * SECONDS_PER_MINUTE + seconds)
		}

		return null
	}

	return null
}

/**
 * Parse wall clock, CPU times, peak resident set size, and exit status from GNU `/usr/bin/time -v` text.
 */
export function parseGnuTimeVerbose(text: string): GnuTimeStats {
	let wallSeconds: number | null = null
	let userSeconds: number | null = null
	let systemSeconds: number | null = null
	let peakRSSBytes: number | null = null
	let cpuPercent: number | null = null
	let exitStatus: number | null = null

	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim()

		if (!trimmed) continue

		const userMatch = /^User time \(seconds\):\s*([0-9.]+)$/.exec(trimmed)

		if (userMatch) {
			userSeconds = roundTwo(Number(userMatch[1]))

			continue
		}

		const sysMatch = /^System time \(seconds\):\s*([0-9.]+)$/.exec(trimmed)

		if (sysMatch) {
			systemSeconds = roundTwo(Number(sysMatch[1]))

			continue
		}

		const cpuMatch = /^Percent of CPU this job got:\s*(\d+)%$/.exec(trimmed)

		if (cpuMatch) {
			cpuPercent = Number(cpuMatch[1])

			continue
		}

		const wallMatch = /^Elapsed \(wall clock\) time \(h:mm:ss or m:ss\):\s*([0-9:.]+)$/.exec(trimmed)

		if (wallMatch) {
			wallSeconds = parseElapsedClock(wallMatch[1]!)

			continue
		}

		const rssMatch = /^Maximum resident set size \(kbytes\):\s*(\d+)$/.exec(trimmed)

		if (rssMatch) {
			peakRSSBytes = Number(rssMatch[1]) * 1024

			continue
		}

		const exitMatch = /^Exit status:\s*(\d+)$/.exec(trimmed)

		if (exitMatch) {
			exitStatus = Number(exitMatch[1])
		}
	}

	return {
		wall_seconds: wallSeconds,
		user_seconds: userSeconds,
		system_seconds: systemSeconds,
		peak_rss_bytes: peakRSSBytes,
		cpu_percent: cpuPercent,
		exit_status: exitStatus,
	}
}

/**
 * Build the executable and argument vector for invoking `hrt extract`.
 */
export function buildExtractCommand(spec: ExtractCommandSpec): { executable: string; args: string[] } {
	const extractArgs = ["extract", spec.inputPath, spec.stagingDir]

	if (spec.bordersPath) {
		extractArgs.push(`borders=${spec.bordersPath}`)
	}

	if (spec.flushRows != null) {
		if (!Number.isInteger(spec.flushRows) || spec.flushRows < 1) {
			throw new RangeError(`flushRows must be a positive integer, got ${spec.flushRows}`)
		}

		extractArgs.push(`flush-rows=${spec.flushRows}`)
	}

	if (spec.tilesPath) {
		extractArgs.push(`tiles=${spec.tilesPath}`)
	}

	if (spec.layers) {
		extractArgs.push(`layer=${spec.layers}`)
	}

	if (spec.hrtBin) {
		return { executable: spec.hrtBin, args: extractArgs }
	}

	return {
		executable: "cargo",
		args: ["run", "--release", "-p", "hrt-cli", "--", ...extractArgs],
	}
}

/**
 * Read and validate a `staging-manifest.json` file or directory containing one.
 */
export async function readStagingManifest(manifestOrDirPath: PathBuilderLike): Promise<StagingManifest> {
	const rawPath = manifestOrDirPath.toString()
	const stats = await tryStat(rawPath)

	if (!stats) {
		throw new Error(`staging manifest path does not exist: ${rawPath}`)
	}

	const target = stats.isDirectory() ? PathBuilder.from(rawPath)("staging-manifest.json").toString() : rawPath
	const parsed = await readLocalJSONFile<unknown>(target)

	return StagingManifestSchema.parse(parsed)
}

/**
 * Assemble a complete {@link PlanetMeasurementReport} from a validated manifest
 * and optional timing/tileset data.
 */
export function buildPlanetMeasurement(params: {
	mode: PlanetMeasurementReport["mode"]
	manifest: StagingManifest
	time?: GnuTimeStats | null
	tilesetPath?: string | null
	tilesetBytes?: number | null
	projection?: ProjectionOptions
	recordedAt?: string
}): PlanetMeasurementReport {
	const { manifest } = params
	const time = params.time ?? null
	const referencePlanetBytes = params.projection?.referencePlanetBytes ?? DEFAULT_REFERENCE_PLANET_BYTES
	const spotHourlyUSD = params.projection?.spotHourlyUSD ?? DEFAULT_SPOT_HOURLY_USD
	const onDemandHourlyUSD = params.projection?.onDemandHourlyUSD ?? DEFAULT_ON_DEMAND_HOURLY_USD

	const orderedKinds: string[] = []

	for (const kind of STAGING_KINDS) {
		if (kind in manifest.by_kind) {
			orderedKinds.push(kind)
		}
	}

	for (const kind of Object.keys(manifest.by_kind).toSorted()) {
		if (!orderedKinds.includes(kind)) {
			orderedKinds.push(kind)
		}
	}

	const kinds: KindMeasurement[] = orderedKinds.map((kind) => {
		const stats = manifest.by_kind[kind]!

		return {
			kind,
			rows: stats.rows,
			files: stats.files,
			bytes: stats.bytes,
			bytes_per_row: stats.rows > 0 ? roundTwo(stats.bytes / stats.rows) : null,
		}
	})

	const scaleFactor = referencePlanetBytes / manifest.input.bytes
	const wallSeconds = time?.wall_seconds ?? null
	const projectedWallSeconds = wallSeconds != null ? roundTwo(wallSeconds * scaleFactor) : null
	const projectedWallHours = projectedWallSeconds != null ? roundTwo(projectedWallSeconds / 3600) : null
	const projectedStagingBytes = Math.round(manifest.totals.bytes * scaleFactor)
	const tilesetBytes = params.tilesetBytes ?? null
	const projectedTilesetBytes = tilesetBytes != null ? Math.round(tilesetBytes * scaleFactor) : null

	const isFullPlanet = manifest.input.bytes >= referencePlanetBytes * 0.5

	const note = isFullPlanet
		? "Measured directly on a planet-scale input; scale factor reflects ratio against the 89 GB reference."
		: "Linear PBF-size projection from a regional extract; actual planet runtime and RAM must be confirmed on the AWS r7gd.8xlarge pass."

	return {
		mode: params.mode,
		recorded_at: params.recordedAt ?? new Date().toISOString(),
		wall_seconds: wallSeconds,
		user_seconds: time?.user_seconds ?? null,
		system_seconds: time?.system_seconds ?? null,
		peak_rss_bytes: time?.peak_rss_bytes ?? null,
		cpu_percent: time?.cpu_percent ?? null,
		input_pbf_filename: manifest.input.filename,
		input_pbf_bytes: manifest.input.bytes,
		input_pbf_sha256: manifest.input.sha256,
		planet_date: manifest.input.pbf_header.snapshot_date,
		git_commit: manifest.git_commit,
		countries_count: Object.keys(manifest.by_country).length,
		totals: {
			rows: manifest.totals.rows,
			files: manifest.totals.files,
			bytes: manifest.totals.bytes,
			bytes_per_row: manifest.totals.rows > 0 ? roundTwo(manifest.totals.bytes / manifest.totals.rows) : null,
		},
		kinds,
		tileset_path: params.tilesetPath ?? manifest.options.tiles_output ?? null,
		tileset_bytes: tilesetBytes,
		projection: {
			reference_planet_bytes: referencePlanetBytes,
			size_scale_factor: roundTwo(scaleFactor),
			projected_wall_seconds: projectedWallSeconds,
			projected_wall_hours: projectedWallHours,
			projected_staging_bytes: projectedStagingBytes,
			projected_tileset_bytes: projectedTilesetBytes,
			spot_hourly_usd: spotHourlyUSD,
			on_demand_hourly_usd: onDemandHourlyUSD,
			projected_spot_usd: projectedWallHours != null ? roundTwo(projectedWallHours * spotHourlyUSD) : null,
			projected_on_demand_usd: projectedWallHours != null ? roundTwo(projectedWallHours * onDemandHourlyUSD) : null,
			note,
		},
	}
}

/**
 * Summarize an already-completed `hrt extract` staging directory without re-running `hrt`.
 */
export async function measureFromExisting(options: MeasureFromExistingOptions): Promise<PlanetMeasurementReport> {
	const manifest = await readStagingManifest(options.manifestOrDirPath)
	const time = options.timeLogPath ? parseGnuTimeVerbose(await readLocalTextFile(options.timeLogPath)) : null
	const tilesPath = options.tilesPath?.toString() ?? manifest.options.tiles_output ?? null
	const tilesBytes = tilesPath && (await pathExists(tilesPath)) ? await readFileSize(tilesPath) : null

	return buildPlanetMeasurement({
		mode: "from_existing",
		manifest,
		time,
		tilesetPath: tilesPath,
		tilesetBytes: tilesBytes,
		projection: options,
		recordedAt: options.recordedAt,
	})
}

/**
 * Execute `hrt extract` under GNU `/usr/bin/time -v`, stream live progress,
 * and return its measurement report.
 */
export async function runAndMeasureExtract(options: RunAndMeasureOptions): Promise<PlanetMeasurementReport> {
	const { executable, args } = buildExtractCommand(options)
	const timeBin = options.timeBin ?? "/usr/bin/time"

	await using scratch = await temporaryDirectory("hrt-planet-measure-")
	const timeLogPath = scratch.path("time-verbose.txt").toString()

	const startedAt = performance.now()

	const exitCode = await new Promise<number>((resolve, reject) => {
		const child = spawnProcess(timeBin, ["-v", "-o", timeLogPath, executable, ...args], {
			cwd: options.cwd,
			stdio: "inherit",
		})

		child.on("error", reject)

		child.on("close", (code, signal) => {
			if (signal) {
				reject(new Error(`hrt extract terminated by signal ${signal}`))

				return
			}

			resolve(code ?? 1)
		})
	})

	const fallbackWall = roundTwo((performance.now() - startedAt) / 1000)

	if (exitCode !== 0) {
		throw new Error(`hrt extract exited with code ${exitCode}`)
	}

	const timeStats = (await pathExists(timeLogPath))
		? parseGnuTimeVerbose(await readLocalTextFile(timeLogPath))
		: {
				wall_seconds: fallbackWall,
				user_seconds: null,
				system_seconds: null,
				peak_rss_bytes: null,
				cpu_percent: null,
				exit_status: exitCode,
			}

	const mergedTime: GnuTimeStats = {
		...timeStats,
		wall_seconds: timeStats.wall_seconds ?? fallbackWall,
	}

	const manifest = await readStagingManifest(options.stagingDir)
	const tilesPath = options.tilesPath ?? manifest.options.tiles_output ?? null
	const tilesBytes = tilesPath && (await pathExists(tilesPath)) ? await readFileSize(tilesPath) : null

	return buildPlanetMeasurement({
		mode: "measured_run",
		manifest,
		time: mergedTime,
		tilesetPath: tilesPath,
		tilesetBytes: tilesBytes,
		projection: options,
	})
}

function formatBytesHuman(bytes: number | null): string {
	if (bytes == null) return "unmeasured"

	if (bytes >= BYTES_PER_GB) {
		return `${(bytes / BYTES_PER_GB).toFixed(2)} GB (${bytes.toLocaleString("en-US")} B)`
	}

	if (bytes >= BYTES_PER_MB) {
		return `${(bytes / BYTES_PER_MB).toFixed(2)} MB (${bytes.toLocaleString("en-US")} B)`
	}

	if (bytes >= BYTES_PER_KB) {
		return `${(bytes / BYTES_PER_KB).toFixed(2)} KB (${bytes.toLocaleString("en-US")} B)`
	}

	return `${bytes} B`
}

function formatDurationSeconds(seconds: number | null): string {
	if (seconds == null) return "unmeasured"

	if (seconds < SECONDS_PER_MINUTE) return `${seconds.toFixed(2)} s`

	const hours = Math.floor(seconds / SECONDS_PER_HOUR)
	const minutes = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)
	const rem = (seconds % SECONDS_PER_MINUTE).toFixed(1)

	return hours > 0
		? `${hours}h ${minutes}m ${rem}s (${seconds.toFixed(2)} s)`
		: `${minutes}m ${rem}s (${seconds.toFixed(2)} s)`
}

/**
 * Render a Markdown measurement report suitable for pasting into issue #2972 or the runbook.
 */
export function formatPlanetMeasurementMarkdown(report: PlanetMeasurementReport): string {
	const lines: string[] = [
		`### hrt extract measurement (${report.input_pbf_filename})`,
		"",
		"| Metric | Value |",
		"| --- | --- |",
		`| Mode | \`${report.mode}\` |`,
		`| Input PBF | \`${report.input_pbf_filename}\` (${formatBytesHuman(report.input_pbf_bytes)}) |`,
		`| Input SHA-256 | \`${report.input_pbf_sha256}\` |`,
		`| Snapshot date | ${report.planet_date ? `\`${report.planet_date}\`` : "unknown"} |`,
		`| Git commit | ${report.git_commit ? `\`${report.git_commit}\`` : "unknown"} |`,
		`| Wall clock | ${formatDurationSeconds(report.wall_seconds)} |`,
		`| Peak RSS (VmHWM) | ${formatBytesHuman(report.peak_rss_bytes)} |`,
		`| Staging total | ${report.totals.rows.toLocaleString("en-US")} rows, ${report.totals.files.toLocaleString("en-US")} files, ${formatBytesHuman(report.totals.bytes)} |`,
		`| Countries | ${report.countries_count} |`,
		`| Tileset bytes | ${report.tileset_path ? formatBytesHuman(report.tileset_bytes) : "not built"} |`,
		"",
		"| Kind | Rows | Files | Parquet bytes | Bytes / row |",
		"| --- | ---: | ---: | ---: | ---: |",
	]

	for (const kind of report.kinds) {
		lines.push(
			`| \`${kind.kind}\` | ${kind.rows.toLocaleString("en-US")} | ${kind.files.toLocaleString("en-US")} | ${kind.bytes.toLocaleString("en-US")} | ${kind.bytes_per_row != null ? kind.bytes_per_row.toFixed(2) : "—"} |`
		)
	}

	lines.push(
		`| **Total** | **${report.totals.rows.toLocaleString("en-US")}** | **${report.totals.files.toLocaleString("en-US")}** | **${report.totals.bytes.toLocaleString("en-US")}** | **${report.totals.bytes_per_row != null ? report.totals.bytes_per_row.toFixed(2) : "—"}** |`,
		"",
		"| Planet projection (89 GB reference) | Value |",
		"| --- | --- |",
		`| Size scale factor | ${report.projection.size_scale_factor.toLocaleString("en-US")}× |`,
		`| Projected staging Parquet | ${formatBytesHuman(report.projection.projected_staging_bytes)} |`,
		`| Projected wall time | ${report.projection.projected_wall_hours != null ? `${report.projection.projected_wall_hours.toFixed(2)} h` : "unmeasured"} |`,
		`| Estimated r7gd.8xlarge spot ($${report.projection.spot_hourly_usd.toFixed(2)}/h) | ${report.projection.projected_spot_usd != null ? `$${report.projection.projected_spot_usd.toFixed(2)}` : "unmeasured"} |`,
		`| Estimated r7gd.8xlarge on-demand ($${report.projection.on_demand_hourly_usd.toFixed(3)}/h) | ${report.projection.projected_on_demand_usd != null ? `$${report.projection.projected_on_demand_usd.toFixed(2)}` : "unmeasured"} |`,
		"",
		`> ${report.projection.note}`
	)

	return lines.join("\n")
}
