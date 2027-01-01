// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The landmark layer: Wikidata places keyed by every name and alias they're written with,
 *   ranked by the number of Wikipedia language editions that describe them.
 *   The source is CC0, so the database may ship.
 */

import type { LandmarkHit, LandmarkLookup } from "@mailwoman/core/resolver"
import { OutcomeLayer, type OutcomeQuery, refuseMissingOutcomeTables } from "@mailwoman/core/resolver/outcome"
import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sql, type Kysely } from "kysely"
import type { PathBuilderLike } from "path-ts"

import { LANDMARK_BY_NAME_SQL, landmarkHitsFromRows, landmarkNameKey, type LandmarkNameTable } from "#landmark/rows"
import { missingOutcomeTablesIn, OutcomeMembershipReader, outcomeAdmitPredicate } from "#outcome/memberships"
import type { LandmarkOutcomeDatabase } from "#outcome/schema"
import { hasTable, prepareAll, prepareGet, type PreparedAll, type PreparedGet } from "#sqlite-utils"

/**
 * One country that a border or single-country landmark spans.
 */
export interface LandmarkCountryTable {
	qid: string
	country: string
}

export interface LandmarkDatabase extends LandmarkOutcomeDatabase {
	landmark_name: LandmarkNameTable
	landmark_country: LandmarkCountryTable
}

/**
 * The column order the build's positional insert writes.
 */
export const LANDMARK_NAME_COLUMNS = [
	"name_key",
	"qid",
	"name",
	"kind",
	"country",
	"latitude",
	"longitude",
	"sitelinks",
	"code",
	"is_primary",
	"importance",
	"h3_cell",
] as const satisfies ReadonlyArray<keyof LandmarkNameTable>

/**
 * Creates the table.
 *
 * Rows cluster by name, because every read is a probe of one name.
 */
export async function createLandmarkTables(db: Kysely<LandmarkDatabase>): Promise<void> {
	await db.schema
		.createTable("landmark_name")
		.addColumn("name_key", "text", (c) => c.notNull())
		.addColumn("qid", "text", (c) => c.notNull())
		.addColumn("name", "text", (c) => c.notNull())
		.addColumn("kind", "text", (c) => c.notNull())
		.addColumn("country", "text")
		.addColumn("latitude", "real", (c) => c.notNull())
		.addColumn("longitude", "real", (c) => c.notNull())
		.addColumn("sitelinks", "integer", (c) => c.notNull())
		.addColumn("code", "text")
		.addColumn("is_primary", "integer", (c) => c.notNull())
		.addColumn("importance", "real")
		.addColumn("h3_cell", "integer")
		.addPrimaryKeyConstraint("landmark_name_pk", ["name_key", "qid"])
		.modifyEnd(sql`without rowid`)
		.execute()

	await db.schema
		.createTable("landmark_country")
		.addColumn("qid", "text", (c) => c.notNull())
		.addColumn("country", "text", (c) => c.notNull())
		.addPrimaryKeyConstraint("landmark_country_pk", ["qid", "country"])
		.modifyEnd(sql`without rowid`)
		.execute()
}

/**
 * Returns whether an alias is an identifier code rather than a word:
 * two to five upper-case letters or digits.
 */
export function isLandmarkCode(alias: string): boolean {
	return /^[\p{Lu}\d]{2,5}$/u.test(alias)
}

/**
 * Reads a sealed landmark database.
 */
export class LandmarkSqliteLookup implements LandmarkLookup, Disposable {
	readonly #db: DatabaseClient<LandmarkDatabase>

	readonly #byName: PreparedAll<[nameKey: string], LandmarkNameTable>
	readonly #countriesByQID: PreparedAll<[qid: string], Pick<LandmarkCountryTable, "country">> | null
	readonly #concordanceByQID: PreparedGet<
		[qid: string],
		{ concorded_wof_id: number | null; wikidata: string | null }
	> | null

	readonly #layer: string
	readonly #missingOutcomeTables: readonly string[]
	readonly #outcomes: OutcomeMembershipReader | null

	/**
	 * Release tag read from `layer_manifest` (`version` or `source_snapshot_date`), or `null` when absent.
	 */
	readonly release: string | null

	/**
	 * `layer` names the database in each outcome member's source and in a refusal:
	 * `landmarks` for the Wikidata layer, `openstreetmap` for the OpenStreetMap place layer.
	 */
	constructor(path: PathBuilderLike, layer: string = OutcomeLayer.Landmarks) {
		this.#db = new DatabaseClient<LandmarkDatabase>(path, { readOnly: true })

		this.#byName = prepareAll(this.#db, LANDMARK_BY_NAME_SQL)

		const hasCountryTable = hasTable(this.#db, "landmark_country")

		this.#countriesByQID = hasCountryTable
			? prepareAll(this.#db, "SELECT country FROM landmark_country WHERE qid = ? ORDER BY country")
			: null

		const hasConcordanceTable = hasTable(this.#db, "osm_place_concordance")

		this.#concordanceByQID = hasConcordanceTable
			? prepareGet(this.#db, "SELECT concorded_wof_id, wikidata FROM osm_place_concordance WHERE qid = ?")
			: null

		this.release = this.#readManifestRelease()
		this.#layer = layer
		this.#missingOutcomeTables = missingOutcomeTablesIn(this.#db)
		this.#outcomes = OutcomeMembershipReader.open(this.#db, { recordColumn: "qid", layer })
	}

	/**
	 * With `outcome`, each hit holds its outcome set, and `admit` is a predicate of the read.
	 *
	 * @throws {OutcomeRequestError} For an outcome query against a database without the outcome tables.
	 */
	find(name: string, outcome?: OutcomeQuery): LandmarkHit[] {
		const key = landmarkNameKey(name)

		if (!outcome) return this.#attachMetadata(landmarkHitsFromRows(this.#byName(key), name))

		refuseMissingOutcomeTables(`the ${this.#layer} database`, this.#missingOutcomeTables)

		const rows = outcome.admit ? this.#admittedRows(key, outcome.admit) : this.#byName(key)

		// A landmark row's defaults are keyed by its `kind`, as a candidate row's are by its placetype.
		return this.#attachMetadata(landmarkHitsFromRows(rows, name)).map((hit) => ({
			...hit,
			outcomes: this.#outcomes!.read(hit.qid, hit.kind, outcome),
		}))
	}

	#readManifestRelease(): string | null {
		if (!hasTable(this.#db, "layer_manifest")) return null

		const row = this.#db.prepare("SELECT * FROM layer_manifest LIMIT 1").get() as
			| { version?: string | null; source_snapshot_date?: string | null; source_vintage?: string | null }
			| undefined

		if (typeof row?.version === "string" && row.version.trim().length) return row.version.trim()

		if (typeof row?.source_snapshot_date === "string" && row.source_snapshot_date.trim().length) {
			return row.source_snapshot_date.trim()
		}

		if (typeof row?.source_vintage === "string" && row.source_vintage.trim().length) {
			return row.source_vintage.trim()
		}

		return null
	}

	#attachMetadata(hits: LandmarkHit[]): LandmarkHit[] {
		if (!hits.length || (!this.#countriesByQID && !this.#concordanceByQID && this.release == null)) {
			return hits
		}

		return hits.map((hit) => {
			let updated = hit

			if (this.#countriesByQID) {
				const stored = this.#countriesByQID(hit.qid).map((row) => row.country)

				if (stored.length) {
					const ordered = hit.country ? [hit.country, ...stored.filter((code) => code !== hit.country)] : stored

					updated = { ...updated, countries: ordered }
				}
			}

			if (this.#concordanceByQID) {
				const row = this.#concordanceByQID(hit.qid)

				if (typeof row?.concorded_wof_id === "number") {
					updated = { ...updated, concordedWOFID: row.concorded_wof_id }
				}

				if (typeof row?.wikidata === "string" && row.wikidata.trim().length) {
					updated = { ...updated, wikidata: row.wikidata.trim() }
				}
			}

			if (this.release != null) {
				updated = { ...updated, release: this.release }
			}

			return updated
		})
	}

	missingOutcomeTables(): readonly string[] {
		return this.#missingOutcomeTables
	}

	#admittedRows(key: string, admit: readonly number[]): LandmarkNameTable[] {
		const predicate = outcomeAdmitPredicate(admit, "qid", "landmark_name.qid", "landmark_name.kind")
		const [select, order] = LANDMARK_BY_NAME_SQL.split(" ORDER BY ")

		return allRows<LandmarkNameTable>(
			this.#db.prepare(`${select} AND ${predicate.sql} ORDER BY ${order}`),
			key,
			...predicate.params
		)
	}

	[Symbol.dispose](): void {
		this.#db[Symbol.dispose]()
	}
}
