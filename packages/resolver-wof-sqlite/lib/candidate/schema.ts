// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { sql, type Kysely } from "kysely"

import type { CandidateAncestorsDatabase } from "#candidate/ancestors/schema"
import type { CapitalTable } from "#candidate/capital-schema"
import type { CandidateDel1Table } from "#candidate/del1"
import type { CandidatePrefixTable } from "#candidate/prefix"
import type { CandidateSkelTable } from "#candidate/skel"
import type { NameKey } from "#labels/street/normalize"
import type { OutcomeDatabase } from "#outcome/schema"
import type { OvertureWOFMatchTable } from "#schema/overture-match"

/**
 * One candidate row.
 *
 * `name_key`, four small integer keys, `neg_rank`, and `spr_id` form the clustered primary key.
 * The remaining fields are denormalized so a resolve needs one probe.
 */
export interface CandidateTable {
	/**
	 * The shared {@link normalizeLocalityForKey} of the name/alias — the probe key.
	 */
	name_key: NameKey
	/**
	 * Small int from {@link CountryCodeTable} (shrinks the clustered key).
	 */
	country_id: number
	/**
	 * The place's region-tier ancestor id, or 0.
	 */
	region_id: number
	/**
	 * Small int from {@link PlacetypeCodeTable}.
	 */
	placetype_id: number
	/**
	 * `-log10(population + 1)`.
	 *
	 * The sort uses ascending order to put the highest population first.
	 * Postcodes use `0`.
	 */
	neg_rank: number
	/**
	 * WOF id of the place this row resolves to.
	 */
	spr_id: number
	name: string | null
	latitude: number | null
	longitude: number | null
	min_lat: number | null
	min_lon: number | null
	max_lat: number | null
	max_lon: number | null
	population: number | null
	/**
	 * 1 when the row is the place's canonical name (vs an alias/abbrev).
	 */
	is_primary: number | null
	/**
	 * Blended place importance in [0, 1], NULL when unmeasured (never zero) and copied
	 * verbatim from the pre-split score source rather than the split `encyclopedic` channel.
	 */
	importance: number | null
	/**
	 * The name's detected role on this row (`'abbr'`, `'foreign-script'`, `'variant'` or `'gloss'`),
	 * or NULL when no role was detected.
	 */
	name_role: string | null
	/**
	 * ISO 15924 script code of the name surface keyed by `name_key` (`'Latn'`, `'Kana'`, `'Hani'`, …),
	 * or NULL when unrecorded or script-neutral.
	 */
	name_script: string | null
	/**
	 * Name variant kind (`'preferred'`, `'variant'`, `'exonym'`, `'transliteration'`,
	 * `'transcription'`, `'translation'`, `'brand'`), or NULL when unrecorded.
	 */
	name_kind: string | null
	/**
	 * Epistemic attestation of the name variant (`'designated'`, `'observed'`, `'derived'`),
	 * or NULL when unrecorded.
	 */
	name_attestation: string | null
}

/**
 * `(id → ISO country code)` dictionary.
 */
export interface CountryCodeTable {
	id: number
	code: string
}

/**
 * `(id → placetype)` dictionary.
 */
export interface PlacetypeCodeTable {
	id: number
	placetype: string
}

/**
 * Wikidata concordance row copied from the source admin database (`other_source = 'wd:id'`).
 */
export interface CandidateConcordanceTable {
	id: number
	other_source: string
	other_id: string
}

/**
 * Per-candidate Wikipedia sitelink count joined from Wikidata / landmarks via `wd:id`,
 * providing cross-layer prominence `log10(sitelinks + 1)`.
 */
export interface CandidateSitelinksTable {
	spr_id: number
	sitelinks: number
}

/**
 * Table name for {@link CandidateConcordanceTable}.
 */
export const CANDIDATE_CONCORDANCES_TABLE = "concordances"

/**
 * Table name for {@link CandidateSitelinksTable}.
 */
export const CANDIDATE_SITELINKS_TABLE = "candidate_sitelinks"

/**
 * The candidate database schema, extending the ancestors sidecar so one typed
 * client covers every table in the artifact.
 */
export interface CandidateDatabase extends CandidateAncestorsDatabase, OutcomeDatabase {
	/**
	 * The clustered `without rowid` lookup table the reader probes.
	 */
	candidate: CandidateTable
	/**
	 * Transient staging table (same columns); dropped once `candidate` is materialized.
	 */
	cand_stage: CandidateTable
	country_codes: CountryCodeTable
	placetype_codes: PlacetypeCodeTable
	/**
	 * The capital-status reference stored in the artifact.
	 * See capital-schema.ts.
	 */
	capital: CapitalTable
	/**
	 * Which WOF record each matched Overture division is, a table of the Overture Divisions part.
	 * See overture-match-schema.ts.
	 */
	overture_wof_match: OvertureWOFMatchTable
	/**
	 * Wikidata (`wd:id`) concordances for candidate `spr_id`s.
	 */
	concordances: CandidateConcordanceTable
	/**
	 * Wikipedia sitelink counts per `spr_id` for cross-layer prominence.
	 */
	candidate_sitelinks: CandidateSitelinksTable
	/**
	 * SymSpell 1-delete fuzzy index over prominent primary and exonym `name_key` values.
	 */
	candidate_del1: CandidateDel1Table
	/**
	 * Multilingual phonetic/orthographic skeleton index over prominent `name_key` values.
	 */
	candidate_skel: CandidateSkelTable
	/**
	 * Pre-ranked 2–4 code-point prefix autocomplete table ordered by `(prefix, neg_rank, spr_id)`.
	 */
	candidate_prefix: CandidatePrefixTable
}

/**
 * The `candidate`/`cand_stage` columns in clustered-key order, from which the
 * materialization derives its column list.
 * Keep in sync with {@link CandidateTable}.
 */
export const CANDIDATE_COLUMNS = [
	"name_key",
	"country_id",
	"region_id",
	"placetype_id",
	"neg_rank",
	"spr_id",
	"name",
	"latitude",
	"longitude",
	"min_lat",
	"min_lon",
	"max_lat",
	"max_lon",
	"population",
	"is_primary",
	// Appended, never inserted mid-list: the positional `insert into cand_stage values (…)` binds by position.
	"importance",
	"name_role",
	"name_script",
	"name_kind",
	"name_attestation",
] as const

/**
 * Create the code dictionaries and the transient staging table; `cand_stage` mirrors
 * {@link CandidateTable} with every column nullable because the loader fills them positionally.
 */
export async function createCandidateStagingTables(db: Kysely<CandidateDatabase>): Promise<void> {
	await db.schema
		.createTable("country_codes")
		.addColumn("id", "integer", (c) => c.primaryKey())
		.addColumn("code", "text", (c) => c.unique())
		.execute()

	await db.schema
		.createTable("placetype_codes")
		.addColumn("id", "integer", (c) => c.primaryKey())
		.addColumn("placetype", "text", (c) => c.unique())
		.execute()

	await db.schema
		.createTable("cand_stage")
		.addColumn("name_key", "text")
		.addColumn("country_id", "integer")
		.addColumn("region_id", "integer")
		.addColumn("placetype_id", "integer")
		.addColumn("neg_rank", "real")
		.addColumn("spr_id", "integer")
		.addColumn("name", "text")
		.addColumn("latitude", "real")
		.addColumn("longitude", "real")
		.addColumn("min_lat", "real")
		.addColumn("min_lon", "real")
		.addColumn("max_lat", "real")
		.addColumn("max_lon", "real")
		.addColumn("population", "integer")
		.addColumn("is_primary", "integer")
		.addColumn("importance", "real")
		.addColumn("name_role", "text")
		.addColumn("name_script", "text")
		.addColumn("name_kind", "text")
		.addColumn("name_attestation", "text")
		.execute()
}

/**
 * Create the clustered `without rowid` lookup table.
 *
 * Its first six columns form the primary key, ranked by population through `neg_rank`.
 */
export async function createCandidateTable(db: Kysely<CandidateDatabase>): Promise<void> {
	await db.schema
		.createTable("candidate")
		.addColumn("name_key", "text", (c) => c.notNull())
		.addColumn("country_id", "integer", (c) => c.notNull())
		.addColumn("region_id", "integer", (c) => c.notNull())
		.addColumn("placetype_id", "integer", (c) => c.notNull())
		.addColumn("neg_rank", "real", (c) => c.notNull())
		.addColumn("spr_id", "integer", (c) => c.notNull())
		.addColumn("name", "text")
		.addColumn("latitude", "real")
		.addColumn("longitude", "real")
		.addColumn("min_lat", "real")
		.addColumn("min_lon", "real")
		.addColumn("max_lat", "real")
		.addColumn("max_lon", "real")
		.addColumn("population", "integer")
		.addColumn("is_primary", "integer")
		.addColumn("importance", "real")
		.addColumn("name_role", "text")
		.addColumn("name_script", "text")
		.addColumn("name_kind", "text")
		.addColumn("name_attestation", "text")
		.addPrimaryKeyConstraint("candidate_pk", [
			"name_key",
			"country_id",
			"region_id",
			"placetype_id",
			"neg_rank",
			"spr_id",
		])
		// `without rowid` has no first-class builder. The raw modifier is the idiomatic fallback.
		.modifyEnd(sql`without rowid`)
		.execute()
}

/**
 * The partial index over the primary rows of postcode places, in `spr_id` order.
 *
 * It holds `spr_id`, the point and the name.
 * Each entry also stores the clustered key.
 *
 * A page of postcode places in id order, with or without a box, therefore reads only the index.
 */
export const CANDIDATE_POSTCODE_PLACE_INDEX = "candidate_postcode_place"

/**
 * The placetype of postcode places in `placetype_codes`.
 */
export const POSTCODE_PLACETYPE = "postalcode"

/**
 * Create {@link CANDIDATE_POSTCODE_PLACE_INDEX} on the built `candidate` table.
 *
 * A partial index selects its rows with a literal, so the placetype's dictionary id is
 * written into the index and a reader states the same literal to use it.
 *
 * @param placetypeID The id `placetype_codes` gives {@link POSTCODE_PLACETYPE}.
 */
export async function createCandidatePostcodePlaceIndex(
	db: Kysely<CandidateDatabase>,
	placetypeID: number
): Promise<void> {
	await db.schema
		.createIndex(CANDIDATE_POSTCODE_PLACE_INDEX)
		.on("candidate")
		.columns(["spr_id", "latitude", "longitude", "name"])
		.where(sql<boolean>`placetype_id = ${sql.lit(placetypeID)} AND is_primary = 1`)
		.execute()
}

/**
 * Create the clustered `without rowid` `concordances` table storing Wikidata (`wd:id`)
 * links for candidate `spr_id`s, with a covering reverse index so a QID from a
 * clicked map label resolves to its `spr_id` in one index seek.
 */
export async function createCandidateConcordancesTable(db: Kysely<CandidateDatabase>): Promise<void> {
	await db.schema
		.createTable(CANDIDATE_CONCORDANCES_TABLE)
		.addColumn("id", "integer", (c) => c.notNull())
		.addColumn("other_source", "text", (c) => c.notNull())
		.addColumn("other_id", "text", (c) => c.notNull())
		.addPrimaryKeyConstraint("concordances_pk", ["id", "other_source", "other_id"])
		.modifyEnd(sql`without rowid`)
		.execute()

	await db.schema
		.createIndex("concordances_by_other")
		.on(CANDIDATE_CONCORDANCES_TABLE)
		.columns(["other_source", "other_id", "id"])
		.execute()
}

/**
 * Create the clustered `without rowid` `candidate_sitelinks` table storing
 * Wikipedia sitelink counts per candidate `spr_id`.
 */
export async function createCandidateSitelinksTable(db: Kysely<CandidateDatabase>): Promise<void> {
	await db.schema
		.createTable(CANDIDATE_SITELINKS_TABLE)
		.addColumn("spr_id", "integer", (c) => c.primaryKey())
		.addColumn("sitelinks", "integer", (c) => c.notNull())
		.modifyEnd(sql`without rowid`)
		.execute()
}
