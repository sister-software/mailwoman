// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * OpenStreetMap address-point SQLite consumer over enriched `kind=address` and `kind=road` staging rows.
 *
 * Applies France-style nearest-highway street recovery globally for rows lacking `addr:street`,
 * tags recovered rows as `openstreetmap:<cc>#recovered`, preserves explicit `addr:interpolation` ways
 * and pre-assigned `wof_ids`, and writes `layer_manifest` plus measured res-6 `layer_coverage`.
 */

import { pathExists, readFileSize } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, removePath } from "@mailwoman/core/fs/writers"
import { sourcePresentCoverageCells, writeLayerCoverage, writeLayerManifest } from "@mailwoman/core/layers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { createAddressPointIndexes, createStreetScopeIndex } from "@mailwoman/resolver-wof-sqlite/address"
import {
	ADDRESS_POINT_H3_RESOLUTION,
	createSpineAddressPointIndexes,
	createSpineAddressPointTables,
	SPINE_ADDRESS_POINT_COLUMNS,
	type SpineAddressPointDatabase,
} from "@mailwoman/resolver-wof-sqlite/address/point/spine-schema"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
	streetLocaleForSurface,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { shortCellToInt } from "@mailwoman/spatial"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import { type Kysely, sql } from "kysely"
import { dirname, type PathBuilderLike } from "path-ts"

import { assertExtractProvenance, type ExtractProvenance } from "#sdk/extract/receipt"
import { StreetRecoveryIndex } from "#sdk/street/recovery"
import { osmAddressPointLayerManifest, rooftopTransformations } from "#tools/layer-manifest"
import { STAGING_COVERAGE_H3_RESOLUTION, type StagingAddressRow, type StagingRoadRow } from "#tools/staging/types"
import { streetNameForms } from "#tools/street-names"

/**
 * Default search radius in kilometers for street recovery from the nearest highway
 * with a name (30 m, matching the France rooftop build).
 */
export const DEFAULT_STAGING_RECOVERY_RADIUS_KM = 0.03

const DENSIFY_KM = 0.02

/**
 * Explicit `addr:interpolation` way preserved beside rooftop address points.
 */
export interface AddressInterpolationTable {
	element_type: string
	element_id: number
	interpolation: string
	street_norm: string | null
	street_raw: string | null
	postcode: string | null
	locality_norm: string | null
	lat: number
	lon: number
	h3_cell: number
	wof_ids_json: string
	source: string
	release: string
}

/**
 * Pre-assigned Who's On First place link for an address-point row.
 */
export interface AddressPointPlaceTable {
	address_rowid: number
	place_id: number
}

/**
 * Extended spine address-point database schema written by the staging consumer.
 */
export interface StagingAddressPointDatabase extends SpineAddressPointDatabase {
	address_interpolation: AddressInterpolationTable
	address_point_place: AddressPointPlaceTable
}

/**
 * Options for {@link writeStagingAddressPointsDatabase}.
 */
export interface BuildStagingAddressPointsOptions {
	/**
	 * Lowercase ISO 3166-1 alpha-2 country code.
	 */
	country: string
	/**
	 * Filename slug.
	 * Defaults to `country`.
	 */
	slug?: string
	addresses: AsyncIterable<StagingAddressRow>
	/**
	 * Optional `kind=road` stream used for street recovery when `recover` is enabled.
	 */
	roads?: AsyncIterable<StagingRoadRow>
	/**
	 * Recover missing `addr:street` from the nearest road with a name within `recoverRadiusKm`.
	 *
	 * @defaultValue `true`
	 */
	recover?: boolean
	/**
	 * Search radius in kilometers for street recovery from roads with a name within `recoverRadiusKm`.
	 *
	 * @defaultValue {@link DEFAULT_STAGING_RECOVERY_RADIUS_KM} (0.03 km / 30 m)
	 */
	recoverRadiusKm?: number
	release: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	provenance: ExtractProvenance
	/**
	 * Upstream staging transformations prepended ahead of the consumer's steps.
	 */
	upstreamTransformations?: readonly string[]
	output: PathBuilderLike
	signal?: AbortSignal
	log?: (line: string) => void
}

/**
 * Measured counts written by {@link writeStagingAddressPointsDatabase}.
 */
export interface StagingAddressBuildCounts {
	country: string
	total: number
	written: number
	recovered: number
	interpolations: number
	bilingual: number
	noStreet: number
	badCoord: number
	wofLinks: number
	coverageCells: number
	bytes: number
}

function addDensifiedSegment(
	index: StreetRecoveryIndex,
	name: string,
	lat1: number,
	lon1: number,
	lat2: number,
	lon2: number
): void {
	index.add(name, lon1, lat1)

	const km = haversine(lat1, lon1, lat2, lon2)
	const steps = Math.floor(km / DENSIFY_KM)

	for (let step = 1; step < steps; step++) {
		const t = step / steps

		index.add(name, lon1 + (lon2 - lon1) * t, lat1 + (lat2 - lat1) * t)
	}
}

/**
 * Builds a {@link StreetRecoveryIndex} from `kind=road` staging rows by densifying each
 * road way's `start -> mid -> end` polyline every ~20 m when it has a street name.
 */
export async function buildStreetRecoveryIndexFromRoads(
	roads: AsyncIterable<StagingRoadRow>
): Promise<StreetRecoveryIndex> {
	const index = new StreetRecoveryIndex()

	for await (const road of roads) {
		const name = road.name?.trim()

		if (!name) continue

		if (
			!Number.isFinite(road.startLat) ||
			!Number.isFinite(road.startLon) ||
			!Number.isFinite(road.midLat) ||
			!Number.isFinite(road.midLon) ||
			!Number.isFinite(road.endLat) ||
			!Number.isFinite(road.endLon)
		) {
			continue
		}

		addDensifiedSegment(index, name, road.startLat, road.startLon, road.midLat, road.midLon)
		addDensifiedSegment(index, name, road.midLat, road.midLon, road.endLat, road.endLon)
		index.add(name, road.endLon, road.endLat)
	}

	return index
}

async function createCompanionAddressTables(db: Kysely<StagingAddressPointDatabase>): Promise<void> {
	await db.schema
		.createTable("address_interpolation")
		.addColumn("element_type", "text", (column) => column.notNull())
		.addColumn("element_id", "integer", (column) => column.notNull())
		.addColumn("interpolation", "text", (column) => column.notNull())
		.addColumn("street_norm", "text")
		.addColumn("street_raw", "text")
		.addColumn("postcode", "text")
		.addColumn("locality_norm", "text")
		.addColumn("lat", "real", (column) => column.notNull())
		.addColumn("lon", "real", (column) => column.notNull())
		.addColumn("h3_cell", "integer", (column) => column.notNull())
		.addColumn("wof_ids_json", "text", (column) => column.notNull())
		.addColumn("source", "text", (column) => column.notNull())
		.addColumn("release", "text", (column) => column.notNull())
		.addPrimaryKeyConstraint("address_interpolation_pk", ["element_type", "element_id"])
		.execute()

	await db.schema
		.createTable("address_point_place")
		.addColumn("address_rowid", "integer", (column) => column.notNull())
		.addColumn("place_id", "integer", (column) => column.notNull())
		.addPrimaryKeyConstraint("address_point_place_pk", ["address_rowid", "place_id"])
		.modifyEnd(sql`without rowid`)
		.execute()
}

function mergeTransformations(upstream: readonly string[] | undefined, local: readonly string[]): string[] {
	const seen = new Set<string>()
	const merged: string[] = []

	for (const step of [...(upstream ?? []), ...local]) {
		const trimmed = step.trim()

		if (!trimmed || seen.has(trimmed)) continue

		seen.add(trimmed)
		merged.push(trimmed)
	}

	return merged
}

/**
 * Builds and seals one country's OpenStreetMap address-point database from enriched staging rows.
 */
export async function writeStagingAddressPointsDatabase(
	options: BuildStagingAddressPointsOptions
): Promise<StagingAddressBuildCounts> {
	const log = options.log ?? (() => {})
	const country = options.country.trim().toLowerCase()
	const slug = options.slug?.trim().toLowerCase() || country
	const recover = options.recover ?? true
	const recoverRadiusKm = options.recoverRadiusKm ?? DEFAULT_STAGING_RECOVERY_RADIUS_KM
	const locale = streetLocaleForCountry(country)
	const outputPath = String(options.output)

	const localSteps = [
		...rooftopTransformations({ recover, recoverRadiusKm }),
		"preserve explicit addr:interpolation ways in address_interpolation",
		"preserve pre-assigned wof_ids in address_point_place",
		"compute res-6 layer_coverage from kept address rows",
	]

	const transformations = mergeTransformations(options.upstreamTransformations, localSteps)

	assertExtractProvenance(options.provenance, `osm-address-points-${country}-${slug}`)

	const manifest = osmAddressPointLayerManifest({
		country,
		slug,
		release: options.release,
		createdAt: options.createdAt,
		buildSHA: options.buildSHA,
		buildCmd: options.buildCmd,
		provenance: options.provenance,
		transformations,
	})

	const source = `openstreetmap:${country}`
	const recoverSource = `${source}#recovered`
	const recoveryIndex = recover && options.roads ? await buildStreetRecoveryIndexFromRoads(options.roads) : null

	if (recoveryIndex) {
		log(
			`${country}: recovery index holds ${recoveryIndex.size.toLocaleString()} road vertices ` +
				`(radius ${Math.round(recoverRadiusKm * 1000)} m)`
		)
	}

	const tmp = `${outputPath}.tmp-${process.pid}`

	await makeDirectories(dirname(outputPath))

	if (await pathExists(tmp)) {
		await removePath(tmp)
	}

	const counts: StagingAddressBuildCounts = {
		country: country.toUpperCase(),
		total: 0,
		written: 0,
		recovered: 0,
		interpolations: 0,
		bilingual: 0,
		noStreet: 0,
		badCoord: 0,
		wofLinks: 0,
		coverageCells: 0,
		bytes: 0,
	}

	const coverage = new Map<number, number>()

	try {
		using kdb = new DatabaseClient<StagingAddressPointDatabase>(tmp)

		kdb.exec("PRAGMA page_size=8192; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-2000000;")

		await createSpineAddressPointTables(kdb)
		await createCompanionAddressTables(kdb)

		const insertPoint = kdb.prepare(
			`INSERT INTO address_point VALUES (${SPINE_ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`
		)

		const insertPlace = kdb.prepare("INSERT OR IGNORE INTO address_point_place (address_rowid, place_id) VALUES (?, ?)")

		const insertInterpolation = kdb.prepare(
			"INSERT OR REPLACE INTO address_interpolation " +
				"(element_type, element_id, interpolation, street_norm, street_raw, postcode, locality_norm, lat, lon, h3_cell, wof_ids_json, source, release) " +
				"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
		)

		const BATCH = 50_000
		let pendingInBatch = 0

		kdb.exec("BEGIN")

		for await (const rec of options.addresses) {
			options.signal?.throwIfAborted()

			counts.total++

			if (!Number.isFinite(rec.lat) || !Number.isFinite(rec.lon)) {
				counts.badCoord++

				continue
			}

			const fullCell = latLngToCell(rec.lat, rec.lon, ADDRESS_POINT_H3_RESOLUTION)
			const h3Cell = shortCellToInt(fullCell)
			const coverageCell = shortCellToInt(cellToParent(fullCell, STAGING_COVERAGE_H3_RESOLUTION))
			const locality = rec.suburb ?? rec.city
			const localityNorm = locality ? normalizeLocalityForKey(locality) : null
			const postcode = rec.postcode?.trim() || null

			let street = rec.street?.trim() || null
			let rowSource = source
			let recoveredStreet = false

			if (!street && recoveryIndex) {
				const hit = recoveryIndex.nearest(rec.lon, rec.lat, recoverRadiusKm)

				if (hit) {
					street = hit.name
					rowSource = recoverSource
					recoveredStreet = true
				}
			}

			const streetNorms = street
				? [
						...new Set(
							streetNameForms(street)
								.map((form) => normalizeStreetForKeyLocale(form, streetLocaleForSurface(form, locale)))
								.filter((norm) => norm.length > 0)
						),
					]
				: []

			if (rec.interpolation) {
				insertInterpolation.run(
					rec.elementType,
					rec.elementID,
					rec.interpolation.trim(),
					streetNorms[0] ?? null,
					street,
					postcode,
					localityNorm,
					rec.lat,
					rec.lon,
					h3Cell,
					stringifyJSON(rec.wofIDs),
					rowSource,
					options.release
				)

				counts.interpolations++
				coverage.set(coverageCell, (coverage.get(coverageCell) ?? 0) + 1)

				pendingInBatch++
			}

			const number = rec.housenumber?.trim().toLowerCase() ?? ""

			if (!number) {
				if (pendingInBatch >= BATCH) {
					kdb.exec("COMMIT")
					kdb.exec("BEGIN")
					pendingInBatch = 0
				}

				continue
			}

			if (!street || !streetNorms.length) {
				counts.noStreet++

				continue
			}

			if (recoveredStreet) {
				counts.recovered++
			}

			const unit = rec.unit?.trim() || null

			for (const streetNorm of streetNorms) {
				const runResult = insertPoint.run(
					streetNorm,
					canonicalizeRouteKey(streetNorm),
					number,
					unit,
					postcode,
					localityNorm,
					street,
					rec.lat,
					rec.lon,
					rowSource,
					options.release,
					null,
					null,
					h3Cell
				)

				const addressRowID = Number(runResult.lastInsertRowid)

				for (const wofID of rec.wofIDs) {
					insertPlace.run(addressRowID, wofID)

					counts.wofLinks++
				}
			}

			if (streetNorms.length > 1) {
				counts.bilingual++
			}

			counts.written++
			coverage.set(coverageCell, (coverage.get(coverageCell) ?? 0) + 1)

			pendingInBatch++

			if (pendingInBatch >= BATCH) {
				kdb.exec("COMMIT")
				kdb.exec("BEGIN")
				pendingInBatch = 0
			}
		}

		kdb.exec("COMMIT")

		await createAddressPointIndexes(kdb)
		await createSpineAddressPointIndexes(kdb)
		await createStreetScopeIndex(kdb, locale, { country })
		await kdb.schema.createIndex("idx_ap_interp_street").on("address_interpolation").column("street_norm").execute()
		await kdb.schema.createIndex("idx_ap_place_id").on("address_point_place").column("place_id").execute()

		await writeLayerManifest(kdb, manifest)

		const cells = sourcePresentCoverageCells(coverage)

		await writeLayerCoverage(kdb, cells)

		counts.coverageCells = cells.length

		kdb.exec("ANALYZE")
	} catch (error) {
		await removePath(tmp).catch(() => {})

		throw error
	}

	await swapDatabaseIntoPlace(tmp, outputPath)
	await sealDatabase(outputPath)

	counts.bytes = await readFileSize(outputPath)

	return counts
}
