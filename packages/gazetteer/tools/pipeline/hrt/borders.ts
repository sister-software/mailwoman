// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds `borders.json` for `hrt`'s `CountryCoder` from Who's On First admin clones.
 *
 *   Each feature holds an active country or dependency polygon in `CountryISO2`.
 *   Sentinel codes such as `XX`, `XN`, `XS`, and `UN` are excluded.
 *
 *   Features sort by ascending cosine-weighted polygon area.
 *   Enclaves and microstates therefore precede their enclosing neighbors.
 */

import { CountryISO2 } from "@mailwoman/codex/country/codes"
import { wofReposPath } from "@mailwoman/core/data-root"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { simplifyAreaGeometry, type AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { parallelMap } from "spliterator"
import { Globerator } from "spliterator/node/fs"

import { repositoryPatterns } from "#tools/pipeline/admin/polygons"
import type { WOFFeature } from "#whosonfirst"
import { isEDTFDate } from "#whosonfirst/edtf"
import { openWOFRecordStoreReader, wofRecordStorePathFor } from "#whosonfirst/record-store"

/**
 * Default Douglas-Peucker simplification tolerance in degrees (about 220 m at the equator).
 */
export const DEFAULT_BORDER_TOLERANCE_DEGREES = 0.002

/**
 * Default per-feature serialized geometry ceiling before doubling the simplification tolerance.
 */
export const DEFAULT_MAX_BORDER_BYTES = 120_000

/**
 * Coarsest simplification tolerance applied to a large archipelago geometry.
 */
const MAX_BORDER_TOLERANCE_DEGREES = 0.05

/**
 * Fewest positions a closed GeoJSON linear ring holds (three distinct vertices plus closing vertex).
 */
const MIN_CLOSED_RING_VERTICES = 4

/**
 * Valid uppercase ISO 3166-1 alpha-2 codes from `@mailwoman/codex/country/codes`.
 */
const VALID_ISO2_CODES: ReadonlySet<string> = new Set(Object.values(CountryISO2))

/**
 * Who's On First placetypes that define sovereign countries and ISO-coded territories.
 */
const BORDER_PLACETYPES: ReadonlySet<string> = new Set(["country", "dependency"])

/**
 * One GeoJSON feature in the generated `borders.json`, matching `CountryCoder::from_geojson`.
 */
export interface HRTBorderFeature {
	type: "Feature"
	properties: {
		iso1A2: string
		country: string
		nameEn: string
		wofID: number
	}
	geometry: AreaGeometry
}

/**
 * GeoJSON FeatureCollection written to `borders.json`.
 */
export interface HRTBordersGeoJSON {
	type: "FeatureCollection"
	features: HRTBorderFeature[]
}

/**
 * Options for {@link buildHRTBorders}.
 */
export interface BuildHRTBordersOptions {
	/**
	 * Output path for the generated `borders.json` GeoJSON file.
	 */
	out: PathBuilderLike
	/**
	 * Directory holding `whosonfirst-data-admin-*` clones.
	 *
	 * @defaultValue `wofReposPath()`
	 */
	reposDir?: PathBuilderLike
	/**
	 * Optional path to a WOF record store SQLite database indexing `reposDir`.
	 *
	 * Uses `wofRecordStorePathFor(reposDir)` when present on disk.
	 * Falls back to globbing `whosonfirst-data-admin-*` directly when absent.
	 * Pass `false` to bypass any cached record store.
	 */
	recordStore?: PathBuilderLike | false
	/**
	 * Optional lowercase country codes restricting which admin repositories are read.
	 */
	countries?: readonly string[]
	/**
	 * Douglas-Peucker simplification tolerance in degrees.
	 *
	 * @defaultValue {@linkcode DEFAULT_BORDER_TOLERANCE_DEGREES}
	 */
	tolerance?: number
	/**
	 * Maximum serialized geometry bytes per country before doubling tolerance.
	 *
	 * @defaultValue {@linkcode DEFAULT_MAX_BORDER_BYTES}
	 */
	maxFeatureBytes?: number
	/**
	 * Concurrent GeoJSON file reads.
	 *
	 * @defaultValue `64`
	 */
	concurrency?: number
	onProgress?: (detail: string) => void
}

/**
 * Counts and coverage diagnostics returned by {@link buildHRTBorders}.
 */
export interface BuildHRTBordersResult {
	out: string
	features: number
	isoCodes: string[]
	/**
	 * ISO 3166-1 alpha-2 codes from `CountryISO2` that had no active polygon in the read WOF clones.
	 */
	missingISOCodes: string[]
	coarsened: number
	skippedInactive: number
	skippedInvalidCode: number
	skippedPointOnly: number
	unreadable: number
	geometryBytes: number
}

interface BorderCandidate {
	iso1A2: string
	nameEn: string
	wofID: number
	placetype: "country" | "dependency"
	area: number
	geometry: AreaGeometry
	coarsened: boolean
	bytes: number
}

/**
 * Signed area of a closed ring in square degrees via the shoelace formula.
 */
function ringAreaDegrees(ring: readonly (readonly [number, number, ...number[]])[]): number {
	let sum = 0

	for (let i = 0; i < ring.length - 1; i++) {
		const [x1, y1] = ring[i]!
		const [x2, y2] = ring[i + 1]!

		sum += x1 * y2 - x2 * y1
	}

	return Math.abs(sum) / 2
}

/**
 * Mean latitude in degrees of a closed ring's vertices.
 */
function ringMeanLatitude(ring: readonly (readonly [number, number, ...number[]])[]): number {
	if (ring.length <= 1) return 0

	let sum = 0
	const count = ring.length - 1

	for (let i = 0; i < count; i++) {
		sum += ring[i]![1]
	}

	return sum / count
}

/**
 * Cosine-weighted polygon area in square-degree-equivalents, accounting for holes and latitude compression.
 */
export function borderPolygonArea(geometry: AreaGeometry): number {
	const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates
	let total = 0

	for (const polygon of polygons) {
		const exterior = polygon[0]

		if (!exterior || exterior.length < MIN_CLOSED_RING_VERTICES) continue

		const cosLat = Math.max(0.01, Math.cos((ringMeanLatitude(exterior) * Math.PI) / 180))
		let net = ringAreaDegrees(exterior)

		for (let i = 1; i < polygon.length; i++) {
			net -= ringAreaDegrees(polygon[i]!)
		}

		total += Math.max(0, net) * cosLat
	}

	return total
}

function normalizeISO2(value: unknown): string | null {
	if (typeof value !== "string") return null

	const upper = value.trim().toUpperCase()

	return VALID_ISO2_CODES.has(upper) ? upper : null
}

function extractAreaGeometry(feature: WOFFeature): AreaGeometry | null {
	const { geometry } = feature

	return geometry?.type === "Polygon" || geometry?.type === "MultiPolygon" ? (geometry as AreaGeometry) : null
}

function keepLargestBorderPolygons(
	geometry: AreaGeometry,
	maxFeatureBytes: number
): { geometry: AreaGeometry; bytes: number } {
	if (geometry.type !== "MultiPolygon") {
		return { geometry, bytes: stringifyJSON(geometry).length }
	}

	const largestFirst = geometry.coordinates
		.map((polygon) => ({
			polygon,
			area: borderPolygonArea({ type: "Polygon", coordinates: polygon }),
		}))
		.toSorted((a, b) => b.area - a.area)

	const kept: typeof geometry.coordinates = []
	let bytes = stringifyJSON({ type: "MultiPolygon", coordinates: [] }).length

	for (const { polygon } of largestFirst) {
		const partBytes = stringifyJSON(polygon).length + 1

		if (bytes + partBytes > maxFeatureBytes && kept.length) break

		kept.push(polygon)
		bytes += partBytes
	}

	const trimmed: AreaGeometry = { type: "MultiPolygon", coordinates: kept }

	return { geometry: trimmed, bytes: stringifyJSON(trimmed).length }
}

function fitBorderGeometry(
	area: AreaGeometry,
	tolerance: number,
	maxFeatureBytes: number
): { geometry: AreaGeometry; bytes: number; coarsened: boolean } {
	let current = tolerance
	let simplified = simplifyAreaGeometry(area, current)
	let bytes = stringifyJSON(simplified).length

	while (bytes > maxFeatureBytes && current < MAX_BORDER_TOLERANCE_DEGREES) {
		current = Math.min(current * 2, MAX_BORDER_TOLERANCE_DEGREES)
		simplified = simplifyAreaGeometry(area, current)
		bytes = stringifyJSON(simplified).length
	}

	if (bytes > maxFeatureBytes && simplified.type === "MultiPolygon") {
		const trimmed = keepLargestBorderPolygons(simplified, maxFeatureBytes)

		return { geometry: trimmed.geometry, bytes: trimmed.bytes, coarsened: true }
	}

	return { geometry: simplified, bytes, coarsened: current !== tolerance }
}

/**
 * Lists candidate country and dependency GeoJSON paths under `reposDir`.
 *
 * When a cached WOF record store is present, queries only `country` and `dependency` rows
 * so the build reads a few hundred files instead of walking millions of sub-country GeoJSONs.
 */
async function collectBorderGeoJSONPaths(
	reposDir: PathBuilder,
	options: Pick<BuildHRTBordersOptions, "recordStore" | "countries" | "onProgress">
): Promise<string[]> {
	const storePath =
		options.recordStore === false
			? null
			: options.recordStore
				? PathBuilder.from(options.recordStore).toString()
				: wofRecordStorePathFor(reposDir)

	if (storePath && (await pathExists(storePath))) {
		options.onProgress?.(`reading country and dependency index from ${storePath}`)

		using db = openWOFRecordStoreReader(storePath)

		const repoSet = options.countries?.length
			? new Set(options.countries.map((cc) => `whosonfirst-data-admin-${cc.toLowerCase()}`))
			: null

		const rows = db
			.prepare("SELECT repo, path FROM wof_record WHERE placetype IN ('country', 'dependency') ORDER BY id")
			.iterate() as Iterable<{ repo: string; path: string }>

		const paths: string[] = []

		for (const row of rows) {
			if (repoSet && !repoSet.has(row.repo)) continue

			if (!row.repo.startsWith("whosonfirst-data-admin-")) continue

			paths.push(reposDir(row.repo, row.path).toString())
		}

		return paths
	}

	options.onProgress?.(`scanning admin clones under ${reposDir}`)

	return Globerator.from(repositoryPatterns({ countries: options.countries, postcodes: false }), {
		cwd: reposDir,
		absolute: true,
		exclude: ["**/*-alt-*"],
		followSymlinks: true,
	}).toArray()
}

/**
 * Resolves the ISO 3166-1 alpha-2 code a WOF country or dependency record speaks for.
 *
 * Dependencies store their parent in `wof:country` and own code in `iso:country`.
 * Dependencies without an assigned `iso:country` are skipped.
 */
function resolveBorderISO2(
	properties: NonNullable<WOFFeature["properties"]>,
	placetype: "country" | "dependency"
): string | null {
	if (placetype === "dependency") {
		return normalizeISO2(properties["iso:country"])
	}

	return normalizeISO2(properties["iso:country"]) ?? normalizeISO2(properties["wof:country"])
}

function isActiveRecord(properties: NonNullable<WOFFeature["properties"]>): boolean {
	if (properties["mz:is_current"] === 0) return false

	if (properties["wof:superseded_by"]?.length) return false

	if (isEDTFDate(properties["edtf:deprecated"])) return false

	if (isEDTFDate(properties["edtf:cessation"])) return false

	return true
}

/**
 * Picks the preferred record when two active WOF files resolve to one ISO code.
 *
 * A `country` record outranks a `dependency`, and larger polygon area breaks ties.
 */
function preferredCandidate(existing: BorderCandidate | undefined, incoming: BorderCandidate): BorderCandidate {
	if (!existing) return incoming

	if (existing.placetype !== incoming.placetype) {
		return incoming.placetype === "country" ? incoming : existing
	}

	if (incoming.area !== existing.area) {
		return incoming.area > existing.area ? incoming : existing
	}

	return incoming.wofID < existing.wofID ? incoming : existing
}

/**
 * Generates `borders.json` for `hrt` from Who's On First country and dependency polygons.
 */
export async function buildHRTBorders(options: BuildHRTBordersOptions): Promise<BuildHRTBordersResult> {
	const reposDir = PathBuilder.from(options.reposDir ?? wofReposPath())
	const out = PathBuilder.from(options.out).toString()
	const tolerance = options.tolerance ?? DEFAULT_BORDER_TOLERANCE_DEGREES
	const maxFeatureBytes = options.maxFeatureBytes ?? DEFAULT_MAX_BORDER_BYTES
	const concurrency = options.concurrency ?? 64

	const candidatePaths = await collectBorderGeoJSONPaths(reposDir, options)
	options.onProgress?.(`loading ${candidatePaths.length} candidate WOF GeoJSON files`)

	const byISO = new Map<string, BorderCandidate>()
	let skippedInactive = 0
	let skippedInvalidCode = 0
	let skippedPointOnly = 0
	let unreadable = 0

	const reads = parallelMap(
		candidatePaths,
		async (filePath) => {
			try {
				return { filePath, text: await readLocalTextFile(filePath) }
			} catch {
				return { filePath, text: null }
			}
		},
		{ concurrency }
	)

	for await (const { text } of reads) {
		if (text === null) {
			unreadable++

			continue
		}

		let feature: WOFFeature

		try {
			feature = parseJSONStrict<WOFFeature>(text)
		} catch {
			unreadable++

			continue
		}

		const properties = feature.properties

		if (!properties) {
			unreadable++

			continue
		}

		const placetype = String(properties["wof:placetype"] ?? "")

		if (!BORDER_PLACETYPES.has(placetype)) continue

		if (!isActiveRecord(properties)) {
			skippedInactive++

			continue
		}

		const typedPlacetype = placetype as "country" | "dependency"
		const iso1A2 = resolveBorderISO2(properties, typedPlacetype)

		if (!iso1A2) {
			skippedInvalidCode++

			continue
		}

		const rawArea = extractAreaGeometry(feature)

		if (!rawArea) {
			skippedPointOnly++

			continue
		}

		const area = borderPolygonArea(rawArea)
		const fitted = fitBorderGeometry(rawArea, tolerance, maxFeatureBytes)
		const wofID = Number(properties["wof:id"] ?? feature.id)
		const nameEn = String(properties["wof:name"] ?? iso1A2)

		const candidate: BorderCandidate = {
			iso1A2,
			nameEn,
			wofID,
			placetype: typedPlacetype,
			area,
			geometry: fitted.geometry,
			coarsened: fitted.coarsened,
			bytes: fitted.bytes,
		}

		byISO.set(iso1A2, preferredCandidate(byISO.get(iso1A2), candidate))
	}

	const ordered = [...byISO.values()].toSorted((a, b) => a.area - b.area || a.iso1A2.localeCompare(b.iso1A2))

	const collection: HRTBordersGeoJSON = {
		type: "FeatureCollection",
		features: ordered.map((entry) => ({
			type: "Feature",
			properties: {
				iso1A2: entry.iso1A2,
				country: entry.iso1A2,
				nameEn: entry.nameEn,
				wofID: entry.wofID,
			},
			geometry: entry.geometry,
		})),
	}

	await writeLocalJSONFileAtomically(collection, out)

	const isoCodes = ordered.map((entry) => entry.iso1A2).toSorted()
	const emittedSet = new Set(isoCodes)

	const targetISO = options.countries?.length
		? options.countries.map((cc) => cc.toUpperCase()).filter((cc) => VALID_ISO2_CODES.has(cc))
		: [...VALID_ISO2_CODES]

	const missingISOCodes = targetISO.filter((code) => !emittedSet.has(code)).toSorted()
	const coarsened = ordered.filter((entry) => entry.coarsened).length
	const geometryBytes = ordered.reduce((sum, entry) => sum + entry.bytes, 0)

	return {
		out,
		features: ordered.length,
		isoCodes,
		missingISOCodes,
		coarsened,
		skippedInactive,
		skippedInvalidCode,
		skippedPointOnly,
		unreadable,
		geometryBytes,
	}
}
