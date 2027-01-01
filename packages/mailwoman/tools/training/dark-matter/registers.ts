// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Direct-identifier register loaders, universal national address-index discovery,
 * and GHSL table reader for dark-matter sidecars.
 */

import { type DuckDBConnection, escapeSQLString } from "@mailwoman/duckdb"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { dirname, resolvePath, type PathBuilderLike } from "path-ts"

/**
 * Maximum absolute WGS84 latitude magnitude in decimal degrees.
 */
const MAX_LATITUDE_DEG = 90

/**
 * Maximum absolute WGS84 longitude magnitude in decimal degrees.
 */
const MAX_LONGITUDE_DEG = 180

/**
 * Header size in bytes for a packed `GHSLBIN1` global raster (`8` magic + `4` rows + `4` cols).
 */
const GHSLBIN_HEADER_BYTES = 16

/**
 * Magic prefix written at bytes `0..8` of a packed `GHSLBIN1` global raster.
 */
const GHSLBIN_MAGIC = "GHSLBIN1"

/**
 * Sentinel `uint8` value indicating no valid `GHS_SMOD` class in a `GHSLBIN1` cell.
 */
const GHSLBIN_SMOD_NODATA = 0

/**
 * Sentinel `uint8` value indicating no valid `GHS_BUILT_S` ratio in a `GHSLBIN1` cell.
 */
const GHSLBIN_BUILT_NODATA = 255

/**
 * Denominator mapping `uint8` `[0, 254]` values back to `[0.0, 1.0]` built-up ratios.
 */
const GHSLBIN_BUILT_SCALE = 254

/**
 * Cell size in degrees used by sparse CSV and Parquet GHSL tables.
 */
const GHSL_SPARSE_STEP_DEG = 0.01

/**
 * Local georeferenced register families that support direct ID joins without geocoding.
 *
 * National address databases are discovered generically through `<addressesDir>/index.json`
 * under the `"address-register"` family rather than per-country register variants.
 */
export type RegisterKind = "wof" | "geonames" | "landmarks" | "poi" | "structures" | "address-register"

/**
 * One coordinate record matched from a local georeferenced register.
 */
export interface RegisterGeoHit {
	readonly lat: number
	readonly lon: number
	readonly population: number | null
}

/**
 * One quantized GHSL grid cell holding `GHS_SMOD` class and built-up ratio.
 */
export interface GHSLCell {
	readonly smodClass: number | null
	readonly builtRatio: number | null
}

/**
 * Grid reader returning the GHSL settlement and built-up cell at `(lat, lon)`.
 */
export interface GHSLGridLookup {
	readonly get: (lat: number, lon: number) => GHSLCell | undefined
}

/**
 * Resolved local SQLite database paths for one region entry in a national address manifest.
 */
export interface AddressRegionArtifacts {
	readonly region: string
	readonly detailPath: string | null
	readonly lookupPath: string | null
}

/**
 * Optional filesystem locations for local georeferenced registers and GHSL tables.
 */
export interface RegisterPathOptions {
	readonly candidateDBPath?: PathBuilderLike | null
	readonly landmarksDBPath?: PathBuilderLike | null
	readonly poiDBPath?: PathBuilderLike | null
	readonly structuresDBPath?: PathBuilderLike | null
	readonly banDBPath?: PathBuilderLike | null
	readonly addressesDir?: PathBuilderLike | null
	readonly geonamesDir?: PathBuilderLike | null
	readonly geonamesPostalDir?: PathBuilderLike | null
	readonly ghslTablePath?: PathBuilderLike | null
}

interface AddressIndexJSON {
	readonly countries?: Readonly<Record<string, { readonly manifest?: string }>>
}

interface AddressCountryManifestJSON {
	readonly regions?: ReadonlyArray<{
		readonly region?: string
		readonly detail?: { readonly path?: string }
		readonly lookup?: { readonly path?: string }
	}>
}

/**
 * Resolves Modal `/data/...` volume prefixes to the local `MAILWOMAN_DATA_ROOT`.
 */
export function resolveVolumePath(rawPath: string): string {
	return rawPath.replace(/^\/data\//, `${dataRootPath()}/`)
}

/**
 * Wraps and escapes a string literal for inline DuckDB SQL statements.
 */
export function quoteDuckDBValue(value: string): string {
	return `'${escapeSQLString(value)}'`
}

/**
 * Validates that `(lat, lon)` are finite WGS84 coordinates within `[-90, 90]` and `[-180, 180]`.
 */
export function parseWGS84Coords(lat: unknown, lon: unknown): { readonly lat: number; readonly lon: number } | null {
	const latNum = typeof lat === "number" ? lat : Number(lat)
	const lonNum = typeof lon === "number" ? lon : Number(lon)

	if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) return null

	if (Math.abs(latNum) > MAX_LATITUDE_DEG || Math.abs(lonNum) > MAX_LONGITUDE_DEG) return null

	return { lat: latNum, lon: lonNum }
}

const REGISTER_ID_RULES: ReadonlyArray<{
	readonly matchSource: (source: string) => boolean
	readonly register: RegisterKind
	readonly pattern: RegExp
}> = [
	{
		matchSource: (s) => s === "wof-admin" || s === "wof-postalcode",
		register: "wof",
		pattern: /^wof-(?:admin|postalcode)-(\d+)(?:-|$)/u,
	},
	{
		matchSource: (s) => s === "geonames-features",
		register: "geonames",
		pattern: /^geonames-features-(\d+)(?:-|$)/u,
	},
	{
		matchSource: (s) => s === "wikidata-vital-places",
		register: "landmarks",
		pattern: /^wikidata-vital-places-(Q\d+)(?:-|$)/u,
	},
	{
		matchSource: (s) => s.startsWith("overture-places-"),
		register: "poi",
		pattern: /^overture-places-[a-z]{2}-([0-9a-f-]{8,})$/iu,
	},
	{
		matchSource: (s) => s === "usgov-usgs-structures",
		register: "structures",
		pattern: /^usgov-usgs-structures-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/iu,
	},
	{
		matchSource: (s) => s === "ban" || s.startsWith("ban-"),
		register: "address-register",
		pattern: /^ban-([0-9a-zA-Z_]+)(?:-|$)/u,
	},
	{
		matchSource: (s) => s === "usgov-nad",
		register: "address-register",
		pattern: /^usgov-nad-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/iu,
	},
]

/**
 * Returns the local register family that indexes `source`, or `null` when unsupported.
 */
export function directRegisterKind(source: string): RegisterKind | null {
	for (const rule of REGISTER_ID_RULES) {
		if (rule.matchSource(source)) return rule.register
	}

	return null
}

/**
 * Extracts a direct register identifier from `(source, canonicalID)` when present.
 */
export function extractDirectRegisterKey(
	source: string,
	canonicalID: string
): { readonly register: RegisterKind; readonly lookupID: string } | null {
	for (const rule of REGISTER_ID_RULES) {
		if (!rule.matchSource(source)) continue

		const match = rule.pattern.exec(canonicalID)

		if (match) return { register: rule.register, lookupID: match[1]! }
	}

	return null
}

function sqliteTables(db: DatabaseClient<Record<string, never>>): ReadonlySet<string> {
	const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>

	return new Set(rows.map((row) => String(row.name)))
}

async function resolveRelativeDBArtifact(addressesDir: string, rawRelPath: string | undefined): Promise<string | null> {
	if (!rawRelPath) return null

	const parentCandidate = resolvePath(dirname(addressesDir), rawRelPath).toString()

	if (await pathExists(parentCandidate)) return parentCandidate

	const localCandidate = resolvePath(addressesDir, rawRelPath).toString()

	if (await pathExists(localCandidate)) return localCandidate

	return null
}

/**
 * Reads `<addressesDir>/index.json` and resolves each country's region `detail.db`
 * and `lookup.db` artifacts without hardcoding country-specific directory layouts.
 */
export async function readAddressIndex(addressesDir: string): Promise<Map<string, readonly AddressRegionArtifacts[]>> {
	const out = new Map<string, readonly AddressRegionArtifacts[]>()
	const indexPath = resolvePath(addressesDir, "index.json").toString()

	if (!(await pathExists(indexPath))) return out

	const index = await readLocalJSONFile<AddressIndexJSON>(indexPath)
	const countries = index.countries

	if (!countries) return out

	for (const [rawCode, entry] of Object.entries(countries)) {
		const code = rawCode.toUpperCase()
		const manifestPath = await resolveRelativeDBArtifact(addressesDir, entry.manifest)

		if (!manifestPath) continue

		const manifest = await readLocalJSONFile<AddressCountryManifestJSON>(manifestPath)
		const regions: AddressRegionArtifacts[] = []

		for (const region of manifest.regions ?? []) {
			const detailPath = await resolveRelativeDBArtifact(addressesDir, region.detail?.path)
			const lookupPath = await resolveRelativeDBArtifact(addressesDir, region.lookup?.path)

			if (detailPath != null || lookupPath != null) {
				regions.push({
					region: region.region ?? code.toLowerCase(),
					detailPath,
					lookupPath,
				})
			}
		}

		if (regions.length) {
			out.set(code, regions)
		}
	}

	return out
}

function loadSQLiteScanCoords(
	dbPath: string,
	table: string,
	sql: string,
	neededIDs: ReadonlySet<string>
): Map<string, RegisterGeoHit> {
	const out = new Map<string, RegisterGeoHit>()

	if (!neededIDs.size) return out

	using db = new DatabaseClient<Record<string, never>>(dbPath, { readOnly: true })

	if (!sqliteTables(db).has(table)) return out

	const bestPriority = new Map<string, number>()
	const stmt = db.prepare(sql)

	for (const row of stmt.iterate() as Iterable<{
		id: string | number
		lat: number
		lon: number
		pop?: number | null
		prio?: number | null
	}>) {
		const id = String(row.id)

		if (!neededIDs.has(id)) continue

		const prio = typeof row.prio === "number" ? row.prio : 0

		if (out.has(id) && (bestPriority.get(id) ?? -1) >= prio) continue

		const coords = parseWGS84Coords(row.lat, row.lon)

		if (!coords) continue

		bestPriority.set(id, prio)

		out.set(id, {
			lat: coords.lat,
			lon: coords.lon,
			population: typeof row.pop === "number" && Number.isFinite(row.pop) ? row.pop : null,
		})
	}

	return out
}

function loadPOICoordsByGERSID(
	dbPath: string,
	neededIDs: ReadonlySet<string>,
	stripPrefix: string | null = null
): Map<string, RegisterGeoHit> {
	const out = new Map<string, RegisterGeoHit>()

	if (!neededIDs.size) return out

	using db = new DatabaseClient<Record<string, never>>(dbPath, { readOnly: true })

	if (!sqliteTables(db).has("poi")) return out

	const cols = db.prepare("PRAGMA table_info(poi)").all() as Array<{ name: string }>

	if (!cols.some((col) => col.name === "gers_id")) return out

	const stmt = db.prepare("SELECT gers_id, latitude, longitude FROM poi WHERE gers_id IS NOT NULL")

	for (const row of stmt.iterate() as Iterable<{ gers_id: string; latitude: number; longitude: number }>) {
		const raw = row.gers_id
		const id = stripPrefix != null && raw.startsWith(stripPrefix) ? raw.slice(stripPrefix.length) : raw

		if (!neededIDs.has(id)) continue

		const coords = parseWGS84Coords(row.latitude, row.longitude)

		if (coords) {
			out.set(id, { lat: coords.lat, lon: coords.lon, population: null })
		}
	}

	return out
}

function scanAddressDetailCoordsInto(
	dbPath: string,
	neededIDs: ReadonlySet<string>,
	out: Map<string, RegisterGeoHit>
): void {
	if (!neededIDs.size) return

	using db = new DatabaseClient<Record<string, never>>(dbPath, { readOnly: true })
	const tables = sqliteTables(db)
	const targetTable = tables.has("address") ? "address" : tables.has("ban_addresses") ? "ban_addresses" : null

	if (!targetTable) return

	const cols = (db.prepare(`PRAGMA table_info(${targetTable})`).all() as Array<{ name: string }>).map((c) => c.name)
	const idCol = cols.find((name) => ["source_record_id", "external_id", "ban_id", "id"].includes(name))
	const latCol = cols.find((name) => ["lat", "latitude"].includes(name))
	const lonCol = cols.find((name) => ["lon", "longitude"].includes(name))

	if (!idCol || !latCol || !lonCol) return

	const stmt = db.prepare(
		`SELECT ${idCol} AS id, ${latCol} AS lat, ${lonCol} AS lon FROM ${targetTable} WHERE ${idCol} IS NOT NULL AND ${latCol} IS NOT NULL AND ${lonCol} IS NOT NULL`
	)

	for (const row of stmt.iterate() as Iterable<{ id: string | number; lat: number; lon: number }>) {
		const id = String(row.id)

		if (!neededIDs.has(id) || out.has(id)) continue

		const coords = parseWGS84Coords(row.lat, row.lon)

		if (coords) {
			out.set(id, { lat: coords.lat, lon: coords.lon, population: null })
		}
	}
}

async function loadGeonamesCoords(
	conn: DuckDBConnection,
	geonamesDir: string,
	neededIDs: ReadonlySet<string>
): Promise<Map<string, RegisterGeoHit>> {
	const out = new Map<string, RegisterGeoHit>()

	if (!neededIDs.size) return out

	const dumpColumns = `{${Array.from({ length: 19 }, (_, i) => `'c${i}': '${i === 0 ? "BIGINT" : "VARCHAR"}'`).join(", ")}}`
	const glob = `${geonamesDir.replace(/\/+$/, "")}/[A-Z][A-Z].txt`

	try {
		await conn.run(`CREATE OR REPLACE TEMP TABLE wanted_gn (id BIGINT)`)
		const appender = await conn.createAppender("wanted_gn")

		for (const id of neededIDs) {
			const parsed = Number(id)

			if (!Number.isSafeInteger(parsed)) continue

			appender.appendBigInt(BigInt(parsed))
			appender.endRow()
		}

		appender.closeSync()

		const result = await conn.runAndReadAll(`
			SELECT d.c0 AS id, TRY_CAST(d.c4 AS DOUBLE) AS lat, TRY_CAST(d.c5 AS DOUBLE) AS lon,
				TRY_CAST(d.c14 AS DOUBLE) AS pop
			FROM read_csv(${quoteDuckDBValue(glob)}, delim='\t', header=false, quote='', null_padding=true, columns=${dumpColumns}) d
			JOIN wanted_gn w ON d.c0 = w.id
		`)

		for (const row of result.getRowObjectsJson()) {
			const coords = parseWGS84Coords(row.lat, row.lon)

			if (!coords) continue

			const pop = row.pop == null ? null : Number(row.pop)

			out.set(String(row.id), {
				lat: coords.lat,
				lon: coords.lon,
				population: pop != null && Number.isFinite(pop) ? pop : null,
			})
		}
	} catch {
		// GeoNames directory may hold no matching country dumps on test hosts.
		// Leave the map empty so the report records zero joined rows.
	}

	return out
}

async function loadGHSLBinaryRaster(ghslPath: string): Promise<GHSLGridLookup> {
	const buf = await readLocalBuffer(ghslPath)

	if (buf.byteLength < GHSLBIN_HEADER_BYTES || buf.subarray(0, 8).toString("ascii") !== GHSLBIN_MAGIC) {
		throw new Error(`invalid GHSLBIN1 header in ${ghslPath}`)
	}

	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
	const rows = view.getUint32(8, true)
	const cols = view.getUint32(12, true)
	const expectedBytes = GHSLBIN_HEADER_BYTES + rows * cols * 2

	if (buf.byteLength !== expectedBytes) {
		throw new Error(`GHSLBIN1 size mismatch in ${ghslPath}: got ${buf.byteLength}, expected ${expectedBytes}`)
	}

	const latScale = rows / (2 * MAX_LATITUDE_DEG)
	const lonScale = cols / (2 * MAX_LONGITUDE_DEG)

	return {
		get(lat: number, lon: number): GHSLCell | undefined {
			if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined

			const row = Math.min(rows - 1, Math.max(0, Math.floor((MAX_LATITUDE_DEG - lat) * latScale)))
			const col = Math.min(cols - 1, Math.max(0, Math.floor((lon + MAX_LONGITUDE_DEG) * lonScale)))
			const offset = GHSLBIN_HEADER_BYTES + (row * cols + col) * 2
			const smodRaw = buf[offset]!
			const builtRaw = buf[offset + 1]!

			if (smodRaw === GHSLBIN_SMOD_NODATA && builtRaw === GHSLBIN_BUILT_NODATA) return undefined

			return {
				smodClass: smodRaw === GHSLBIN_SMOD_NODATA ? null : smodRaw,
				builtRatio: builtRaw === GHSLBIN_BUILT_NODATA ? null : builtRaw / GHSLBIN_BUILT_SCALE,
			}
		},
	}
}

/**
 * Loads a CSV, Parquet, or packed `GHSLBIN1` grid lookup for `(lat, lon)` queries.
 */
export async function loadGHSLGrid(conn: DuckDBConnection, ghslPath: string): Promise<GHSLGridLookup> {
	if (ghslPath.endsWith(".ghslbin")) {
		return loadGHSLBinaryRaster(ghslPath)
	}

	const out = new Map<string, GHSLCell>()

	const reader = ghslPath.endsWith(".parquet")
		? `read_parquet(${quoteDuckDBValue(ghslPath)})`
		: `read_csv(${quoteDuckDBValue(ghslPath)}, header=true, auto_detect=true)`

	const result = await conn.runAndReadAll(`SELECT lat_cell, lon_cell, smod_class, built_ratio FROM ${reader}`)

	for (const row of result.getRowObjectsJson()) {
		const latCell = Number(row.lat_cell)
		const lonCell = Number(row.lon_cell)

		if (!Number.isFinite(latCell) || !Number.isFinite(lonCell)) continue

		const smodClass = row.smod_class == null ? null : Number(row.smod_class)
		const builtRatio = row.built_ratio == null ? null : Number(row.built_ratio)

		out.set(`${Math.trunc(latCell)}:${Math.trunc(lonCell)}`, {
			smodClass: smodClass != null && Number.isFinite(smodClass) ? smodClass : null,
			builtRatio: builtRatio != null && Number.isFinite(builtRatio) ? builtRatio : null,
		})
	}

	return {
		get(lat: number, lon: number): GHSLCell | undefined {
			return out.get(`${Math.floor(lat / GHSL_SPARSE_STEP_DEG)}:${Math.floor(lon / GHSL_SPARSE_STEP_DEG)}`)
		},
	}
}

/**
 * Loads coordinate hits for the requested IDs across configured local registers.
 *
 * When `addressRegisterCountries` is provided, `"address-register"` lookups scan only
 * the matching countries listed in `<addressesDir>/index.json`.
 */
export async function loadAllRegisterHits(
	conn: DuckDBConnection,
	options: RegisterPathOptions,
	neededByRegister: Record<RegisterKind, Set<string>>,
	addressRegisterCountries?: ReadonlySet<string>
): Promise<{
	readonly hits: Record<RegisterKind, Map<string, RegisterGeoHit>>
	readonly ghslGrid: GHSLGridLookup
	readonly registersUsed: string[]
}> {
	const registersUsed: string[] = []

	const hits: Record<RegisterKind, Map<string, RegisterGeoHit>> = {
		wof: new Map(),
		geonames: new Map(),
		landmarks: new Map(),
		poi: new Map(),
		structures: new Map(),
		"address-register": new Map(),
	}

	const trySQLite = async (
		register: Exclude<RegisterKind, "geonames" | "address-register">,
		rawPath: PathBuilderLike | null | undefined,
		loader: (path: string, needed: ReadonlySet<string>) => Map<string, RegisterGeoHit>
	) => {
		if (rawPath == null || !neededByRegister[register].size) return

		const resolved = resolveVolumePath(rawPath.toString())

		if (!(await pathExists(resolved))) return

		hits[register] = loader(resolved, neededByRegister[register])
		registersUsed.push(`${register}:${resolved}`)
	}

	await trySQLite("wof", options.candidateDBPath, (p, needed) =>
		loadSQLiteScanCoords(
			p,
			"candidate",
			"SELECT spr_id AS id, latitude AS lat, longitude AS lon, population AS pop, is_primary AS prio FROM candidate WHERE spr_id IS NOT NULL AND latitude IS NOT NULL AND longitude IS NOT NULL",
			needed
		)
	)

	await trySQLite("landmarks", options.landmarksDBPath, (p, needed) =>
		loadSQLiteScanCoords(
			p,
			"landmark_name",
			"SELECT qid AS id, latitude AS lat, longitude AS lon, is_primary AS prio FROM landmark_name WHERE qid IS NOT NULL AND latitude IS NOT NULL AND longitude IS NOT NULL",
			needed
		)
	)

	await trySQLite("poi", options.poiDBPath, loadPOICoordsByGERSID)

	await trySQLite("structures", options.structuresDBPath, (p, needed) =>
		loadPOICoordsByGERSID(p, needed, "usgs-national-map:")
	)

	if (neededByRegister["address-register"].size) {
		const neededAddressIDs = neededByRegister["address-register"]

		if (options.addressesDir != null) {
			const addrDir = resolveVolumePath(options.addressesDir.toString())
			const addressIndex = await readAddressIndex(addrDir)

			const targetCountries = addressRegisterCountries?.size
				? [...addressRegisterCountries].filter((code) => addressIndex.has(code))
				: [...addressIndex.keys()]

			for (const code of targetCountries) {
				const regions = addressIndex.get(code) ?? []

				for (const region of regions) {
					if (!region.detailPath) continue

					scanAddressDetailCoordsInto(region.detailPath, neededAddressIDs, hits["address-register"])
					registersUsed.push(`address-register:${region.detailPath}`)
				}
			}
		}

		if (options.banDBPath != null && hits["address-register"].size < neededAddressIDs.size) {
			const resolved = resolveVolumePath(options.banDBPath.toString())

			if (await pathExists(resolved)) {
				scanAddressDetailCoordsInto(resolved, neededAddressIDs, hits["address-register"])
				registersUsed.push(`address-register:${resolved}`)
			}
		}
	}

	if (options.geonamesDir != null && neededByRegister.geonames.size) {
		const p = resolveVolumePath(options.geonamesDir.toString())

		if (await pathExists(p)) {
			hits.geonames = await loadGeonamesCoords(conn, p, neededByRegister.geonames)
			registersUsed.push(`geonames:${p}`)
		}
	}

	let ghslGrid: GHSLGridLookup = { get: () => undefined }

	if (options.ghslTablePath != null) {
		const p = resolveVolumePath(options.ghslTablePath.toString())

		if (await pathExists(p)) {
			ghslGrid = await loadGHSLGrid(conn, p)
			registersUsed.push(`ghsl:${p}`)
		}
	}

	return { hits, ghslGrid, registersUsed }
}
