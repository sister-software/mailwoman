// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Build `postalcode-in-indiapost-<date>.db` from Department of Posts (India Post) PIN code
 * data published under Government Open Data License – India (`LicenseRef-GODL-India`).
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import type { LayerManifest } from "@mailwoman/core/layers"
import { indiaPostPINID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { LayerTier } from "@mailwoman/license/publication"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { isoDate } from "@mailwoman/sdk/values/time"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sealDatabase } from "@mailwoman/sqlite/sealed/db"
import type { PathBuilderLike } from "path-ts"

import {
	applyStagingPragmas,
	buildDatabaseFTS,
	freezeStagingDatabase,
	removeStagingArtifacts,
	vacuumDatabaseInto,
} from "#tools/pipeline/database/database-lifecycle"
import type { BuildFTSResult } from "#tools/pipeline/database/fts"
import {
	INDIA_POST_LICENSE,
	INDIA_POST_LICENSE_URL,
	INDIA_POST_RESOURCE_ID,
	INDIA_POST_SOURCE_URL,
	type IndiaPostParseStats,
	indiaPostAttribution,
	readIndiaPostPINRecords,
} from "#tools/pipeline/in/indiapost"
import { buildSHA, contributingLayerManifest, stampLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import { createDatabaseMetaTable, writeMetaRows } from "#tools/pipeline/postcode/geonames/tail"

const COUNTRY = "IN"

/**
 * Composes the `layer_manifest` for `postalcode-in-indiapost` at tier `shipped` under
 * `LicenseRef-GODL-India` (attribution and non-endorsement without share-alike terms).
 */
export function indiaPostLayerManifest(input: { version: string; now: Date }): LayerManifest {
	const dateLabel = isoDate(input.now)
	const year = input.now.getUTCFullYear()

	return contributingLayerManifest({
		name: "postalcode-in-indiapost",
		version: input.version,
		tier: LayerTier.Shipped,
		license: INDIA_POST_LICENSE,
		attribution: indiaPostAttribution(year, dateLabel),
		source: "Ministry of Communications, Department of Posts (India Post) via data.gov.in",
		sourceVintage: `${input.version} (resource ${INDIA_POST_RESOURCE_ID})`,
		buildCmd: "mailwoman gazetteer build postcode indiapost",
		buildSHA: buildSHA(repoRootPath()),
		createdAt: input.now.toISOString(),
		spineKeys: { wofID: "id" },
	})
}

/**
 * Options for {@link buildIndiaPostPINDatabase}.
 */
export interface BuildIndiaPostPINDatabaseOptions {
	/**
	 * Local path to the downloaded India Post All India Pincode Directory CSV
	 * (data.gov.in resource `5c2f62fe-5afa-4119-a499-fec9d604d5bd`).
	 */
	csvPath: PathBuilderLike
	/**
	 * Optional local path to the India Post All India Pincode Boundary GeoJSON.
	 */
	boundaryGeoJSONPath?: PathBuilderLike
	/**
	 * Optional WOF admin SQLite database used to validate India Post office coordinates
	 * against their declared Indian state (`region`) and district (`county`) extents.
	 */
	adminDBPath?: PathBuilderLike
	/**
	 * Output artifact path, defaulting to `<data-root>/db/wof/postalcode-in-indiapost-<YYYY-MM-DD>.db`.
	 */
	out?: PathBuilderLike
	/**
	 * Source release vintage string stamped into `layer_manifest` and `meta`.
	 */
	version?: string
	/**
	 * Build clock stamped into `meta.built_at` and default paths.
	 */
	now?: Date
	onPhase?: (phase: string, detail?: string) => void
}

/**
 * Build receipt returned by {@link buildIndiaPostPINDatabase}.
 */
export interface BuildIndiaPostPINDatabaseResult {
	out: string
	inserted: number
	stats: IndiaPostParseStats
	ancestorRows: number
	ftsRows: number
	bboxRows: number
	sealed: boolean
}

/**
 * Builds the sealed India Post PIN code SQLite database with deterministic synthetic
 * IDs (`indiaPostPINID`), per-PIN centroids, and bounding boxes.
 */
export async function buildIndiaPostPINDatabase(
	options: BuildIndiaPostPINDatabaseOptions
): Promise<BuildIndiaPostPINDatabaseResult> {
	const phase = options.onPhase ?? (() => {})
	const now = options.now ?? new Date()
	const stamp = isoDate(now)
	const version = options.version ?? stamp
	const out = (options.out ?? wofDatabasePath(`postalcode-in-indiapost-${stamp}.db`)).toString()

	phase("parse", String(options.csvPath))

	const { records, stats } = await readIndiaPostPINRecords({
		csvPath: options.csvPath,
		...(options.boundaryGeoJSONPath ? { boundaryGeoJSONPath: options.boundaryGeoJSONPath } : {}),
		...(options.adminDBPath ? { adminDBPath: options.adminDBPath } : {}),
	})

	if (!records.length) {
		throw new Error(`buildIndiaPostPINDatabase: zero located PIN records parsed from ${options.csvPath}`)
	}

	const {
		unifiedSchema: { createUnifiedSchema, createUnifiedIndexes, populateAncestors },
	} = await allKeyed({
		unifiedSchema: import("@mailwoman/resolver-wof-sqlite/schema/unified"),
	})

	const ingestPath = `${out}.ingest`
	await removeStagingArtifacts(ingestPath)

	phase("staging", ingestPath)

	let ancestorRows: number

	{
		using db = new DatabaseClient<WOFDatabase>(ingestPath)

		applyStagingPragmas(db)
		await createUnifiedSchema(db)

		const sprInsert = db.prepare(
			`INSERT OR REPLACE INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified) VALUES (?, -1, ?, 'postalcode', '${COUNTRY}', ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 0)`
		)

		const namesInsert = db.prepare(
			`INSERT INTO names (id, name, placetype, country, language, lastmodified) VALUES (?, ?, 'postalcode', '${COUNTRY}', '', 0)`
		)

		phase("ingest", `${records.length.toLocaleString()} distinct Indian PINs`)
		db.exec("BEGIN")

		for (const record of records) {
			const id = indiaPostPINID(record.pincode)

			sprInsert.run(
				id,
				record.pincode,
				record.latitude,
				record.longitude,
				record.minLat,
				record.minLon,
				record.maxLat,
				record.maxLon
			)

			namesInsert.run(id, record.pincode)

			// India Post frequently prints a space between the sorting-district prefix and delivery suffix (`560 092`).
			namesInsert.run(id, `${record.pincode.slice(0, 3)} ${record.pincode.slice(3)}`)
		}

		db.exec("COMMIT")

		phase("ancestors")
		ancestorRows = populateAncestors(db)

		phase("indexes")
		await createUnifiedIndexes(db)

		phase("meta")
		await createDatabaseMetaTable(db)

		await writeMetaRows(db, [
			["source", "Department of Posts (India Post) All India Pincode Directory"],
			["resource_id", INDIA_POST_RESOURCE_ID],
			["source_url", INDIA_POST_SOURCE_URL],
			["license", INDIA_POST_LICENSE],
			["license_url", INDIA_POST_LICENSE_URL],
			["attribution", indiaPostAttribution(now.getUTCFullYear(), stamp)],
			["version", version],
			["built_at", now.toISOString()],
			["distinct_pins", String(records.length)],
			["offices_read", String(stats.read)],
			["offices_located", String(stats.validCoordinates)],
			["offices_dropped_outside_state", String(stats.skippedOutsideState)],
			["offices_dropped_outside_district", String(stats.skippedOutsideDistrict)],
			["polygon_bboxes_applied", String(stats.polygonBboxesApplied)],
		])

		phase("freeze")
		freezeStagingDatabase(db)

		phase("vacuum", out)
		await vacuumDatabaseInto(db, out)
	}

	await removeStagingArtifacts(ingestPath)

	phase("fts")
	const fts: BuildFTSResult = await buildDatabaseFTS(out, (path) => new DatabaseClient<WOFDatabase>(path), phase)

	phase("layer-manifest")
	await stampLayerManifest(out, indiaPostLayerManifest({ version, now }))

	phase("seal")
	await sealDatabase(out)

	return {
		out,
		inserted: records.length,
		stats,
		ancestorRows,
		ftsRows: fts.ftsRows,
		bboxRows: fts.bboxRows,
		sealed: true,
	}
}
