// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stripANSI } from "@mailwoman/core/strings/terminal"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { scriptEntryPath } from "@mailwoman/platform-node/scripting/arguments"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { spawnProcessSync } from "@mailwoman/platform-node/scripting/process"
import { interpolationDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { type ClockLike, systemClock } from "@mailwoman/sdk/async/clock"
import { streamToDisk } from "@mailwoman/transport/stream-to-disk"
import { basename, dirname, PathBuilder, resolvePath, resolvePathBuilder, type PathBuilderLike } from "path-ts"
import { TextSpliterator } from "spliterator"
import { Globerator } from "spliterator/node/fs"

import {
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	positiveInteger,
	splitUSStateCodes,
	useCommandTask,
} from "#cli-kit"

/**
 * HTTP status indicating rate limiting from census.gov.
 */
const HTTP_TOO_MANY_REQUESTS = 429

/**
 * Default parallel transfer limit for TIGER EDGES downloads.
 *
 * At 12 concurrent requests census.gov answered HTTP 429 for 2,911 of 3,144 counties.
 * At 2 concurrent requests all 3,144 counties downloaded with zero failures.
 */
const DEFAULT_CONCURRENCY = 2

/**
 * Default retry budget for one TIGER EDGES archive transfer, including the initial request.
 */
const TIGER_DOWNLOAD_MAX_ATTEMPTS = 5

/**
 * Base delay in milliseconds for exponential backoff when census.gov omits `Retry-After`.
 */
const TIGER_DOWNLOAD_BASE_DELAY_MS = 2000

/**
 * The number of failed GEOIDs printed before the list is truncated.
 */
const MAX_LISTED_FAILURES = 20

/**
 * The command specification for `mailwoman situs interpolation`.
 *
 * The command downloads TIGER EDGES county archives, starting with the most populous counties.
 * It then runs `situs interpolation-database` once per state.
 *
 * It skips counties that are already unpacked and state databases that already exist
 * unless `--force` is set.
 */
export const spec = {
	name: "interpolation",
	description: "Download TIGER EDGES and build interpolation databases",
	options: {
		"edges-dir": {
			type: "string",
			description: "TIGER download directory. Defaults to census/tiger<year>-edges under the data root for --release",
		},
		"out-dir": { type: "string", description: "Database output directory" },
		release: { type: "string", default: "TIGER2023", description: "TIGER vintage" },
		states: { type: "string", description: "Comma-separated states" },
		"top-counties": { type: "number", validate: positiveInteger, description: "Most-populated county limit" },
		concurrency: {
			type: "number",
			default: DEFAULT_CONCURRENCY,
			validate: positiveInteger,
			description: "Parallel downloads",
		},
		force: { type: "boolean", default: false, description: "Rebuild existing databases" },
		"download-only": { type: "boolean", default: false, description: "Only download and unpack" },
		"build-only": { type: "boolean", default: false, description: "Only build existing downloads" },
	},
} as const satisfies CommandSpec

/**
 * The cached county-population ranking.
 */
const RANKED_FILE = resolvePackagePath("mailwoman", "data", "county-population-ranked.json")

/**
 * The entry script of the running CLI.
 * The command re-invokes it for each state build.
 */
const CLI_ENTRY = scriptEntryPath()

interface CountyRecord {
	stateFips: string
	countyFips: string
	geoid: string
	name: string
	pop2023: number
}

/**
 * Fetches the Census population estimates and returns the counties sorted by descending population.
 */
async function fetchAndBuildRanking(): Promise<CountyRecord[]> {
	console.error("Fetching Census Population Estimates CSV (co-est2023-alldata.csv)…")

	const url =
		"https://www2.census.gov/programs-surveys/popest/datasets/2020-2023/counties/totals/co-est2023-alldata.csv"

	const csv = await fetchText(url)
	const lines = TextSpliterator.from(csv).toArray()
	const header = lines[0]!.split(",")
	const idx = (col: string) => header.indexOf(col)
	const iSumlev = idx("SUMLEV")
	const iState = idx("STATE")
	const iCounty = idx("COUNTY")
	const iName = idx("CTYNAME")
	const iPop = idx("POPESTIMATE2023")

	const records: CountyRecord[] = []

	for (let i = 1; i < lines.length; i++) {
		const line = lines[i]!.trim()

		if (!line) continue
		const cols = line.split(",")

		// Summary level 050 marks a county row.
		if (cols[iSumlev] !== "050") continue
		const stateFips = cols[iState]!.padStart(2, "0")
		const countyFips = cols[iCounty]!.padStart(3, "0")
		const geoid = stateFips + countyFips
		const name = cols[iName] ?? ""
		const pop2023 = Number(cols[iPop]) || 0
		records.push({ stateFips, countyFips, geoid, name, pop2023 })
	}

	records.sort((a, b) => b.pop2023 - a.pop2023)

	return records
}

/**
 * Reads the cached county ranking.
 * Fetches and caches it when the file is missing.
 */
async function loadRankedCounties(): Promise<CountyRecord[]> {
	if (await pathExists(RANKED_FILE)) {
		return readLocalJSONFile<CountyRecord[]>(RANKED_FILE)
	}

	const records = await fetchAndBuildRanking()
	await makeDirectories(dirname(RANKED_FILE))
	await writeLocalJSONFile(records, RANKED_FILE)

	console.error(`Saved county ranking → ${RANKED_FILE} (${records.length} counties)`)

	return records
}

async function fetchText(url: string): Promise<string> {
	const response = await fetch(url, { redirect: "follow" })

	if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)

	return response.text()
}

/**
 * Options for {@linkcode downloadFile}.
 */
export interface DownloadFileOptions {
	maxAttempts?: number
	baseDelayMs?: number
	maxDelayMs?: number
	clock?: ClockLike
	random?: () => number
	onRateLimit?: (delayMs: number) => void
	log?: (message: string) => void
}

/**
 * Downloads a URL to a file, retrying HTTP 429, 408, 5xx, and transport errors.
 *
 * Honors `Retry-After` (delta-seconds or HTTP-date) when present.
 * Falls back to bounded exponential backoff with equal jitter when absent.
 */
export async function downloadFile(
	url: string,
	dest: PathBuilderLike,
	options: DownloadFileOptions = {}
): Promise<void> {
	const log = options.log ?? console.error

	await streamToDisk({
		url,
		destination: dest,
		context: "situs interpolation",
		retry: {
			maxAttempts: options.maxAttempts ?? TIGER_DOWNLOAD_MAX_ATTEMPTS,
			baseDelayMs: options.baseDelayMs ?? TIGER_DOWNLOAD_BASE_DELAY_MS,
			...(options.maxDelayMs != null ? { maxDelayMs: options.maxDelayMs } : {}),
		},
		...(options.clock ? { clock: options.clock } : {}),
		...(options.random ? { random: options.random } : {}),
		onRetry: ({ attempt, maxAttempts, delayMs, status, error }) => {
			const message = error instanceof Error ? error.message : String(error)

			if (status === HTTP_TOO_MANY_REQUESTS) {
				options.onRateLimit?.(delayMs)
			}

			log(`  [retry ${attempt}/${maxAttempts}] ${basename(dest)}: ${message} — waiting ${delayMs}ms`)
		},
	})
}

/**
 * The shapefile members that DuckDB needs from a TIGER EDGES archive.
 */
const SHAPEFILE_MEMBERS = /\.(?:shp|dbf|prj|shx)$/i

/**
 * Unpacks the shapefile members of an archive into a flat directory, overwriting existing files.
 */
async function extractEdgesZip(zipPath: PathBuilderLike, destDir: PathBuilderLike): Promise<void> {
	const { extractZipEntries } = await import("@mailwoman/platform-node/fs/zip")

	await extractZipEntries(zipPath, destDir, { selector: SHAPEFILE_MEMBERS, flatten: true })
}

export interface DownloadTask {
	geoid: string
	zipURL: string
	zipPath: PathBuilder
}

/**
 * Options for {@linkcode downloadParallel}.
 */
export interface DownloadParallelOptions extends DownloadFileOptions {
	extract?: (zipPath: PathBuilderLike, destDir: PathBuilderLike) => Promise<void>
}

/**
 * Downloads and unpacks county archives with at most `concurrency` transfers in flight.
 *
 * When any worker receives HTTP 429, every worker waits until that host cooldown expires
 * before starting the next county transfer.
 */
export async function downloadParallel(
	tasks: DownloadTask[],
	concurrency: number,
	edgesDir: PathBuilder,
	vintage: number,
	options: DownloadParallelOptions = {}
): Promise<{ downloaded: number; skipped: number; failed: string[] }> {
	const clock = options.clock ?? systemClock
	const extract = options.extract ?? extractEdgesZip
	const log = options.log ?? console.error
	let downloaded = 0
	let skipped = 0
	const failed: string[] = []
	let idx = 0
	let hostCooldownUntil = 0

	const recordRateLimit = (delayMs: number) => {
		const deadline = clock.now() + delayMs

		if (deadline > hostCooldownUntil) {
			hostCooldownUntil = deadline
		}

		options.onRateLimit?.(delayMs)
	}

	const waitForHostCooldown = async () => {
		for (;;) {
			const remaining = hostCooldownUntil - clock.now()

			if (remaining <= 0) return

			await clock.sleep(remaining)
		}
	}

	async function worker() {
		while (idx < tasks.length) {
			const task = tasks[idx++]!
			const shpBase = `tl_${vintage}_${task.geoid}_edges.shp`
			const shpPath = edgesDir(shpBase)

			if (await pathExists(shpPath)) {
				skipped++

				continue
			}

			// An archive without its shapefile is left from an interrupted run, so it only needs unpacking.
			if (await pathExists(task.zipPath)) {
				try {
					await extract(task.zipPath, edgesDir)

					skipped++

					continue
				} catch (error) {
					log(`  [warn] re-extract failed for ${task.geoid}: ${error instanceof Error ? error.message : error}`)
				}
			}

			try {
				await waitForHostCooldown()

				await downloadFile(task.zipURL, task.zipPath, {
					...options,
					clock,
					log,
					onRateLimit: recordRateLimit,
				})

				await extract(task.zipPath, edgesDir)

				downloaded++
			} catch (error) {
				log(`  [fail] ${task.geoid}: ${error instanceof Error ? error.message : error}`)

				failed.push(task.geoid)
			}
		}
	}

	await Promise.all(Array.from({ length: concurrency }, worker))

	return { downloaded, skipped, failed }
}

interface DatabaseBuildResult {
	wallMs: number
	segments: number
	counties: number
	failed?: boolean
}

/**
 * Builds one state's interpolation database in a child process.
 *
 * @returns The wall-clock time and the counts parsed from the child's output, or `null`
 * when the database already exists and `force` is false.
 * A failed child returns zero counts.
 */
async function buildStateDatabase(
	stateAbbr: string,
	edgesDir: PathBuilderLike,
	outDir: PathBuilderLike,
	release: string,
	force: boolean
): Promise<DatabaseBuildResult | null> {
	const outDB = resolvePathBuilder(outDir, `interpolation-us-${stateAbbr.toLowerCase()}.db`)

	if ((await pathExists(outDB)) && !force) {
		console.error(`  [skip] ${stateAbbr}: database already exists at ${outDB} (--force to rebuild)`)

		return null
	}

	await makeDirectories(outDir)
	const t0 = Date.now()

	const result = spawnProcessSync(
		process.execPath,
		[
			CLI_ENTRY,
			"situs",
			"interpolation-database",
			"--state",
			stateAbbr,
			"--edges-dir",
			resolvePath(edgesDir),
			"--release",
			release,
			"--out",
			outDB,
		],
		{
			stdio: ["ignore", "pipe", "pipe"],
			encoding: "utf8",
		}
	)

	const wallMs = Date.now() - t0

	if (result.status !== 0) {
		console.error(`  [fail] ${stateAbbr}: situs interpolation-database exited ${result.status}`)

		const detail = [stripANSI(result.stdout ?? "").trim(), stripANSI(result.stderr ?? "").trim()]
			.filter((line) => line.length > 0)
			.join("\n")

		if (detail) {
			console.error(detail)
		}

		return { wallMs, segments: 0, counties: 0, failed: true }
	}

	// The segment count appears on stdout and the county count on stderr.
	// The patterns have no line anchors because the summary lines include a render prefix.
	const stdout = stripANSI(result.stdout ?? "")
	const stderr = stripANSI(result.stderr ?? "")
	const combined = `${stdout}\n${stderr}`
	const segMatch = combined.match(/(\d+) segment-sides/)
	const segments = segMatch ? Number(segMatch[1]) : 0
	const countyMatch = combined.match(/(\d+) county shapefiles/)
	const counties = countyMatch ? Number(countyMatch[1]) : 0

	for (const line of TextSpliterator.from(stdout.trim())) {
		if (line) {
			console.error(`  [${stateAbbr}] ${line}`)
		}
	}

	if (stderr.trim()) {
		for (const line of TextSpliterator.from(stderr.trim())) {
			if (line) {
				console.error(`  [${stateAbbr}:stderr] ${line}`)
			}
		}
	}

	return { wallMs, segments, counties }
}

interface StateResult {
	state: string
	counties: number
	segments: number
	wallMs: number
	skipped?: boolean
	failed?: boolean
}

const SitusInterpolation: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const { FIPSStateCode, parseTIGERRelease } = await import("@mailwoman/tiger")
		const STATE_FIPS: Readonly<Record<string, string>> = FIPSStateCode
		const RELEASE = options.release
		const VINTAGE = parseTIGERRelease(RELEASE)
		const EDGES_DIR = PathBuilder.from(options.edgesDir ?? dataRootPath("census", `tiger${VINTAGE}-edges`))
		const OUT_DIR = options.outDir ?? interpolationDatabasePath
		const CONCURRENCY = options.concurrency
		const FORCE = options.force
		const DOWNLOAD_ONLY = options.downloadOnly
		const BUILD_ONLY = options.buildOnly

		const TARGET_STATES = options.states ? splitUSStateCodes(options.states) : Object.keys(STATE_FIPS)

		if (!TARGET_STATES.length) {
			throw new CommandError("No valid states specified. Check --states values against the STATE_FIPS map.")
		}

		console.error("=== National TIGER interpolation database build ===")
		console.error(`states:      ${TARGET_STATES.join(", ")}`)
		console.error(`edges-dir:   ${EDGES_DIR}`)
		console.error(`out-dir:     ${OUT_DIR}`)
		console.error(`concurrency: ${CONCURRENCY}`)
		console.error(`release:     ${RELEASE}`)

		if (FORCE) {
			console.error("force:       true (re-building existing databases)")
		}

		console.error("")

		await makeDirectories(EDGES_DIR)
		await makeDirectories(OUT_DIR)

		console.error("Step 1: county population ranking")

		const allCounties = await loadRankedCounties()

		console.error(`  ${allCounties.length} counties in ranking`)

		const targetFipsSet = new Set(TARGET_STATES.map((s) => STATE_FIPS[s]))
		let counties = allCounties.filter((c) => targetFipsSet.has(c.stateFips))

		const topN = options.topCounties ?? null

		if (topN !== null) {
			counties = counties.slice(0, topN)

			console.error(`  capped to top ${topN} counties by population`)
		}

		console.error(`  ${counties.length} counties to process`)
		console.error("")

		if (!BUILD_ONLY) {
			console.error(`Step 2: downloading TIGER EDGES ZIPs (concurrency=${CONCURRENCY})`)

			const BASE = `https://www2.census.gov/geo/tiger/TIGER${VINTAGE}/EDGES`

			const tasks: DownloadTask[] = counties.map((c) => {
				const geoid = c.geoid
				const zipFile = `tl_${VINTAGE}_${geoid}_edges.zip`

				return {
					geoid,
					zipURL: `${BASE}/${zipFile}`,
					zipPath: EDGES_DIR(zipFile),
				}
			})

			const { downloaded, skipped, failed } = await downloadParallel(tasks, CONCURRENCY, EDGES_DIR, VINTAGE)

			console.error(`  downloaded: ${downloaded}, skipped (already present): ${skipped}, failed: ${failed.length}`)

			if (failed.length) {
				console.error(
					`  failed GEOIDs: ${failed.slice(0, MAX_LISTED_FAILURES).join(", ")}${failed.length > MAX_LISTED_FAILURES ? " …" : ""}`
				)
			}

			console.error("")
		}

		if (DOWNLOAD_ONLY) {
			console.error("--download-only: stopping after downloads.")

			return [`interpolation: ${OUT_DIR}`, "--download-only: stopped after downloads."]
		}

		console.error("Step 3: building per-state databases")

		// The listing is read once so that the filter callback can stay synchronous.
		const edgesEntries = await Globerator.files("shp", { cwd: EDGES_DIR, absolute: false, recursive: false }).toArray()

		const availableStates = TARGET_STATES.filter((abbr) => {
			const fips = STATE_FIPS[abbr]
			const pattern = new RegExp(`tl_\\d+_${fips}\\d{3}_edges\\.shp$`)

			return edgesEntries.some((f) => pattern.test(f))
		})

		if (!availableStates.length) {
			throw new CommandError("No county SHPs found in edges-dir for any target state. Run without --build-only first.")
		}

		console.error(`  ${availableStates.length} states with available SHPs: ${availableStates.join(", ")}`)
		console.error("")

		// States build one at a time because each build already runs DuckDB in parallel.
		// Concurrent builds risk running out of memory.
		const wallStart = Date.now()
		let totalSegments = 0
		let builtStates = 0
		const failedStates: string[] = []
		const stateResults: StateResult[] = []

		for (const abbr of availableStates) {
			console.error(`Building ${abbr}…`)

			const result = await buildStateDatabase(abbr, EDGES_DIR, OUT_DIR, RELEASE, FORCE)

			if (!result) {
				stateResults.push({ state: abbr, counties: 0, segments: 0, wallMs: 0, skipped: true })

				continue
			}

			if (result.failed) {
				failedStates.push(abbr)
				stateResults.push({ state: abbr, counties: 0, segments: 0, wallMs: result.wallMs, failed: true })

				console.error("")

				continue
			}

			builtStates++
			totalSegments += result.segments

			stateResults.push({
				state: abbr,
				counties: result.counties,
				segments: result.segments,
				wallMs: result.wallMs,
			})

			const elapsed = (result.wallMs / 1000).toFixed(1)

			console.error(
				`  ${abbr}: ${result.counties} counties, ${result.segments.toLocaleString()} segment-sides, ${elapsed}s`
			)
			console.error("")
		}

		if (failedStates.length) {
			throw new CommandError(
				`Interpolation database build failed for ${failedStates.length} state(s): ${failedStates.join(", ")}`
			)
		}

		const totalWallMs = Date.now() - wallStart

		const lines = [
			`interpolation: ${OUT_DIR}`,
			`States built:    ${builtStates} / ${availableStates.length}`,
			`Total segments:  ${totalSegments.toLocaleString()}`,
			`Wall clock:      ${(totalWallMs / 1000).toFixed(1)}s`,
			`Per-state:`,
		]

		for (const r of stateResults) {
			if (r.skipped) {
				lines.push(`  ${r.state}: SKIPPED (already built)`)
			} else if (r.failed) {
				lines.push(`  ${r.state}: FAILED`)
			} else {
				lines.push(
					`  ${r.state}: ${r.counties} counties · ${r.segments.toLocaleString()} segments · ${(r.wallMs / 1000).toFixed(1)}s`
				)
			}
		}

		return lines
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		return <CommandSummaryLines lines={state.result} />
	}

	return null
}

export default SitusInterpolation
