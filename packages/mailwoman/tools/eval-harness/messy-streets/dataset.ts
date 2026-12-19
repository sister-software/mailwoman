// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Fetches, caches, normalizes, and reads the SIGSPATIAL 2026 MESSY STREETS Gold Tier
 *   benchmark files from the pinned upstream release (`EdGaere/MessyStreets`).
 *
 *   Upstream publishes thirty gzipped JSONL files across geohash resolutions 1,
 *   4, and 6 with ten runs each.
 *   Their Python `aux` objects contain bare `NaN` tokens.
 *
 *   This module caches the raw `.jsonl.gz` files and HTTP metadata under `$MAILWOMAN_DATA_ROOT`,
 *   normalizes observations 1..100 of each file into RFC 8259 JSONL (`gold.jsonl`),
 *   and reads the resulting JSONL through `JSONSpliterator`.
 */

import { APIClient } from "@mailwoman/core/api"
import { buildDiskStorage } from "@mailwoman/core/api/disk-storage"
import { sha256File, sha256Hex } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { gunzip } from "@mailwoman/core/fs/compression"
import { readLocalBuffer, readLocalJSONFile, readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import {
	writeLocalBuffer,
	writeLocalJSONFile,
	writeLocalJSONFileAtomically,
	writeLocalJSONLFile,
	writeLocalTextFile,
} from "@mailwoman/core/fs/writers"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { PathBuilder, type PathBuilderLike, resolvePath } from "path-ts"
import { JSONSpliterator, parallelMap, TextSpliterator } from "spliterator"

/**
 * Upstream repository hosting the SIGSPATIAL 2026 MESSY STREETS benchmark artifact.
 */
export const MESSY_STREETS_REPO = "EdGaere/MessyStreets"

/**
 * Pinned upstream commit SHA for the SIGSPATIAL 2026 MESSY STREETS release.
 */
export const MESSY_STREETS_COMMIT = "4a015b2da2bb4f155ccea19dfe3c47cf6c698bc0"

/**
 * Paper URL for MESSY STREETS (Gaere and von Wangenheim, SIGSPATIAL 2026).
 */
export const MESSY_STREETS_PAPER_URL = "https://arxiv.org/abs/2609.01612"

/**
 * Raw GitHub base URL for fetching pinned upstream files.
 */
export const MESSY_STREETS_RAW_BASE_URL = `https://raw.githubusercontent.com/${MESSY_STREETS_REPO}/${MESSY_STREETS_COMMIT}`

/**
 * Geohash resolutions evaluated in Table 4 of the MESSY STREETS paper.
 */
export const MESSY_STREETS_RESOLUTIONS = [1, 4, 6] as const

/**
 * One of the three evaluated geohash resolutions.
 */
export type MessyStreetsResolution = (typeof MESSY_STREETS_RESOLUTIONS)[number]

/**
 * Run numbers evaluated per resolution (10 independent draws of 100 observations).
 */
export const MESSY_STREETS_RUNS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const

/**
 * Number of leading observations scored in each benchmark file by the paper's Table 4 evaluation.
 */
export const MESSY_STREETS_OBSERVATIONS_PER_RUN = 100

const DEFAULT_FETCH_CONCURRENCY = 6
const DEFAULT_HTTP_TIMEOUT_MS = 60_000
const DEFAULT_MIN_REQUEST_INTERVAL_MS = 25
const DISK_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MAX_RETRY_ATTEMPTS = 4
const RETRY_BASE_DELAY_MS = 500
const HTTP_RETRY_STATUSES = [429, 500, 502, 503, 504] as const

const LICENSE_DATA_UPSTREAM_PATH = "artifact/LICENSE-DATA"
const TABLE4_UPSTREAM_PATH = "artifact/data/expected/table4.json"

/**
 * One normalized scored observation from the MESSY STREETS Gold Tier benchmark.
 */
export interface MessyStreetsGoldRow {
	resolution: MessyStreetsResolution
	run: number
	observation: number
	id: string
	input: string
	target: string
	truthLat: number | null
	truthLon: number | null
	truthGeohash10: string | null
	country: string | null
	source: string | null
}

/**
 * Published Table 4 reference cell from the upstream MESSY STREETS artifact.
 *
 * The upstream JSON stores `2 * SEM` under its `"sem"` key.
 * This interface names it `twoSEM` so downstream code never confuses it with a
 * single standard error or standard deviation.
 */
export interface MessyStreetsMetricReference {
	mean: number
	twoSEM: number
}

/**
 * One geocoder row from the upstream Table 4 reference file.
 */
export interface MessyStreetsTable4Entry {
	engine: string
	crr: MessyStreetsMetricReference
	gh1: MessyStreetsMetricReference
	gh4: MessyStreetsMetricReference
	gh6: MessyStreetsMetricReference
	withheldFromPaper: boolean
}

/**
 * One fetched and verified upstream benchmark file recorded in the local cache manifest.
 */
export interface MessyStreetsSliceManifest {
	resolution: MessyStreetsResolution
	run: number
	upstreamPath: string
	gzipSHA256: string
	rowsKept: number
}

/**
 * Provenance and integrity manifest written beside the cached benchmark files.
 */
export interface MessyStreetsDatasetManifest {
	benchmark: string
	paper: string
	repository: string
	commit: string
	fetchedAt: string
	observationsPerRun: number
	rowCount: number
	distinctInputs: number
	goldSHA256: string
	licenseNoticeSHA256: string
	table4SHA256: string
	slices: MessyStreetsSliceManifest[]
}

/**
 * Paths and metadata returned by {@linkcode ensureMessyStreetsDataset}.
 */
export interface MessyStreetsDataset {
	cacheDir: PathBuilder
	goldPath: PathBuilder
	manifestPath: PathBuilder
	licensePath: PathBuilder
	table4Path: PathBuilder
	manifest: MessyStreetsDatasetManifest
	cacheHit: boolean
}

/**
 * Options for {@linkcode ensureMessyStreetsDataset}.
 */
export interface EnsureMessyStreetsDatasetOptions {
	/**
	 * Directory where raw benchmark files, HTTP cache, and normalized `gold.jsonl` are stored.
	 *
	 * @defaultValue `dataRootPath("eval", "messy-streets", MESSY_STREETS_COMMIT)`
	 */
	cacheDir?: PathBuilderLike
	/**
	 * Raw GitHub base URL override for tests or mirrors.
	 *
	 * @defaultValue {@linkcode MESSY_STREETS_RAW_BASE_URL}
	 */
	baseURL?: string
	/**
	 * Maximum concurrent benchmark file downloads.
	 *
	 * @defaultValue `6`
	 */
	fetchConcurrency?: number
	/**
	 * Re-fetch upstream files even when a checksum-verified local cache exists.
	 *
	 * @defaultValue `false`
	 */
	refresh?: boolean
	/**
	 * Custom HTTP client for tests.
	 */
	client?: {
		fetch<T = unknown>(config: {
			url: string
			responseType?: "text" | "json" | "arraybuffer"
			cache?: false
		}): Promise<{ data: T }>
	}
}

interface RawUpstreamRow {
	idx?: unknown
	id?: unknown
	input?: unknown
	target?: unknown
	aux?: {
		geohash10?: unknown
		source?: unknown
		address?: {
			latitude?: unknown
			longitude?: unknown
			addressCountry?: unknown
		}
	}
}

interface SliceSpec {
	resolution: MessyStreetsResolution
	run: number
	upstreamPath: string
	filename: string
}

/**
 * All thirty upstream benchmark file specifications in deterministic `(resolution, run)` order.
 */
export function messyStreetsSliceSpecs(): SliceSpec[] {
	const specs: SliceSpec[] = []

	for (const resolution of MESSY_STREETS_RESOLUTIONS) {
		for (const run of MESSY_STREETS_RUNS) {
			const sliceName = `release_gold_geohash${resolution}_${run}`

			specs.push({
				resolution,
				run,
				upstreamPath: `artifact/src/phd/benchmarks/messy_streets/${sliceName}/benchmark.jsonl.gz`,
				filename: `${sliceName}.jsonl.gz`,
			})
		}
	}

	return specs
}

/**
 * Default on-disk cache directory for the pinned MESSY STREETS dataset.
 */
export function defaultMessyStreetsCacheDir(dataRoot?: PathBuilderLike): PathBuilder {
	if (dataRoot != null) {
		return PathBuilder.from(dataRoot)("eval", "messy-streets", MESSY_STREETS_COMMIT)
	}

	return dataRootPath("eval", "messy-streets", MESSY_STREETS_COMMIT)
}

function isTokenBoundaryChar(character: string | undefined): boolean {
	if (character == null) return true

	return !/[A-Za-z0-9_$]/u.test(character)
}

const UTF8_DECODER = new TextDecoder("utf-8")

/**
 * Replaces bare Python JSON tokens (`NaN`, `Infinity`, `-Infinity`) outside string literals with `null`.
 *
 * Python's `json.dumps` emits bare `NaN` for missing pandas values inside `aux.address`.
 * Standard JSON parsers and `JSONSpliterator` reject bare `NaN`.
 *
 * Normalization rewrites only unquoted tokens while leaving string contents untouched.
 */
export function sanitizePythonJSONLine(line: string): string {
	let output = ""
	let inString = false
	let escaped = false
	let index = 0

	while (index < line.length) {
		const character = line[index]!

		if (inString) {
			output += character

			if (escaped) {
				escaped = false
			} else if (character === "\\") {
				escaped = true
			} else if (character === '"') {
				inString = false
			}

			index += 1

			continue
		}

		if (character === '"') {
			inString = true
			output += character
			index += 1

			continue
		}

		const prev = index > 0 ? line[index - 1] : undefined

		if (isTokenBoundaryChar(prev)) {
			if (line.startsWith("-Infinity", index) && isTokenBoundaryChar(line[index + 9])) {
				output += "null"
				index += 9

				continue
			}

			if (line.startsWith("Infinity", index) && isTokenBoundaryChar(line[index + 8])) {
				output += "null"
				index += 8

				continue
			}

			if (line.startsWith("NaN", index) && isTokenBoundaryChar(line[index + 3])) {
				output += "null"
				index += 3

				continue
			}
		}

		output += character
		index += 1
	}

	return output
}

function finiteNumberOrNull(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null
}

function nonEmptyStringOrNull(value: unknown): string | null {
	if (typeof value !== "string") return null

	const trimmed = value.trim()

	return trimmed.length ? trimmed : null
}

/**
 * Parses one decompressed upstream benchmark file and keeps its first `observationsPerRun` rows.
 */
export function parseUpstreamSliceText(
	text: string,
	resolution: MessyStreetsResolution,
	run: number,
	observationsPerRun = MESSY_STREETS_OBSERVATIONS_PER_RUN
): MessyStreetsGoldRow[] {
	const rows: MessyStreetsGoldRow[] = []

	for (const rawLine of TextSpliterator.from(text)) {
		const trimmed = rawLine.trim()

		if (!trimmed) continue

		const parsed = parseJSONStrict<RawUpstreamRow>(sanitizePythonJSONLine(trimmed))
		const observation = typeof parsed.idx === "number" ? parsed.idx : rows.length + 1

		if (observation > observationsPerRun) continue

		if (typeof parsed.input !== "string" || typeof parsed.target !== "string") {
			throw new TypeError(
				`messy-streets slice gh${resolution} run ${run} obs ${observation} is missing string input or target`
			)
		}

		const id = typeof parsed.id === "string" || typeof parsed.id === "number" ? String(parsed.id) : `${observation}`
		const address = parsed.aux?.address

		rows.push({
			resolution,
			run,
			observation,
			id,
			input: parsed.input,
			target: parsed.target.toLowerCase(),
			truthLat: finiteNumberOrNull(address?.latitude),
			truthLon: finiteNumberOrNull(address?.longitude),
			truthGeohash10: nonEmptyStringOrNull(parsed.aux?.geohash10),
			country: nonEmptyStringOrNull(address?.addressCountry),
			source: nonEmptyStringOrNull(parsed.aux?.source),
		})
	}

	rows.sort((left, right) => left.observation - right.observation)

	if (rows.length !== observationsPerRun) {
		throw new Error(
			`messy-streets slice gh${resolution} run ${run} produced ${rows.length} rows, expected ${observationsPerRun}`
		)
	}

	return rows
}

/**
 * Creates an `APIClient` with on-disk HTTP response caching for upstream MESSY STREETS requests.
 */
export function createMessyStreetsClient(cacheDir: PathBuilderLike): APIClient {
	return new APIClient({
		displayName: "messy-streets:upstream",
		minRequestIntervalMs: DEFAULT_MIN_REQUEST_INTERVAL_MS,
		axios: {
			timeout: DEFAULT_HTTP_TIMEOUT_MS,
		},
		cache: {
			ttl: DISK_CACHE_TTL_MS,
			storage: buildDiskStorage({
				directory: resolvePath(cacheDir, "http-cache"),
			}),
		},
		retry: {
			maxAttempts: MAX_RETRY_ATTEMPTS,
			baseDelayMs: RETRY_BASE_DELAY_MS,
			retryableStatuses: HTTP_RETRY_STATUSES,
		},
	})
}

function toBuffer(data: unknown, url: string): Buffer {
	if (Buffer.isBuffer(data)) return data

	if (data instanceof ArrayBuffer) return Buffer.from(data)

	if (ArrayBuffer.isView(data)) {
		return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
	}

	throw new Error(`Expected binary response from ${url}, received ${typeof data}`)
}

async function isCacheValid(paths: {
	manifestPath: PathBuilder
	goldPath: PathBuilder
	licensePath: PathBuilder
	table4Path: PathBuilder
}): Promise<MessyStreetsDatasetManifest | null> {
	const present = await Promise.all([
		pathExists(paths.manifestPath),
		pathExists(paths.goldPath),
		pathExists(paths.licensePath),
		pathExists(paths.table4Path),
	])

	if (present.some((exists) => !exists)) return null

	const manifest = await readLocalJSONFile<MessyStreetsDatasetManifest>(paths.manifestPath)

	if (manifest.commit !== MESSY_STREETS_COMMIT) return null

	const [goldSHA256, licenseSHA256, table4SHA256] = await Promise.all([
		sha256File(paths.goldPath),
		sha256File(paths.licensePath),
		sha256File(paths.table4Path),
	])

	if (
		goldSHA256 !== manifest.goldSHA256 ||
		licenseSHA256 !== manifest.licenseNoticeSHA256 ||
		table4SHA256 !== manifest.table4SHA256
	) {
		return null
	}

	return manifest
}

/**
 * Ensures the pinned SIGSPATIAL 2026 MESSY STREETS Gold Tier dataset is cached locally
 * and normalized into standard JSONL (`gold.jsonl`).
 *
 * When a checksum-verified local cache exists and `refresh` is false, zero network requests run.
 * On a cache miss, all thirty `.jsonl.gz` files download concurrently with bounded concurrency.
 */
export async function ensureMessyStreetsDataset(
	options: EnsureMessyStreetsDatasetOptions = {}
): Promise<MessyStreetsDataset> {
	const cacheDir = PathBuilder.from(options.cacheDir ?? defaultMessyStreetsCacheDir())
	const goldPath = cacheDir("gold.jsonl")
	const manifestPath = cacheDir("manifest.json")
	const licensePath = cacheDir("LICENSE-DATA")
	const table4Path = cacheDir("table4.json")
	const slicesDir = cacheDir("slices")

	if (!options.refresh) {
		const cachedManifest = await isCacheValid({ manifestPath, goldPath, licensePath, table4Path })

		if (cachedManifest) {
			return {
				cacheDir,
				goldPath,
				manifestPath,
				licensePath,
				table4Path,
				manifest: cachedManifest,
				cacheHit: true,
			}
		}
	}

	const baseURL = (options.baseURL ?? MESSY_STREETS_RAW_BASE_URL).replace(/\/+$/u, "")
	const concurrency = options.fetchConcurrency ?? DEFAULT_FETCH_CONCURRENCY
	const client = options.client ?? createMessyStreetsClient(cacheDir)

	const [licenseResponse, table4Response] = await Promise.all([
		client.fetch<string>({
			url: `${baseURL}/${LICENSE_DATA_UPSTREAM_PATH}`,
			responseType: "text",
		}),
		client.fetch<unknown>({
			url: `${baseURL}/${TABLE4_UPSTREAM_PATH}`,
			responseType: "json",
		}),
	])

	const licenseText = typeof licenseResponse.data === "string" ? licenseResponse.data : String(licenseResponse.data)

	const table4Raw =
		typeof table4Response.data === "string" ? parseJSONStrict<unknown>(table4Response.data) : table4Response.data

	await Promise.all([writeLocalTextFile(licenseText, licensePath), writeLocalJSONFile(table4Raw, table4Path)])

	const specs = messyStreetsSliceSpecs()

	const sliceResults = await Array.fromAsync(
		parallelMap(
			specs,
			async (spec) => {
				const slicePath = slicesDir(spec.filename)
				let compressed: Buffer

				if (!options.refresh && (await pathExists(slicePath))) {
					compressed = await readLocalBuffer(slicePath)
				} else {
					const url = `${baseURL}/${spec.upstreamPath}`

					const response = await client.fetch<unknown>({
						url,
						responseType: "arraybuffer",
						cache: false,
					})

					compressed = toBuffer(response.data, url)
					await writeLocalBuffer(compressed, slicePath)
				}

				const text = UTF8_DECODER.decode(await gunzip(compressed))
				const rows = parseUpstreamSliceText(text, spec.resolution, spec.run)

				return {
					manifest: {
						resolution: spec.resolution,
						run: spec.run,
						upstreamPath: spec.upstreamPath,
						gzipSHA256: sha256Hex(compressed),
						rowsKept: rows.length,
					} satisfies MessyStreetsSliceManifest,
					rows,
				}
			},
			{ concurrency }
		)
	)

	sliceResults.sort(
		(left, right) => left.manifest.resolution - right.manifest.resolution || left.manifest.run - right.manifest.run
	)

	const allRows = sliceResults.flatMap((entry) => entry.rows)
	const distinctInputs = new Set(allRows.map((row) => row.input)).size

	await writeLocalJSONLFile(allRows, goldPath)

	const [goldSHA256, licenseNoticeSHA256, table4SHA256] = await Promise.all([
		sha256File(goldPath),
		sha256File(licensePath),
		sha256File(table4Path),
	])

	const manifest: MessyStreetsDatasetManifest = {
		benchmark: "MESSY STREETS: A Benchmark for Geocoding Real-World Addresses",
		paper: MESSY_STREETS_PAPER_URL,
		repository: `https://github.com/${MESSY_STREETS_REPO}`,
		commit: MESSY_STREETS_COMMIT,
		fetchedAt: new Date().toISOString(),
		observationsPerRun: MESSY_STREETS_OBSERVATIONS_PER_RUN,
		rowCount: allRows.length,
		distinctInputs,
		goldSHA256,
		licenseNoticeSHA256,
		table4SHA256,
		slices: sliceResults.map((entry) => entry.manifest),
	}

	await writeLocalJSONFileAtomically(manifest, manifestPath)

	return {
		cacheDir,
		goldPath,
		manifestPath,
		licensePath,
		table4Path,
		manifest,
		cacheHit: false,
	}
}

/**
 * Reads normalized MESSY STREETS gold rows from JSONL through `JSONSpliterator`.
 */
export async function readMessyStreetsGoldRows(goldPath: PathBuilderLike): Promise<MessyStreetsGoldRow[]> {
	return Array.fromAsync(JSONSpliterator.fromAsync<MessyStreetsGoldRow>(goldPath))
}

interface UpstreamTable4Cell {
	mean?: unknown
	sem?: unknown
}

interface UpstreamTable4Document {
	values?: Record<string, Record<string, UpstreamTable4Cell>>
	withheld_rows?: {
		rows?: unknown
	}
}

function readMetricCell(
	engine: string,
	column: string,
	cell: UpstreamTable4Cell | undefined
): MessyStreetsMetricReference {
	if (!cell || typeof cell.mean !== "number" || typeof cell.sem !== "number") {
		throw new Error(`messy-streets table4.json is missing numeric mean/sem for ${engine} (${column})`)
	}

	return { mean: cell.mean, twoSEM: cell.sem }
}

/**
 * Parses the upstream `artifact/data/expected/table4.json` reference into sorted rows.
 */
export function parseTable4Reference(raw: unknown): MessyStreetsTable4Entry[] {
	const document = raw as UpstreamTable4Document | null

	if (!document?.values || typeof document.values !== "object") {
		throw new Error("messy-streets table4.json does not contain a values object")
	}

	const withheld = new Set<string>(
		Array.isArray(document.withheld_rows?.rows)
			? document.withheld_rows.rows.filter((name): name is string => typeof name === "string")
			: []
	)

	const entries: MessyStreetsTable4Entry[] = []

	for (const [engine, metrics] of Object.entries(document.values)) {
		entries.push({
			engine,
			crr: readMetricCell(engine, "CRR", metrics.CRR),
			gh1: readMetricCell(engine, "GH1", metrics.GH1),
			gh4: readMetricCell(engine, "GH4", metrics.GH4),
			gh6: readMetricCell(engine, "GH6", metrics.GH6),
			withheldFromPaper: withheld.has(engine),
		})
	}

	entries.sort(
		(left, right) =>
			right.crr.mean - left.crr.mean ||
			right.gh1.mean - left.gh1.mean ||
			right.gh4.mean - left.gh4.mean ||
			right.gh6.mean - left.gh6.mean
	)

	return entries
}

/**
 * Reads and parses the cached upstream `table4.json` reference file.
 */
export async function readTable4Reference(table4Path: PathBuilderLike): Promise<MessyStreetsTable4Entry[]> {
	return parseTable4Reference(await readLocalJSONFile<unknown>(table4Path))
}

/**
 * Reads the cached upstream `LICENSE-DATA` attribution text.
 */
export async function readMessyStreetsLicenseText(licensePath: PathBuilderLike): Promise<string> {
	return readLocalTextFile(licensePath)
}
