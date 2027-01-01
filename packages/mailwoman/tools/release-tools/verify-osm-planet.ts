// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Pre-flip verification for an OpenStreetMap planet release (`release.json`).
 *
 *   Checks every artifact listed for a planet date before `OSM_RELEASE` advances: existence,
 *   byte length, SHA-256 digest, local SQLite manifest and row count, a fixed keyed sanity
 *   read per artifact kind, and per-country coverage against `previousPlanetDate`.
 */

import {
	assertOSMPlanetDate,
	compareOSMPlanetCoverage,
	DEFAULT_MAX_COVERAGE_DROP,
	type OSMPlanetArtifact,
	OSMPlanetArtifactKind,
	type OSMPlanetCoverageDrop,
	type OSMPlanetReleaseManifest,
	osmPlanetReleaseManifestKey,
	parseOSMPlanetReleaseManifest,
	readLayerManifest,
} from "@mailwoman/core/layers"
import { readOSMPlanetReleaseManifest } from "@mailwoman/osm/planet/release-io"
import { sha256File, sha256Stream } from "@mailwoman/platform-node/crypto/hash"
import { readFileRange } from "@mailwoman/platform-node/fs/readers"
import { tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { resolvePath } from "path-ts"

/**
 * Verification inputs for one OpenStreetMap planet date.
 */
export interface VerifyOSMPlanetReleaseOptions {
	/**
	 * Target planet date (`YYYY-MM-DD`).
	 */
	planetDate: string
	/**
	 * Local release root directory or HTTP/HTTPS bucket base URL.
	 */
	root: string
	/**
	 * Optional explicit path or URL to the candidate `release.json`.
	 */
	manifestPath?: string
	/**
	 * Optional explicit path or URL to the previous date's `release.json`.
	 */
	previousManifestPath?: string
	/**
	 * Maximum allowed fractional coverage drop per `(kind, country)` between dates.
	 *
	 * @defaultValue `0.02` (2%)
	 */
	maxCoverageDrop?: number
	/**
	 * Injectable fetch implementation for remote bucket verification.
	 */
	fetchImpl?: typeof fetch
	/**
	 * Optional progress logger.
	 */
	log?: (line: string) => void
}

/**
 * Verification result for one artifact listed in `release.json`.
 */
export interface OSMPlanetArtifactVerification {
	path: string
	kind: OSMPlanetArtifactKind
	country?: string
	ok: boolean
	actualBytes: number | null
	actualSHA256: string | null
	actualRowCount: number | null
	sanityProbe: string | null
	failures: string[]
}

/**
 * Complete verification report returned by {@linkcode verifyOSMPlanetRelease}.
 */
export interface OSMPlanetVerificationReport {
	ok: boolean
	planetDate: string
	manifestPath: string
	previousPlanetDate: string | null
	maxCoverageDrop: number
	artifacts: OSMPlanetArtifactVerification[]
	coverageDrops: OSMPlanetCoverageDrop[]
	failures: string[]
}

const PMTILES_MAGIC = "PMTiles"
const INTERFACE_TABLES = new Set(["layer_manifest", "layer_coverage", "layer_outcome_spec", "record_outcome"])
const SQLITE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/u

function isHTTPURL(value: string): boolean {
	return value.startsWith("http://") || value.startsWith("https://")
}

function joinURL(base: string, relativePath: string): string {
	const trimmedBase = base.endsWith("/") ? base.slice(0, -1) : base
	const trimmedPath = relativePath.startsWith("/") ? relativePath.slice(1) : relativePath

	return `${trimmedBase}/${trimmedPath}`
}

async function loadManifest(location: string, fetchImpl: typeof fetch): Promise<OSMPlanetReleaseManifest> {
	if (isHTTPURL(location)) {
		const response = await fetchImpl(location, { cache: "no-store" })

		if (!response.ok) {
			throw new Error(`failed to fetch manifest ${location}: HTTP ${response.status}`)
		}

		const raw: unknown = await response.json()

		return parseOSMPlanetReleaseManifest(raw)
	}

	return readOSMPlanetReleaseManifest(resolvePath(location))
}

function listUserTables(db: DatabaseClient): string[] {
	const rows = db
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
		.all() as Array<{ name: string }>

	return rows.map((row) => row.name)
}

function listTableColumns(db: DatabaseClient, table: string): string[] {
	if (!SQLITE_IDENTIFIER.test(table)) {
		throw new Error(`unsafe SQLite table identifier: ${table}`)
	}

	const rows = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>

	return rows.map((row) => row.name)
}

function countTableRows(db: DatabaseClient, table: string): number {
	if (!SQLITE_IDENTIFIER.test(table)) {
		throw new Error(`unsafe SQLite table identifier: ${table}`)
	}

	const row = db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number } | undefined

	return Number(row?.n ?? 0)
}

function runKeyedProbe(db: DatabaseClient, table: string, preferredColumns: readonly string[]): string {
	if (!SQLITE_IDENTIFIER.test(table)) {
		throw new Error(`unsafe SQLite table identifier: ${table}`)
	}

	const available = new Set(listTableColumns(db, table))
	const probeColumns = preferredColumns.filter((column) => available.has(column))

	if (!probeColumns.length) {
		const sample = db.prepare(`SELECT rowid AS k FROM "${table}" LIMIT 1`).get() as { k: number } | undefined

		if (!sample) return `${table}: empty`

		const hit = db.prepare(`SELECT rowid FROM "${table}" WHERE rowid = ? LIMIT 1`).get(sample.k)

		if (!hit) throw new Error(`keyed probe failed on ${table} for rowid=${sample.k}`)

		return `${table} rowid=${sample.k}`
	}

	const selectClause = probeColumns.map((column) => `"${column}"`).join(", ")

	const sample = db.prepare(`SELECT ${selectClause} FROM "${table}" LIMIT 1`).get() as
		| Record<string, string | number | null>
		| undefined

	if (!sample) return `${table}: empty`

	const whereClause = probeColumns
		.map((column) => (sample[column] === null ? `"${column}" IS NULL` : `"${column}" = ?`))
		.join(" AND ")

	const bindValues = probeColumns
		.map((column) => sample[column])
		.filter((value): value is string | number => value !== null)

	const hit = db.prepare(`SELECT 1 FROM "${table}" WHERE ${whereClause} LIMIT 1`).get(...bindValues)

	if (!hit) {
		throw new Error(`keyed probe returned no row on ${table} for ${probeColumns.join(",")}`)
	}

	const summary = probeColumns.map((column) => `${column}=${String(sample[column])}`).join(", ")

	return `${table}(${summary})`
}

function isFTSShadowTable(name: string): boolean {
	return (
		name.endsWith("_data") ||
		name.endsWith("_idx") ||
		name.endsWith("_docsize") ||
		name.endsWith("_config") ||
		name.endsWith("_content")
	)
}

function selectSQLiteProbeTarget(
	kind: OSMPlanetArtifactKind,
	tables: readonly string[]
): { table: string; probeColumns: readonly string[] } | null {
	const tableSet = new Set(tables)

	switch (kind) {
		case OSMPlanetArtifactKind.Address: {
			return tableSet.has("address_point")
				? { table: "address_point", probeColumns: ["street_key", "house_number"] }
				: null
		}
		case OSMPlanetArtifactKind.Places: {
			return tableSet.has("landmark_name") ? { table: "landmark_name", probeColumns: ["name_key"] } : null
		}
		case OSMPlanetArtifactKind.POI: {
			return tableSet.has("poi") ? { table: "poi", probeColumns: ["id", "name_key"] } : null
		}
		case OSMPlanetArtifactKind.Street: {
			for (const candidate of ["street", "street_name", "street_segment"]) {
				if (tableSet.has(candidate)) {
					return { table: candidate, probeColumns: ["street_key", "name_key", "id"] }
				}
			}

			return null
		}
		case OSMPlanetArtifactKind.Feature: {
			const domainTable = tables.find((table) => !INTERFACE_TABLES.has(table) && !isFTSShadowTable(table))

			return domainTable ? { table: domainTable, probeColumns: ["id", "h3_cell", "wof_id"] } : null
		}
		default: {
			return null
		}
	}
}

async function verifyLocalSQLiteArtifact(
	filePath: string,
	artifact: OSMPlanetArtifact,
	planetDate: string,
	failures: string[]
): Promise<{ actualRowCount: number | null; sanityProbe: string | null }> {
	let actualRowCount: number | null = null
	let sanityProbe: string | null = null

	try {
		using db = await openBuiltClient(filePath)
		const tables = listUserTables(db)

		if (tables.includes("layer_manifest")) {
			const layerManifest = await readLayerManifest(db)

			if (layerManifest.sourceSnapshotDate && layerManifest.sourceSnapshotDate !== planetDate) {
				failures.push(
					`layer_manifest.source_snapshot_date is ${layerManifest.sourceSnapshotDate}, expected ${planetDate}`
				)
			}
		}

		const target = selectSQLiteProbeTarget(artifact.kind, tables)

		if (!target) {
			failures.push(`expected domain table for kind "${artifact.kind}" not found (tables: ${tables.join(", ")})`)

			return { actualRowCount, sanityProbe }
		}

		actualRowCount = countTableRows(db, target.table)

		if (actualRowCount !== artifact.rowCount) {
			failures.push(`row count mismatch in ${target.table}: manifest=${artifact.rowCount}, actual=${actualRowCount}`)
		}

		sanityProbe = runKeyedProbe(db, target.table, target.probeColumns)
	} catch (error) {
		failures.push(`SQLite verification failed: ${error instanceof Error ? error.message : String(error)}`)
	}

	return { actualRowCount, sanityProbe }
}

function checkPMTilesHeader(head: Uint8Array, failures: string[]): string | null {
	const magic = new TextDecoder().decode(head.subarray(0, PMTILES_MAGIC.length))

	if (magic !== PMTILES_MAGIC) {
		failures.push(`invalid PMTiles magic header: expected "${PMTILES_MAGIC}", got "${magic}"`)

		return null
	}

	return "PMTiles header ok"
}

async function verifyArtifactLocal(
	root: string,
	artifact: OSMPlanetArtifact,
	planetDate: string
): Promise<OSMPlanetArtifactVerification> {
	const filePath = resolvePath(root, artifact.path).toString()
	const failures: string[] = []
	const fileStat = await tryStat(filePath)

	if (!fileStat || !fileStat.isFile()) {
		failures.push(`missing artifact at ${filePath}`)

		return {
			path: artifact.path,
			kind: artifact.kind,
			...(artifact.country ? { country: artifact.country } : {}),
			ok: false,
			actualBytes: null,
			actualSHA256: null,
			actualRowCount: null,
			sanityProbe: null,
			failures,
		}
	}

	const actualBytes = fileStat.size

	if (actualBytes !== artifact.bytes) {
		failures.push(`byte length mismatch: manifest=${artifact.bytes}, actual=${actualBytes}`)
	}

	const actualSHA256 = await sha256File(filePath)

	if (actualSHA256 !== artifact.sha256) {
		failures.push(`SHA-256 mismatch: manifest=${artifact.sha256}, actual=${actualSHA256}`)
	}

	let actualRowCount: number | null = null
	let sanityProbe: string | null = null

	if (artifact.path.endsWith(".db")) {
		const sqliteResult = await verifyLocalSQLiteArtifact(filePath, artifact, planetDate, failures)

		actualRowCount = sqliteResult.actualRowCount
		sanityProbe = sqliteResult.sanityProbe
	} else if (artifact.kind === OSMPlanetArtifactKind.Tiles && artifact.path.endsWith(".pmtiles")) {
		const head = await readFileRange(filePath, 0, PMTILES_MAGIC.length)

		sanityProbe = checkPMTilesHeader(head, failures)
	}

	return {
		path: artifact.path,
		kind: artifact.kind,
		...(artifact.country ? { country: artifact.country } : {}),
		ok: !failures.length,
		actualBytes,
		actualSHA256,
		actualRowCount,
		sanityProbe,
		failures,
	}
}

async function verifyArtifactRemote(
	root: string,
	artifact: OSMPlanetArtifact,
	fetchImpl: typeof fetch
): Promise<OSMPlanetArtifactVerification> {
	const url = joinURL(root, artifact.path)
	const failures: string[] = []
	const response = await fetchImpl(url, { cache: "no-store" })

	if (!response.ok) {
		failures.push(`HTTP ${response.status} fetching ${url}`)

		return {
			path: artifact.path,
			kind: artifact.kind,
			...(artifact.country ? { country: artifact.country } : {}),
			ok: false,
			actualBytes: null,
			actualSHA256: null,
			actualRowCount: null,
			sanityProbe: null,
			failures,
		}
	}

	if (!response.body) {
		failures.push(`empty response body from ${url}`)

		return {
			path: artifact.path,
			kind: artifact.kind,
			...(artifact.country ? { country: artifact.country } : {}),
			ok: false,
			actualBytes: null,
			actualSHA256: null,
			actualRowCount: null,
			sanityProbe: null,
			failures,
		}
	}

	const {
		bytes: actualBytes,
		sha256: actualSHA256,
		head,
	} = await sha256Stream(response.body, {
		headBytes: PMTILES_MAGIC.length,
	})

	if (actualBytes !== artifact.bytes) {
		failures.push(`byte length mismatch: manifest=${artifact.bytes}, actual=${actualBytes}`)
	}

	if (actualSHA256 !== artifact.sha256) {
		failures.push(`SHA-256 mismatch: manifest=${artifact.sha256}, actual=${actualSHA256}`)
	}

	let sanityProbe: string | null = null

	if (artifact.kind === OSMPlanetArtifactKind.Tiles && artifact.path.endsWith(".pmtiles")) {
		sanityProbe = checkPMTilesHeader(head, failures)
	}

	return {
		path: artifact.path,
		kind: artifact.kind,
		...(artifact.country ? { country: artifact.country } : {}),
		ok: !failures.length,
		actualBytes,
		actualSHA256,
		actualRowCount: null,
		sanityProbe,
		failures,
	}
}

/**
 * Verifies every artifact and coverage constraint for an OpenStreetMap planet date
 * before flipping `OSM_RELEASE`.
 */
export async function verifyOSMPlanetRelease(
	options: VerifyOSMPlanetReleaseOptions
): Promise<OSMPlanetVerificationReport> {
	assertOSMPlanetDate(options.planetDate, "planetDate")

	const maxCoverageDrop = options.maxCoverageDrop ?? DEFAULT_MAX_COVERAGE_DROP

	if (!Number.isFinite(maxCoverageDrop) || maxCoverageDrop < 0 || maxCoverageDrop > 1) {
		throw new TypeError(`maxCoverageDrop must be a finite number in [0, 1], got ${maxCoverageDrop}`)
	}

	const fetchImpl = options.fetchImpl ?? fetch
	const remote = isHTTPURL(options.root)

	const manifestLocation =
		options.manifestPath ??
		(remote
			? joinURL(options.root, osmPlanetReleaseManifestKey(options.planetDate))
			: resolvePath(options.root, osmPlanetReleaseManifestKey(options.planetDate)).toString())

	const failures: string[] = []
	const manifest = await loadManifest(manifestLocation, fetchImpl)

	if (manifest.planetDate !== options.planetDate) {
		failures.push(`manifest planetDate (${manifest.planetDate}) differs from requested date (${options.planetDate})`)
	}

	if (!manifest.artifacts.length) {
		failures.push(`manifest ${manifestLocation} declares zero artifacts`)
	}

	const artifactResults: OSMPlanetArtifactVerification[] = []

	for (const artifact of manifest.artifacts) {
		const result = remote
			? await verifyArtifactRemote(options.root, artifact, fetchImpl)
			: await verifyArtifactLocal(options.root, artifact, options.planetDate)

		artifactResults.push(result)

		for (const problem of result.failures) {
			failures.push(`${artifact.path}: ${problem}`)
		}

		options.log?.(
			`${result.ok ? "ok" : "FAIL"} ${artifact.kind} ${artifact.path}` +
				(result.sanityProbe ? ` [${result.sanityProbe}]` : "")
		)
	}

	let coverageDrops: OSMPlanetCoverageDrop[] = []

	const previousLocation =
		options.previousManifestPath ??
		(manifest.previousPlanetDate
			? remote
				? joinURL(options.root, osmPlanetReleaseManifestKey(manifest.previousPlanetDate))
				: resolvePath(options.root, osmPlanetReleaseManifestKey(manifest.previousPlanetDate)).toString()
			: null)

	if (previousLocation) {
		try {
			const previousManifest = await loadManifest(previousLocation, fetchImpl)

			if (manifest.previousPlanetDate && previousManifest.planetDate !== manifest.previousPlanetDate) {
				failures.push(
					`previous manifest planetDate (${previousManifest.planetDate}) differs from manifest.previousPlanetDate (${manifest.previousPlanetDate})`
				)
			}

			coverageDrops = compareOSMPlanetCoverage(manifest, previousManifest, maxCoverageDrop)

			for (const drop of coverageDrops) {
				const percent = (drop.dropFraction * 100).toFixed(2)
				const limit = (maxCoverageDrop * 100).toFixed(2)

				failures.push(
					`coverage drop in ${drop.kind} ${drop.country} (${drop.metric}): ${drop.previous} -> ${drop.current} (-${percent}%, limit ${limit}%)`
				)
			}
		} catch (error) {
			failures.push(
				`failed to load previous release manifest ${previousLocation}: ${error instanceof Error ? error.message : String(error)}`
			)
		}
	}

	return {
		ok: !failures.length,
		planetDate: options.planetDate,
		manifestPath: manifestLocation,
		previousPlanetDate: manifest.previousPlanetDate,
		maxCoverageDrop,
		artifacts: artifactResults,
		coverageDrops,
		failures,
	}
}
