// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds one region's address layer, `lookup.db` and `detail.db`, from a stream of address records.
 *
 *   Records are staged once into a scratch database with one row per key they answer.
 *   Each key table is then written in key order with `INSERT … SELECT … ORDER BY`,
 *   so its B-tree pages hold contiguous keys.
 */

import { ByteFormatter } from "@mailwoman/core/fs/formatters"
import { readFilesystemSpace, statPath } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, removePathIfPresent } from "@mailwoman/core/fs/writers"
import { type CoverageCell, sourcePresentCoverageCells } from "@mailwoman/core/layers"
import { type LayerManifest, writeLayerCoverage, writeLayerManifest } from "@mailwoman/core/layers/manifest"
import { createLayerCoverageTable, createLayerManifestTable } from "@mailwoman/core/layers/schema"
import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { canonicalJSON, parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { CoverageBasis } from "@mailwoman/evidence"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { latLngToCell } from "@sister.software/h3"
import { type Kysely, sql } from "kysely"
import { basename, dirname, resolvePath, type PathBuilderLike } from "path-ts"

import {
	ADDRESS_DUPLICATE_STACK_LIMIT,
	type AddressDuplicateRule,
	type DuplicateCandidate,
	isDuplicateAddress,
	isNearbyDuplicateAddress,
} from "#address/duplicate"
import { addressPostcodeKey } from "#address/keys/postcode"
import {
	ADDRESS_SCOPED_KEY_TABLES,
	ADDRESS_STREET_ALIAS_TABLES,
	ADDRESS_STREET_TABLES,
	type AddressDetailDatabase,
	type AddressLookupDatabase,
	createAddressDetailTable,
	createAddressPlaceKeyTable,
	createAddressRegionKeyTable,
	createAddressScopedKeyTable,
	createAddressSourceTable,
	createAddressStreetAliasTable,
	createAddressStreetTable,
} from "#address/keys/schema"
import type { AddressRecord } from "#address/record"
import { addressPointStacksSQL } from "#address/stack"
import {
	canonicalStreetKey,
	STREET_KEY_VERSION,
	STREET_KEY_VERSION_TRANSFORMATION_PREFIX,
} from "#labels/street/canonical"
import { streetLocaleForCountry } from "#labels/street/locale"

/**
 * The SQLite page size of both files.
 *
 * At 8 KiB a key hit read 4 pages in 3 range chunks on the Wisconsin prototype.
 */
export const ADDRESS_LAYER_PAGE_SIZE = 8192

/**
 * The H3 resolution `layer_coverage` counts points at, about 36 km² per cell.
 */
export const ADDRESS_LAYER_COVERAGE_RESOLUTION = 6

/**
 * The provenance a caller states for the layer it builds.
 *
 * The build supplies the schema version, the spine keys and the per-source record counts.
 */
export type AddressLayerManifest = Omit<LayerManifest, "schemaVersion" | "spineKeys" | "sourceRecords">

/**
 * The level each staged key row answers.
 * Each level is written to the key table of the same name.
 */
const StagedLevel = {
	Postcode: "key_postcode",
	Locality: "key_locality",
	Place: "key_place",
	Subregion: "key_subregion",
	Region: "key_region",
} as const

type StagedLevel = (typeof StagedLevel)[keyof typeof StagedLevel]

/**
 * The scratch schema: every key row an address answers, and every address's detail row.
 */
interface StagingDatabase extends AddressDetailDatabase {
	stage: {
		level: StagedLevel
		scope: string
		street: string
		number: string
		address_id: number
		lat: number
		lon: number
		source_id: number
	}
	source_ids: {
		name: string
		source_id: number
	}
	stage_alias: {
		address_id: number
		alias_raw: string
		status: AddressLifecycleStatus | null
		superseded_by: string | null
	}
}

/**
 * One keyed read a build must answer: a street and number under one level's scope.
 *
 * `scope` is ignored for `key_region`, which has none.
 */
export interface AddressLayerReadCheck {
	table: StagedLevel
	scope: string
	street: string
	number: string
}

/**
 * What a source's rows are published under, from the register.
 */
export interface AddressSourceTerms {
	license: string | null
	authority: string | null
	/**
	 * When `true`, marks this source with `has_external_ids = 1` in `lookup.db.source`
	 * so single-hit lookups read `detail.db` to project `sourceRecordID` and `externalIDs`.
	 */
	projectRecordIDs?: boolean
}

export interface BuildAddressLayerOptions {
	records: AsyncIterable<AddressRecord>
	/**
	 * The terms of each source id the records hold.
	 * A record whose source has no entry stops the build.
	 */
	sources: ReadonlyMap<string, AddressSourceTerms>
	/**
	 * The `layer_manifest` row `lookup.db` holds.
	 */
	manifest: AddressLayerManifest
	/**
	 * Keyed reads the finished `lookup.db` must answer before it is sealed,
	 * such as a known address at each level.
	 */
	checks?: readonly AddressLayerReadCheck[]
	lookupPath: PathBuilderLike
	detailPath: PathBuilderLike
	/**
	 * Where the staging database is written, the largest file a build makes.
	 *
	 * It defaults to beside `lookupPath`.
	 * A directory on another disk keeps that file off the layer's disk.
	 */
	stagingDirectory?: PathBuilderLike
	/**
	 * Helper threads SQLite may use for each large sort: the staged key groups
	 * and every key table's `INSERT … SELECT … ORDER BY`.
	 *
	 * SQLite starts each connection with none and caps the count at its compile-time
	 * `SQLITE_MAX_WORKER_THREADS`, 8 in Node's build.
	 * The sorted output is the same with any count.
	 *
	 * @defaultValue 0
	 */
	sortThreads?: number
	/**
	 * Called after every millionth record with the count staged so far.
	 */
	onProgress?: (records: number) => void
	/**
	 * Returns why a record is left out of the layer, such as `outside-subdivision`, or `null` to keep it.
	 *
	 * Each refusal is counted in the summary under its source and reason.
	 */
	refuseRecord?: (record: AddressRecord) => string | null
	/**
	 * The most distinct street-and-number pairs one source may place at one point, rounded to 1e-5 degrees.
	 *
	 * The records at a point over this limit are left out under the reason `stacked-point`.
	 *
	 * @defaultValue {@linkcode ADDRESS_LAYER_STACK_LIMIT}
	 */
	stackLimit?: number
	/**
	 * Drops each record that repeats a higher-ranked source's record of the same postcode key,
	 * by {@link isDuplicateAddress}, under the reason `duplicate`.
	 * Without it every source's record is kept.
	 */
	duplicates?: AddressDuplicateRule
	/**
	 * Computes `layer_coverage` from per-`admin_code` certification flags (`detail.db.certified`).
	 *
	 * A cell is marked `designated` only when every point's `admin_code` is fully certified.
	 * French BAN builds enable this so `lookup.db` matches BAN's street-centroid coverage.
	 */
	certifiedCoverage?: boolean
}

/**
 * The most distinct addresses one source may place at one point before the layer refuses them all.
 *
 * Across the 2026-11-08 US layer, point counts fall bin by bin from 2 to 1,000 addresses per point,
 * and four points lie above 1,000: two hold 1,004 and 1,653 addresses, and two hold 10,525 and 12,868.
 */
export const ADDRESS_LAYER_STACK_LIMIT = 1000

/**
 * The counts one build wrote.
 * Its checks compare them against the tables.
 */
export interface AddressLayerBuildSummary {
	records: number
	/**
	 * Key rows written per key table.
	 */
	keys: Record<StagedLevel, number>
	/**
	 * Records per source id.
	 */
	sources: Record<string, number>
	/**
	 * Locality names per record, the duplication the per-form keys cost.
	 */
	localityFormsPerRecord: number
	/**
	 * Points per H3 cell at {@link ADDRESS_LAYER_COVERAGE_RESOLUTION}, keyed by the cell's short integer form.
	 */
	coverage: ReadonlyMap<number, number>
	/**
	 * Records left out of the layer, per source id and reason.
	 */
	refused: Record<string, Record<string, number>>
	/**
	 * Post-vacuum B-tree depth of each key table in `lookup.db` (`0` when the table holds zero rows),
	 * measured through SQLite's `dbstat` virtual table so each build reports pages per B-tree descent.
	 */
	tableDepths: Record<StagedLevel, number>
}

async function createStagingTables(db: Kysely<StagingDatabase>): Promise<void> {
	await db.schema
		.createTable("stage")
		.addColumn("level", "text", (c) => c.notNull())
		.addColumn("scope", "text", (c) => c.notNull())
		.addColumn("street", "text", (c) => c.notNull())
		.addColumn("number", "text", (c) => c.notNull())
		.addColumn("address_id", "integer", (c) => c.notNull())
		.addColumn("lat", "real", (c) => c.notNull())
		.addColumn("lon", "real", (c) => c.notNull())
		.addColumn("source_id", "integer", (c) => c.notNull())
		.execute()

	await db.schema
		.createTable("source_ids")
		.addColumn("name", "text", (c) => c.notNull())
		.addColumn("source_id", "integer", (c) => c.notNull())
		.execute()

	await db.schema
		.createTable("stage_alias")
		.addColumn("address_id", "integer", (c) => c.notNull())
		.addColumn("alias_raw", "text", (c) => c.notNull())
		.addColumn("status", "text")
		.addColumn("superseded_by", "text")
		.execute()

	await createAddressDetailTable(db)
}

/**
 * Stages every record, then writes `lookup.db` and `detail.db` beside their targets
 * and swaps each into place.
 *
 * @throws When a record's source has no entry in `sources`, or when a key table's
 * row count differs from the rows staged for its level.
 */
export async function buildAddressLayer(options: BuildAddressLayerOptions): Promise<AddressLayerBuildSummary> {
	const stagingName = `${basename(options.lookupPath.toString())}.stage-${process.pid}`

	const stagingPath = options.stagingDirectory
		? resolvePath(options.stagingDirectory, stagingName)
		: `${options.lookupPath}.stage-${process.pid}`

	if (options.stagingDirectory) {
		await makeDirectories(options.stagingDirectory)
	}

	await Promise.all([makeDirectories(dirname(options.lookupPath)), makeDirectories(dirname(options.detailPath))])
	await removePathIfPresent(stagingPath)

	try {
		const summary = await stageRecords(options, stagingPath)
		const threads = sortThreadsPragma(options.sortThreads)

		await assertOutputSpace(options.lookupPath, stagingPath)

		await writeLookup(
			options.lookupPath,
			stagingPath,
			summary,
			options.sources,
			options.manifest,
			options.checks ?? [],
			threads,
			Boolean(options.certifiedCoverage)
		)

		await writeDetail(options.detailPath, stagingPath, summary, threads)

		summary.tableDepths = measureKeyTableDepths(options.lookupPath, summary.keys)

		return summary
	} finally {
		await removePathIfPresent(stagingPath)
	}
}

/**
 * The `PRAGMA threads` statement for `count` sorter helper threads, a whole number from 0.
 */
function sortThreadsPragma(count: number | undefined): string {
	return `PRAGMA threads = ${Math.max(0, Math.floor(count ?? 0))}`
}

/**
 * Throws before `lookup.db` and `detail.db` are written when their filesystem has
 * less free space than the staging database occupies.
 *
 * The staging database holds every row both files are written from, so its size bounds what they need.
 * A shortfall found here stops the build with the space it needs.
 *
 * Without the check, SQLite reports `database or disk is full` partway through writing.
 */
async function assertOutputSpace(lookupPath: PathBuilderLike, stagingPath: string): Promise<void> {
	const needed = (await statPath(stagingPath)).size
	const space = await readFilesystemSpace(dirname(lookupPath))

	if (space.availableBytes < needed) {
		throw new Error(
			`${space.measuredAt} has ${ByteFormatter.formatIEC(space.availableBytes)} free, and writing ` +
				`${basename(lookupPath.toString())} and detail.db from the staging database ${stagingPath} needs up to ` +
				`${ByteFormatter.formatIEC(needed)}. Free space on that filesystem and build again.`
		)
	}
}

async function stageRecords(options: BuildAddressLayerOptions, stagingPath: string): Promise<AddressLayerBuildSummary> {
	using db = new DatabaseClient<StagingDatabase>(stagingPath)

	db.exec(
		`PRAGMA page_size = ${ADDRESS_LAYER_PAGE_SIZE}; PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA cache_size = -400000;`
	)

	db.exec(sortThreadsPragma(options.sortThreads))

	await createStagingTables(db)

	const stage = db.prepare("INSERT INTO stage VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
	const stageAlias = db.prepare("INSERT INTO stage_alias VALUES (?, ?, ?, ?)")
	const detail = db.prepare("INSERT INTO address VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
	const sourceIDs = new Map<string, number>()

	const keys: Record<StagedLevel, number> = {
		key_postcode: 0,
		key_locality: 0,
		key_place: 0,
		key_subregion: 0,
		key_region: 0,
	}

	const sources: Record<string, number> = {}
	const coverage = new Map<number, number>()
	const refused: Record<string, Record<string, number>> = {}
	let records = 0
	let localityNames = 0

	const refuse = (source: string, reason: string, count = 1) => {
		const bySource = (refused[source] ??= {})

		bySource[reason] = (bySource[reason] ?? 0) + count
	}

	db.exec("BEGIN")

	for await (const record of options.records) {
		if (!options.sources.has(record.source)) {
			throw new Error(
				`address record ${record.sourceRecordID} has source ${record.source}, which the build lists no terms for`
			)
		}

		const reason = options.refuseRecord?.(record)

		if (reason) {
			refuse(record.source, reason)

			continue
		}

		let sourceID = sourceIDs.get(record.source)

		if (sourceID == null) {
			sourceID = sourceIDs.size + 1
			sourceIDs.set(record.source, sourceID)
		}

		const addressID = ++records

		sources[record.source] = (sources[record.source] ?? 0) + 1

		const put = (level: StagedLevel, scope: string) => {
			stage.run(level, scope, record.streetKey, record.number, addressID, record.lat, record.lon, sourceID)

			keys[level]++
		}

		const postcode = addressPostcodeKey(record.country, record.postcode)

		if (postcode) {
			put(StagedLevel.Postcode, postcode)
		}

		for (const name of record.names) {
			if (name.level === "locality" || name.level === "dependent_locality") {
				put(StagedLevel.Locality, name.key)

				localityNames++
			} else if (name.level === "subregion") {
				put(StagedLevel.Subregion, name.key)
			}
		}

		if (record.placeIDs?.length) {
			const seenPlaces = new Set<number>()

			for (const wofID of record.placeIDs) {
				if (!Number.isSafeInteger(wofID) || wofID <= 0 || seenPlaces.has(wofID)) continue

				seenPlaces.add(wofID)
				put(StagedLevel.Place, String(wofID))
			}
		}

		put(StagedLevel.Region, "")

		const cell = shortCellToInt(latLngToCell(record.lat, record.lon, ADDRESS_LAYER_COVERAGE_RESOLUTION))

		coverage.set(cell, (coverage.get(cell) ?? 0) + 1)

		const externalIDEntries: Array<[string, string]> = []

		if (record.externalIDs) {
			for (const [key, value] of Object.entries(record.externalIDs)) {
				const trimmed = value?.trim()

				if (key.trim() && trimmed) {
					externalIDEntries.push([key.trim(), trimmed])
				}
			}
		}

		const externalIDsJSON = externalIDEntries.length ? canonicalJSON(Object.fromEntries(externalIDEntries)) : null

		detail.run(
			addressID,
			sourceID,
			record.sourceRecordID,
			record.country,
			record.number,
			record.unit,
			record.streetRaw,
			record.postcode,
			stringifyJSON(record.names.map(({ level, form, value }) => ({ level, form, value }))),
			record.adminCode,
			record.lat,
			record.lon,
			record.placement,
			record.authority,
			record.status ?? null,
			record.supersededBy ?? null,
			externalIDsJSON,
			record.certified ?? null
		)

		if (record.streetAliases?.length) {
			for (const alias of record.streetAliases) {
				const aliasName = alias.name.trim()

				if (!aliasName) continue

				const aliasStatus = alias.status ?? null

				const supersededBy =
					alias.supersededBy?.trim() ||
					(aliasStatus === AddressLifecycleStatus.Retired || aliasStatus === AddressLifecycleStatus.Historical
						? record.streetRaw
						: null)

				stageAlias.run(addressID, aliasName, aliasStatus, supersededBy)
			}
		}

		if (records % 200_000 === 0) {
			db.exec("COMMIT; BEGIN")
		}

		if (records % 1_000_000 === 0) {
			options.onProgress?.(records)
		}
	}

	db.exec("COMMIT")

	const sourceRow = db.prepare("INSERT INTO source_ids VALUES (?, ?)")

	for (const [name, id] of sourceIDs) {
		sourceRow.run(name, id)
	}

	const sourceNames = new Map([...sourceIDs].map(([name, id]) => [id, name]))

	// Removes the records a temporary table lists from the staged keys and details,
	// counts them under `reason`, and lowers the counts the build's checks compare to match.
	// The rows are streamed: one state can drop tens of millions of repeats,
	// more than fit in the heap as objects.
	const drop = (table: string, reason: string) => {
		let dropped = 0

		for (const row of db
			.prepare(`SELECT a.source_id, a.lat, a.lon FROM ${table} t JOIN address a USING (address_id)`)
			.iterate() as Iterable<{
			source_id: number
			lat: number
			lon: number
		}>) {
			dropped++

			const source = sourceNames.get(row.source_id)!
			const cell = shortCellToInt(latLngToCell(row.lat, row.lon, ADDRESS_LAYER_COVERAGE_RESOLUTION))
			const remaining = (coverage.get(cell) ?? 0) - 1

			if (remaining > 0) {
				coverage.set(cell, remaining)
			} else {
				coverage.delete(cell)
			}

			sources[source] = (sources[source] ?? 0) - 1
			refuse(source, reason)
		}

		for (const { level, n } of db
			.prepare(
				`SELECT level, count(*) AS n FROM stage WHERE address_id IN (SELECT address_id FROM ${table}) GROUP BY level`
			)
			.all() as Array<{ level: StagedLevel; n: number }>) {
			keys[level] -= n
		}

		db.exec(`DELETE FROM stage WHERE address_id IN (SELECT address_id FROM ${table})`)
		db.exec(`DELETE FROM stage_alias WHERE address_id IN (SELECT address_id FROM ${table})`)
		db.exec(`DELETE FROM address WHERE address_id IN (SELECT address_id FROM ${table})`)
		db.exec(`DROP TABLE ${table}`)
		records -= dropped
	}

	// A point one source shares among more than `stackLimit` addresses locates none of them.
	db.exec(`CREATE TEMP TABLE stacked AS
		SELECT address_id FROM address
		WHERE (source_id, round(lat, 5), round(lon, 5)) IN (
			SELECT source_id, la, lo FROM (${addressPointStacksSQL(options.stackLimit ?? ADDRESS_LAYER_STACK_LIMIT)}))`)

	drop("stacked", "stacked-point")

	if (options.duplicates) {
		markDuplicates(db, options.duplicates, sourceNames)
		drop("duplicate", "duplicate")
	}

	return {
		records,
		keys,
		sources,
		localityFormsPerRecord: records ? localityNames / records : 0,
		coverage,
		refused,
		tableDepths: {
			key_postcode: 0,
			key_locality: 0,
			key_place: 0,
			key_subregion: 0,
			key_region: 0,
		},
	}
}

/**
 * Lists in a temporary `duplicate` table every staged record that repeats a higher-ranked
 * record of its postcode key group, by {@link isDuplicateAddress}.
 * Only groups holding two or more sources are read.
 */
function markDuplicates(
	db: DatabaseClient<StagingDatabase>,
	rule: AddressDuplicateRule,
	sourceNames: ReadonlyMap<number, string>
): void {
	// SQLite rounds the points for both the stack count and the join, so a record meets its own point's count.
	db.exec(`CREATE TEMP TABLE stack AS ${addressPointStacksSQL(ADDRESS_DUPLICATE_STACK_LIMIT)}`)

	db.exec("CREATE INDEX temp.stack_point ON stack (source_id, la, lo)")
	db.exec("CREATE TEMP TABLE duplicate (address_id INTEGER PRIMARY KEY)")

	const mark = db.prepare("INSERT OR IGNORE INTO duplicate VALUES (?)")

	type Member = DuplicateCandidate & { addressID: number; rank: number; postcode: boolean }

	// Reads each street-and-number group the query yields, in key order, and marks every
	// lower-ranked member that `repeats` judges a repeat of a higher-ranked one.
	const settleGroups = (query: string, repeats: (higher: Member, lower: Member) => boolean) => {
		let group: Member[] = []
		let key = ""

		const settle = () => {
			for (const lower of group) {
				if (group.some((higher) => higher.rank < lower.rank && repeats(higher, lower))) {
					mark.run(lower.addressID)
				}
			}
		}

		for (const row of db.prepare(query).iterate() as Iterable<{
			scope: string
			street: string
			key_number: string
			address_id: number
			source_id: number
			unit: string | null
			number: string
			street_raw: string
			names: string
			lat: number
			lon: number
			stack: number
			postcode: number
		}>) {
			const rowKey = `${row.scope}|${row.street}|${row.key_number}`

			if (rowKey !== key) {
				settle()
				group = []
				key = rowKey
			}

			const source = sourceNames.get(row.source_id)!
			const names = parseJSONStrict<Array<{ level: string; value: string }>>(row.names)

			group.push({
				addressID: row.address_id,
				rank: rule.rank(source),
				source,
				unit: row.unit,
				number: row.number,
				streetRaw: row.street_raw,
				localities: names.filter((name) => name.level === "locality").map((name) => name.value),
				lat: row.lat,
				lon: row.lon,
				stack: row.stack,
				postcode: row.postcode === 1,
			})
		}

		settle()
	}

	const memberColumns = `s.scope, s.street, s.number AS key_number, a.address_id, a.source_id, a.unit, a.number,
		a.street_raw, a.names, a.lat, a.lon, coalesce(k.n, 1) AS stack`

	const stackJoin =
		"LEFT JOIN stack k ON k.source_id = a.source_id AND k.la = round(a.lat, 5) AND k.lo = round(a.lon, 5)"

	db.exec("BEGIN")

	settleGroups(
		`SELECT ${memberColumns}, 1 AS postcode
		 FROM stage s JOIN address a ON a.address_id = s.address_id ${stackJoin}
		 WHERE s.level = '${StagedLevel.Postcode}' AND (s.scope, s.street, s.number) IN (
			SELECT scope, street, number FROM stage WHERE level = '${StagedLevel.Postcode}'
			GROUP BY 1, 2, 3 HAVING count(DISTINCT source_id) > 1)
		 ORDER BY s.scope, s.street, s.number`,
		(higher, lower) => isDuplicateAddress(rule, higher, lower)
	)

	// A record with no postcode key shares no postcode group, so it is compared at the region level
	// with every record of its street and number, and repeats one only when their points are near.
	db.exec(
		`CREATE TEMP TABLE keyed (address_id INTEGER PRIMARY KEY);
		 INSERT OR IGNORE INTO keyed SELECT address_id FROM stage WHERE level = '${StagedLevel.Postcode}'`
	)

	settleGroups(
		`SELECT ${memberColumns}, p.address_id IS NOT NULL AS postcode
		 FROM stage s JOIN address a ON a.address_id = s.address_id ${stackJoin}
		 LEFT JOIN keyed p ON p.address_id = s.address_id
		 WHERE s.level = '${StagedLevel.Region}' AND (s.street, s.number) IN (
			SELECT g.street, g.number FROM stage g LEFT JOIN keyed q ON q.address_id = g.address_id
			WHERE g.level = '${StagedLevel.Region}'
			GROUP BY 1, 2 HAVING count(DISTINCT g.source_id) > 1 AND count(q.address_id) < count(*))
		 ORDER BY s.street, s.number`,
		(higher, lower) => !(higher.postcode && lower.postcode) && isNearbyDuplicateAddress(rule, higher, lower)
	)

	db.exec("DROP TABLE keyed")
	db.exec("COMMIT")
	db.exec("DROP TABLE stack")
}

function computeCertifiedCoverageCells(db: DatabaseClient<AddressLookupDatabase>): CoverageCell[] {
	const wholeAdminCodes = new Set<string>()

	for (const row of db
		.prepare(
			"SELECT admin_code, MIN(COALESCE(certified, -1)) AS minimum FROM staged.address " +
				"WHERE admin_code IS NOT NULL GROUP BY admin_code"
		)
		.iterate() as Iterable<{ admin_code: string; minimum: number }>) {
		if (row.minimum === 1) {
			wholeAdminCodes.add(row.admin_code)
		}
	}

	const cells = new Map<number, { observedRows: number; allWhole: boolean }>()

	for (const row of db.prepare("SELECT lat, lon, admin_code FROM staged.address").iterate() as Iterable<{
		lat: number
		lon: number
		admin_code: string | null
	}>) {
		const h3Cell = shortCellToInt(latLngToCell(row.lat, row.lon, ADDRESS_LAYER_COVERAGE_RESOLUTION))
		const entry = cells.get(h3Cell) ?? { observedRows: 0, allWhole: true }

		entry.observedRows++
		entry.allWhole &&= row.admin_code !== null && wholeAdminCodes.has(row.admin_code)
		cells.set(h3Cell, entry)
	}

	return [...cells]
		.map(([h3Cell, entry]) => ({
			h3Cell,
			completeness: 1,
			basis: entry.allWhole ? CoverageBasis.Designated : CoverageBasis.SourcePresent,
			observedRows: entry.observedRows,
		}))
		.toSorted((left, right) => left.h3Cell - right.h3Cell)
}

async function writeLookup(
	lookupPath: PathBuilderLike,
	stagingPath: string,
	summary: AddressLayerBuildSummary,
	terms: ReadonlyMap<string, AddressSourceTerms>,
	manifest: AddressLayerManifest,
	checks: readonly AddressLayerReadCheck[],
	threads: string,
	certifiedCoverage: boolean
): Promise<void> {
	let computedCertifiedCells: CoverageCell[] | null = null

	await buildSealedArtifact<AddressLookupDatabase, true, void>({
		out: lookupPath,
		createTables: async (db) => {
			db.exec(`PRAGMA page_size = ${ADDRESS_LAYER_PAGE_SIZE}`)
			db.exec(threads)
			await createLayerManifestTable(db)
			await createLayerCoverageTable(db)
			await createAddressSourceTable(db)

			for (const table of ADDRESS_SCOPED_KEY_TABLES) {
				await createAddressScopedKeyTable(db, table)
			}

			await createAddressPlaceKeyTable(db)
			await createAddressRegionKeyTable(db)

			for (const table of ADDRESS_STREET_TABLES) {
				await createAddressStreetTable(db, table)
			}

			for (const table of ADDRESS_STREET_ALIAS_TABLES) {
				await createAddressStreetAliasTable(db, table)
			}
		},
		ingest: async (db) => {
			db.exec(`ATTACH DATABASE '${stagingPath.replaceAll("'", "''")}' AS staged`)

			db.function("canonical_street_key", { deterministic: true }, (streetRaw: unknown, country: unknown): string => {
				if (typeof streetRaw !== "string" || !streetRaw) return ""

				const locale = streetLocaleForCountry(typeof country === "string" ? country : "")

				return canonicalStreetKey(streetRaw, locale).key
			})

			const insertSource = db.prepare("INSERT INTO source VALUES (?, ?, ?, ?, ?, ?)")

			const sourcesWithExternalIDs = new Set<number>(
				(
					db.prepare("SELECT DISTINCT source_id FROM staged.address WHERE external_ids IS NOT NULL").all() as Array<{
						source_id: number
					}>
				).map((row) => Number(row.source_id))
			)

			const ids = db.prepare("SELECT name, source_id FROM staged.source_ids ORDER BY source_id").all() as Array<{
				name: string
				source_id: number
			}>

			for (const { name, source_id } of ids) {
				const term = terms.get(name)!
				const hasExternalIDs = term.projectRecordIDs || sourcesWithExternalIDs.has(source_id) ? 1 : 0

				insertSource.run(source_id, name, term.license, term.authority, summary.sources[name] ?? 0, hasExternalIDs)
			}

			// A record's locality and dependent-locality names can share a key,
			// so a key row repeated for one address is written once.
			for (const table of ADDRESS_SCOPED_KEY_TABLES) {
				db.exec(
					`INSERT OR IGNORE INTO ${table} SELECT scope, street, number, address_id, lat, lon, source_id
					 FROM staged.stage WHERE level = '${table}' ORDER BY scope, street, number, address_id`
				)
			}

			db.exec(
				`INSERT OR IGNORE INTO key_place SELECT CAST(scope AS INTEGER), street, number, address_id, lat, lon, source_id
				 FROM staged.stage WHERE level = 'key_place' ORDER BY CAST(scope AS INTEGER), street, number, address_id`
			)

			db.exec(
				`INSERT OR IGNORE INTO key_region SELECT street, number, address_id, lat, lon, source_id
				 FROM staged.stage WHERE level = 'key_region' ORDER BY street, number, address_id`
			)

			for (const [table, level] of [
				["street_postcode", "key_postcode"],
				["street_locality", "key_locality"],
				["street_place", "key_place"],
			] as const) {
				db.exec(
					`INSERT INTO ${table} SELECT scope, street, avg(lat), avg(lon), min(lat), max(lat), min(lon), max(lon), count(*)
					 FROM staged.stage WHERE level = '${level}' GROUP BY scope, street ORDER BY scope, street`
				)
			}

			for (const [table, level] of [
				["street_alias_postcode", "key_postcode"],
				["street_alias_locality", "key_locality"],
			] as const) {
				db.exec(
					`INSERT OR IGNORE INTO ${table} (scope, street_canon, street, status, superseded_by)
					 SELECT scope, street_canon, street, status, superseded_by FROM (
					   SELECT scope, canonical_street_key(street_raw, country) AS street_canon, street, status, superseded_by
					   FROM (
					     SELECT DISTINCT s.scope, s.street, a.street_raw, a.country, a.status, a.superseded_by
					     FROM staged.stage s JOIN staged.address a USING (address_id)
					     WHERE s.level = '${level}'
					   )
					 )
					 WHERE street_canon != ''
					 ORDER BY scope, street_canon, street`
				)

				db.exec(
					`INSERT OR IGNORE INTO ${table} (scope, street_canon, street, status, superseded_by)
					 SELECT scope, street_canon, street, status, superseded_by FROM (
					   SELECT scope, canonical_street_key(alias_raw, country) AS street_canon, street, status, superseded_by
					   FROM (
					     SELECT DISTINCT s.scope, s.street, sa.alias_raw, a.country, sa.status, sa.superseded_by
					     FROM staged.stage s
					     JOIN staged.address a USING (address_id)
					     JOIN staged.stage_alias sa USING (address_id)
					     WHERE s.level = '${level}'
					   )
					 )
					 WHERE street_canon != ''
					 ORDER BY scope, street_canon, street`
				)
			}

			if (certifiedCoverage) {
				computedCertifiedCells = computeCertifiedCoverageCells(db)
			}

			db.exec("DETACH DATABASE staged")

			return true
		},
		finish: async (db) => {
			for (const table of [...ADDRESS_SCOPED_KEY_TABLES, "key_place", "key_region"] as const) {
				const { count } = (await db
					.selectFrom(table)
					.select(sql<number>`count(*)`.as("count"))
					.executeTakeFirstOrThrow()) as { count: number }

				if (count > summary.keys[table]) {
					throw new Error(`${table} holds ${count} rows, more than the ${summary.keys[table]} staged for it`)
				}
			}

			const unanswered = checks.filter((check) => {
				const row =
					check.table === StagedLevel.Region
						? db
								.prepare("SELECT 1 FROM key_region WHERE street = ? AND number = ? LIMIT 1")
								.get(check.street, check.number)
						: check.table === StagedLevel.Place
							? db
									.prepare("SELECT 1 FROM key_place WHERE wof_id = ? AND street = ? AND number = ? LIMIT 1")
									.get(Number(check.scope), check.street, check.number)
							: db
									.prepare(`SELECT 1 FROM ${check.table} WHERE scope = ? AND street = ? AND number = ? LIMIT 1`)
									.get(check.scope, check.street, check.number)

				return row == null
			})

			if (unanswered.length) {
				const listed = unanswered.map((check) => `${check.table} ${check.scope} ${check.street} ${check.number}`)

				throw new Error(`lookup.db misses ${unanswered.length} of ${checks.length} checked reads: ${listed.join("; ")}`)
			}

			await writeLayerCoverage(db, computedCertifiedCells ?? sourcePresentCoverageCells(summary.coverage))

			const streetKeyVersionStamp = `${STREET_KEY_VERSION_TRANSFORMATION_PREFIX}${STREET_KEY_VERSION}`
			const existingTransformations = manifest.transformations ?? []

			const transformations = existingTransformations.some((entry) =>
				entry.startsWith(STREET_KEY_VERSION_TRANSFORMATION_PREFIX)
			)
				? existingTransformations
				: [...existingTransformations, streetKeyVersionStamp]

			await writeLayerManifest(db, {
				...manifest,
				schemaVersion: 1,
				spineKeys: { h3: { column: "layer_coverage.h3_cell", resolution: ADDRESS_LAYER_COVERAGE_RESOLUTION } },
				sourceRecords: summary.sources,
				transformations,
			})
		},
	})
}

async function writeDetail(
	detailPath: PathBuilderLike,
	stagingPath: string,
	summary: AddressLayerBuildSummary,
	threads: string
) {
	await buildSealedArtifact<AddressDetailDatabase, true, void>({
		out: detailPath,
		createTables: async (db) => {
			db.exec(`PRAGMA page_size = ${ADDRESS_LAYER_PAGE_SIZE}`)
			db.exec(threads)
			await createAddressDetailTable(db)
		},
		ingest: async (db) => {
			db.exec(`ATTACH DATABASE '${stagingPath.replaceAll("'", "''")}' AS staged`)
			db.exec("INSERT INTO address SELECT * FROM staged.address ORDER BY address_id")
			db.exec("DETACH DATABASE staged")

			return true
		},
		finish: async (db) => {
			const { count } = (await db
				.selectFrom("address")
				.select(sql<number>`count(*)`.as("count"))
				.executeTakeFirstOrThrow()) as { count: number }

			if (count !== summary.records) {
				throw new Error(`address holds ${count} rows, against ${summary.records} records staged`)
			}
		},
	})
}

const KEY_TABLE_NAMES = [
	StagedLevel.Postcode,
	StagedLevel.Locality,
	StagedLevel.Place,
	StagedLevel.Subregion,
	StagedLevel.Region,
] as const

/**
 * Measures the post-vacuum B-tree depth of each key table in `lookupPath` via `dbstat`.
 *
 * A table with zero rows reports depth `0`.
 * Any non-empty table reports its deepest `dbstat` path level, giving the exact page
 * count of one B-tree descent (plus one file-header page on a cold read).
 */
function measureKeyTableDepths(
	lookupPath: PathBuilderLike,
	keys: Readonly<Record<StagedLevel, number>>
): Record<StagedLevel, number> {
	const depths: Record<StagedLevel, number> = {
		key_postcode: 0,
		key_locality: 0,
		key_place: 0,
		key_subregion: 0,
		key_region: 0,
	}

	using db = new DatabaseClient<AddressLookupDatabase>(lookupPath, { readOnly: true })

	const rows = db
		.prepare(
			"SELECT name, max(length(path) - length(replace(path, '/', ''))) AS depth " +
				"FROM dbstat WHERE name IN ('key_postcode', 'key_locality', 'key_place', 'key_subregion', 'key_region') " +
				"GROUP BY name"
		)
		.all() as Array<{ name: StagedLevel; depth: number }>

	for (const row of rows) {
		if (KEY_TABLE_NAMES.includes(row.name) && keys[row.name] > 0) {
			depths[row.name] = Number(row.depth)
		}
	}

	return depths
}
