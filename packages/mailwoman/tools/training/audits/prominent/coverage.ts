// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The prominent-place coverage receipt, rule (a) of #3156: whether a corpus's
 *   train rows write each country's prominent places in their short query shapes,
 *   at a share that follows population, with coherent labels.
 *
 *   It reads the places table the prominent-places census writes
 *   (`places.parquet` and its `PLACES.json`, frozen per candidate-database build)
 *   and the corpus's short admin train rows.
 *   The census's `scanShortAdminRows` counts those rows.
 *   Three rules decide it:
 *
 *   1. **Presence.** Every required prominent place has a train row the sampler can
 *      draw in each required shape, under the tags {@linkcode prominentPlaceTag}
 *      and {@linkcode prominentSecondTag} name for its pair reading (`postal_pair`).
 *      Every row belongs to an independent group, so a row is a group.
 *   2. **Demand share.** Per country, band and shape, decile 1's share of the expected epoch
 *      draws of the train rows that write a ranked place under the expected tag is at least
 *      {@linkcode DEMAND_SHARE_FRACTION} of decile 1's share of the country's ranked-place population.
 *      A row whose surface several ranked places share counts once, toward the best-ranked one.
 *      A cell short of its target is `unwritable` when no decile-1 place can be
 *      written in the shape: each lacks the shape's second segment (no WOF region)
 *      or rests on a GeoNames match that failed its checks.
 *      Such a cell doesn't fail the receipt, and the report lists it with its reasons.
 *      A cell with a writable decile-1 place that still misses its target fails.
 *   3. **Label coherence.** No short admin train row writes a dependent locality without a locality.
 *
 *   The demand share is measured in what a training run reads rather than in rows on disk.
 *   The sampler draws each source at its requested share of the epoch and every admitted
 *   row of a source alike, so a row's expected draws are its source's draws per admitted
 *   row times its country's admission chance ({@linkcode EpochRates}, from the arithmetic
 *   the exposure report's `drawsPerAdmittedRow` and `countryAdmission` apply).
 *
 *   A row of a source weighted at zero, or of a country the config doesn't admit, has none.
 *
 *   A place is required when the selection rule picks it (`min(n, clamp(ceil(sqrt(n)), 5, 100))`
 *   per country and band, plus the national capital) and the config admits its country.
 *   A place whose score rests on a GeoNames population is required only when that
 *   match passed its checks (`geonames_check = 'verified'`).
 *
 *   A form the corpus holds out by design is neither required nor counted:
 *   rows of the groups on the evaluation-group list or the validation list the
 *   corpus manifest records ({@linkcode readListedGroups}) write the form's own
 *   surface in its shape, and no drawable train row does.
 *   Its place leaves that form's cell population, and every other form of the place stays required.
 *
 *   A surface can't be required in training and frozen for grading at once.
 *
 *   Every threshold comes from the rule: presence is one row, the demand target is
 *   a population share from WOF and GeoNames, and the half follows the held-out
 *   span check's half-the-median convention (HOLDOUT §4.4).
 */

import {
	PLACE_BANDS,
	prominentPlaceTag,
	prominentSecondTag,
	type PlaceBand,
	QUERY_SHAPES,
} from "@mailwoman/corpus/tools/recipes/prominent/places"
import { foldSurfaceSQL } from "@mailwoman/corpus/tools/support-index"
import type { TrainingConfig } from "@mailwoman/corpus/training/config/schema"
import { type DisposableDuckDB, type DuckDBLimits, escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import type { MTFNode, SourceCount } from "@mailwoman/mtf/tools/sampler/native"
import { sha256File, sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { PathBuilder } from "path-ts"

import type { ShortAdminScanRecord } from "#tools/dev-tools/corpus/prominent/places"

import { countryAdmission, countSourceShapes, drawsPerAdmittedRow } from "../../exposure/shapes.ts"
import { countTrainShapes, type TrainShapeCount } from "../../exposure/train-shapes.ts"
import { epochRows } from "../census.ts"
import { requestedShares, resolveSourceWeights } from "../epoch/mixture.ts"
import { type ListedGroups, readListedGroups } from "./records.ts"

/**
 * What one epoch of a config draws: its length, each source's requested share,
 * the country weights, and the corpus's train rows by source, country and span tags.
 */
export interface EpochMeasure {
	draws: number
	requested: ReadonlyMap<string, number>
	countryWeights: Readonly<Record<string, number>>
	trainShapes: readonly TrainShapeCount[]
}

/**
 * Reads a config's {@linkcode EpochMeasure} over the corpus at `corpusDir`.
 *
 * `rowsBySource` replaces the corpus's rows per source in the `source_reps` derivation,
 * for a simulation of a corpus not yet built.
 */
export async function readEpochMeasure(
	mtf: MTFNode,
	config: TrainingConfig,
	options: { corpusDir: string; limits?: DuckDBLimits; rowsBySource?: readonly SourceCount[] }
): Promise<EpochMeasure> {
	const { weights } = resolveSourceWeights(mtf, config, options.corpusDir, options.rowsBySource)
	const manifest = PathBuilder.from(options.corpusDir)("MANIFEST.json").toString()

	return {
		draws: epochRows(config, null),
		requested: requestedShares(weights),
		countryWeights: config.data.country_weights,
		trainShapes: await countTrainShapes(manifest, options.limits ?? {}),
	}
}

/**
 * Each row's expected draws in one epoch, as two factors: its source's draws per
 * admitted row, and its country's admission chance.
 */
export interface EpochRates {
	draws: number
	/**
	 * Every requested source's expected draws per admitted train row.
	 * A source not listed draws none.
	 */
	perAdmittedRow: ReadonlyMap<string, number>
	/**
	 * Every admitted country's admission chance.
	 * A country not listed is never drawn.
	 */
	admission: ReadonlyMap<string, number>
}

/**
 * The {@linkcode EpochRates} of a measure.
 *
 * @throws For a requested source with no train rows, as the sampler refuses one.
 */
export function epochRates(measure: EpochMeasure): EpochRates {
	const sources = countSourceShapes(measure.trainShapes, measure.countryWeights)

	return {
		draws: measure.draws,
		perAdmittedRow: drawsPerAdmittedRow(measure.requested, measure.draws, sources),
		admission: admittedCountries(measure.countryWeights),
	}
}

/**
 * Every country a config's weights admit, with its admission chance.
 */
export function admittedCountries(countryWeights: Readonly<Record<string, number>>): ReadonlyMap<string, number> {
	const admit = countryAdmission(countryWeights)

	return new Map(
		Object.keys(countryWeights)
			.map((country) => [country, admit(country)] as const)
			.filter(([, chance]) => chance > 0)
	)
}

/**
 * The record the census's `places` writes beside `places.parquet`: the inputs it read
 * with their sha256s, the selection rule, and the scored and unscored counts.
 */
export const PROMINENT_PLACES_RECORD = "PLACES.json"

/**
 * Bumped when `places.parquet` gains, loses or redefines a column the receipt reads.
 */
export const PROMINENT_PLACES_RECORD_VERSION = 3

export interface ProminentPlacesRecord {
	version: number
	written_at: string
	candidate_db: string
	candidate_db_sha256: string
	geonames_postal: string
	geonames_postal_sha256: string
	/**
	 * The directory of per-country GeoNames postal exports the postal-pair location test reads.
	 */
	geonames_postal_directory: string
	/**
	 * Each export the location test read, for a country where a parent shares a region's name.
	 */
	postal_pair_exports: Array<{ country: string; artifact: string; sha256: string }>
	/**
	 * Countries with such a parent and no export.
	 * Their pairs keep the dependent-locality reading.
	 */
	postal_pair_countries_without_export: string[]
	/**
	 * The ranked sub-localities whose pair reads as a locality and its region.
	 */
	postal_pairs: number
	geonames_admin1: string
	geonames_admin1_sha256: string
	geonames_glob: string
	places_sha256: string
	rule: { selection: string; geonames_match_km: number; capital_match_km: number }
	counts: Array<{ band: string; score_source: string; places: number; selected: number; geonames_verified: number }>
}

/**
 * The fraction of decile 1's population share that decile 1's row share must reach.
 */
export const DEMAND_SHARE_FRACTION = 0.5

/**
 * The GeoNames match distance bands the receipt samples accepted matches from, in kilometers.
 */
export const GEONAMES_AUDIT_BANDS_KM = [0, 2, 5, 10, 15] as const

/**
 * The accepted matches the receipt lists from each distance band.
 */
const GEONAMES_AUDIT_SAMPLE = 5

/**
 * The failing cells the report lists by name, after their count.
 * Every failing form is listed.
 */
const LISTED_FAILURES = 200

/**
 * The decile-1 places without draws a failing cell names.
 */
const LISTED_UNDRAWN_PLACES = 10

function quoted(value: string): string {
	return `'${escapeSQLString(value)}'`
}

/**
 * The tags the receipt requires in each band, shape and pair reading, as SQL rows
 * `(band, shape, postal_pair, tag, second_tag)`: the place's own tag and its second segment's.
 * A deferred shape has no row.
 */
function requirementValuesSQL(): string {
	const rows = (Object.keys(PLACE_BANDS) as PlaceBand[]).flatMap((band) =>
		QUERY_SHAPES.flatMap((shape) =>
			[false, true].flatMap((postalPair) => {
				const tag = prominentPlaceTag(band, shape, postalPair)
				const second = prominentSecondTag(shape, postalPair)

				return tag ? [{ band, shape, postalPair, tag, second }] : []
			})
		)
	)

	return rows
		.map(
			(row) =>
				`(${quoted(row.band)}, ${quoted(row.shape)}, ${row.postalPair}, ${quoted(row.tag)}, ` +
				`${row.second ? quoted(row.second) : "NULL"})`
		)
		.join(", ")
}

/**
 * The places the recipe may write, as SQL over `ranked` or its alias `table`:
 * every required place, and every decile-1 place whose score rests on no GeoNames
 * population or on a GeoNames match that passed its checks.
 */
export function writablePlaceSQL(table?: string): string {
	const column = (name: string) => (table ? `${table}.${name}` : name)

	return (
		`(${column("required")} OR (${column("decile")} = 1 AND ` +
		`(${column("score_source")} <> 'geonames' OR ${column("geonames_check")} = 'verified')))`
	)
}

/**
 * Reads the census's `PLACES.json` beside `placesPath` and checks it describes that file.
 *
 * @throws When the record is absent, of another version, or names another file's sha256.
 */
export async function readProminentPlacesRecord(placesPath: string): Promise<ProminentPlacesRecord> {
	const recordPath = placesRecordPath(placesPath)
	const record = await readLocalJSONFile<ProminentPlacesRecord>(recordPath)

	if (record.version !== PROMINENT_PLACES_RECORD_VERSION) {
		throw new Error(
			`${recordPath} is a version-${record.version} record; the receipt reads version ${PROMINENT_PLACES_RECORD_VERSION}`
		)
	}

	const actual = await sha256File(placesPath)

	if (actual !== record.places_sha256) {
		throw new Error(`${placesPath} has sha256 ${actual}, but ${recordPath} records ${record.places_sha256}`)
	}

	return record
}

/**
 * The digest of the `PLACES.json` beside `placesPath`, the line the preflight receipt key binds.
 */
export async function prominentPlacesRecordDigest(placesPath: string): Promise<string> {
	return sha256Hex(await readLocalBuffer(placesRecordPath(placesPath)))
}

function placesRecordPath(placesPath: string): string {
	return PathBuilder.from(placesPath).dirname()(PROMINENT_PLACES_RECORD).toString()
}

/**
 * Creates the receipt's tables in `db` from a places table and a short admin aggregate:
 *
 * - `ranked`: every ranked place, with `required` set on the places the rule requires.
 * - `forms`: one row per ranked place and shape the place has a second segment for,
 *   with the tag the shape requires.
 * - `hits`: the drawable train rows of each form's surface key under its required tag,
 *   and their expected draws.
 * - `cells`: per country, band and shape, the rows and draws, decile 1's rows
 *   and draws, and decile 1's population share.
 */
function valuesSQL(entries: ReadonlyMap<string, number>): string {
	return [...entries].map(([key, value]) => `(${quoted(key)}, ${value})`).join(", ")
}

/**
 * Creates `admission` from the admitted countries and `ranked` from a places table:
 * every ranked place, with `required` set on the places the rule requires.
 */
export async function createRankedPlacesTable(
	db: DisposableDuckDB,
	placesPath: string,
	admission: ReadonlyMap<string, number>
): Promise<void> {
	await db.run("CREATE OR REPLACE TABLE admission (country VARCHAR, chance DOUBLE)")

	if (admission.size) {
		await db.run(`INSERT INTO admission VALUES ${valuesSQL(admission)}`)
	}

	await db.run(
		`CREATE OR REPLACE TABLE ranked AS SELECT p.*, a.country IS NOT NULL AS admitted, ` +
			"(p.by_rank OR p.capital) AND a.country IS NOT NULL AND " +
			"(p.score_source <> 'geonames' OR p.geonames_check = 'verified') AS required " +
			`FROM read_parquet(${quoted(placesPath)}) p LEFT JOIN admission a USING (country) WHERE p.rank IS NOT NULL`
	)
}

/**
 * One place the receipt requires: its WOF record and country.
 */
export interface RequiredProminentPlace {
	spr_id: number
	country: string
}

/**
 * Every place the receipt requires for a config's country weights, read from the places table
 * after {@linkcode readProminentPlacesRecord} checks it, and every other place the recipe may write
 * ({@linkcode writablePlaceSQL}) in an admitted country: a decile-1 place a demand cell's rows go to.
 */
export async function readRequiredProminentPlaces(
	placesPath: string,
	countryWeights: Readonly<Record<string, number>>,
	limits?: DuckDBLimits
): Promise<{ record: ProminentPlacesRecord; places: RequiredProminentPlace[]; writable: RequiredProminentPlace[] }> {
	const record = await readProminentPlacesRecord(placesPath)

	using db = await openDuckDB(limits)

	await createRankedPlacesTable(db, placesPath, admittedCountries(countryWeights))

	const read = (where: string) =>
		queryRows(
			db,
			`SELECT spr_id, country FROM ranked WHERE ${where} ORDER BY spr_id`,
			(row): RequiredProminentPlace => ({ spr_id: row.number("spr_id"), country: row.text("country") })
		)

	return {
		record,
		places: await read("required"),
		writable: await read(`NOT required AND admitted AND ${writablePlaceSQL()}`),
	}
}

/**
 * The short admin rows of `agg` keyed by the place's own span and the second segment,
 * with their drawable rows and expected draws, as SQL.
 * `extra` adds grouping columns of `agg`, such as `g, `.
 *
 * The place's own span is the dependent locality when the row writes one, else the locality,
 * in either position: a largest-first layout writes `Iran, Tehran` and `東京都渋谷区`.
 */
function keyedRowsSQL(extra: string, table = "agg"): string {
	return (
		`SELECT country, ${extra}` +
		"CASE WHEN place = 1 THEN s1 ELSE s2 END AS s1, CASE WHEN len(tags) = 1 THEN NULL WHEN place = 1 THEN s2 ELSE s1 END AS s2, " +
		"CASE WHEN len(tags) = 1 THEN 'bare' ELSE tags[3 - place] END AS second_tag, " +
		"tags[place] AS place_tag, coalesce(sum(rows) FILTER (WHERE draws > 0), 0)::DOUBLE AS rows, " +
		"sum(draws) AS draws FROM (" +
		"SELECT *, CASE WHEN list_contains(tags, 'dependent_locality') THEN list_position(tags, 'dependent_locality') " +
		`WHEN list_contains(tags, 'locality') THEN list_position(tags, 'locality') ELSE 1 END AS place FROM ${table} WHERE len(tags) <= 2` +
		") GROUP BY ALL"
	)
}

/**
 * Whether a keyed row `k` writes form `f`: the same country and surface, the form's
 * tag on the place's own span, and the shape's second segment.
 */
const FORM_MATCH_SQL =
	"k.country = f.country AND k.s1 = f.fold AND k.place_tag = f.tag AND (" +
	"(f.query_shape = 'bare' AND k.second_tag = 'bare') OR (f.query_shape = 'country' AND k.second_tag = 'country') OR " +
	"(f.query_shape IN ('parent', 'region', 'region_abbr') AND k.second_tag = f.second_tag AND k.s2 = f.second))"

/**
 * Every group with a drawable train row that writes a required form,
 * by the match the receipt's presence rule reads.
 *
 * The tables must come from {@linkcode createProminentCoverageTables} over a scan written
 * with groups (`scanShortAdminRows({ groups: true })`), whose rows hold column `g`.
 */
export async function readRequiredFormGroups(db: DisposableDuckDB): Promise<Array<{ group: string; country: string }>> {
	await db.run(`CREATE OR REPLACE TEMP TABLE keyed_groups AS ${keyedRowsSQL("g, ")}`)

	return queryRows(
		db,
		"SELECT DISTINCT k.g, f.country FROM forms f JOIN ranked r USING (spr_id) " +
			`JOIN keyed_groups k ON ${FORM_MATCH_SQL} WHERE r.required AND k.rows > 0 ORDER BY k.g`,
		(row) => ({ group: row.text("g"), country: row.text("country") })
	)
}

/**
 * Creates the receipt's tables in `db` from a places table, a short admin train aggregate
 * and, when the corpus lists groups, the short admin aggregate of the listed
 * groups' rows (`listed-short-admin-rows.parquet`).
 *
 * A form is held out by design when the listed rows write its own surface in its shape, by the same
 * match as the train rows, and no drawable train row does: the corpus keeps that surface for grading.
 * A held-out form is neither required nor counted, and its place leaves the population of that form's cell.
 * Every other form of the place stays required.
 */
export async function createProminentCoverageTables(
	db: DisposableDuckDB,
	placesPath: string,
	shortAdminPath: string,
	rates: EpochRates,
	listedShortAdminPath: string | null = null
): Promise<void> {
	await db.run("CREATE OR REPLACE TABLE source_rates (source VARCHAR, per_row DOUBLE)")

	if (rates.perAdmittedRow.size) {
		await db.run(`INSERT INTO source_rates VALUES ${valuesSQL(rates.perAdmittedRow)}`)
	}

	await db.run(`CREATE OR REPLACE TABLE epoch AS SELECT ${rates.draws}::DOUBLE AS draws`)
	await createRankedPlacesTable(db, placesPath, rates.admission)

	// Expected draws per row group: its weighted draw mass (`a.rows`, summing `coalesce(draw_weight, 1.0)`)
	// times its source's draws per admitted row times its country's admission chance (#3552).
	await db.run(
		"CREATE OR REPLACE TABLE agg AS SELECT a.*, string_split(a.shape, '|') AS tags, " +
			"a.rows::DOUBLE * coalesce(s.per_row, 0) * coalesce(c.chance, 0) AS draws " +
			`FROM read_parquet(${quoted(shortAdminPath)}) a LEFT JOIN source_rates s USING (source) ` +
			"LEFT JOIN admission c USING (country)"
	)

	await db.run(
		"CREATE OR REPLACE TABLE requirements (band VARCHAR, query_shape VARCHAR, postal_pair BOOLEAN, tag VARCHAR, second_tag VARCHAR)"
	)

	await db.run(`INSERT INTO requirements VALUES ${requirementValuesSQL()}`)

	// The second segment's tag comes with the place's own: a parent is a locality, or a postal pair's region.
	await db.run(
		"CREATE OR REPLACE TABLE forms AS SELECT f.*, q.tag, q.second_tag FROM (" +
			"SELECT spr_id, country, band, fold, decile, postal_pair, 'bare' AS query_shape, NULL::VARCHAR AS second FROM ranked UNION ALL " +
			`SELECT spr_id, country, band, fold, decile, postal_pair, 'parent', ${foldSurfaceSQL("parent_locality")} FROM ranked WHERE parent_locality IS NOT NULL UNION ALL ` +
			`SELECT spr_id, country, band, fold, decile, postal_pair, 'region', ${foldSurfaceSQL("region")} FROM ranked WHERE region IS NOT NULL UNION ALL ` +
			`SELECT spr_id, country, band, fold, decile, postal_pair, 'region_abbr', ${foldSurfaceSQL("abbr")} FROM ` +
			"(SELECT spr_id, country, band, fold, decile, postal_pair, unnest(region_abbrs) AS abbr FROM ranked) UNION ALL " +
			"SELECT spr_id, country, band, fold, decile, postal_pair, 'country', NULL FROM ranked" +
			") f JOIN requirements q ON q.band = f.band AND q.query_shape = f.query_shape AND q.postal_pair = f.postal_pair"
	)

	await db.run(`CREATE OR REPLACE TABLE keyed AS ${keyedRowsSQL("")}`)

	// A form's rows: the drawable short-row mass of its surfaces whose own span holds the required tag.
	await db.run(
		"CREATE OR REPLACE TABLE hits AS SELECT f.spr_id, f.country, f.band, f.query_shape, f.decile, f.fold, f.second, " +
			"coalesce(sum(k.rows), 0)::DOUBLE AS rows, coalesce(sum(k.draws), 0)::DOUBLE AS draws " +
			`FROM forms f LEFT JOIN keyed k ON ${FORM_MATCH_SQL} GROUP BY ALL`
	)

	// The forms held out by design: listed rows write the form's own surface, and no drawable train row does.
	await db.run("CREATE OR REPLACE TABLE held_forms (spr_id BIGINT, query_shape VARCHAR, listed_rows DOUBLE)")

	if (listedShortAdminPath) {
		// Every listed row counts once, whatever its source's weight: the match only asks whether one writes the surface.
		await db.run(
			"CREATE OR REPLACE TEMP TABLE listed_agg AS SELECT a.*, string_split(a.shape, '|') AS tags, a.rows::DOUBLE AS draws " +
				`FROM read_parquet(${quoted(listedShortAdminPath)}) a`
		)

		await db.run(`CREATE OR REPLACE TEMP TABLE listed_keyed AS ${keyedRowsSQL("", "listed_agg")}`)

		await db.run(
			"INSERT INTO held_forms SELECT f.spr_id, f.query_shape, sum(k.rows)::DOUBLE FROM forms f " +
				`JOIN listed_keyed k ON ${FORM_MATCH_SQL} WHERE k.rows > 0 AND NOT EXISTS (` +
				"SELECT 1 FROM hits h WHERE h.spr_id = f.spr_id AND h.query_shape = f.query_shape AND h.rows > 0) " +
				"GROUP BY f.spr_id, f.query_shape"
		)
	}

	// The forms the receipt counts: every form but the held-out ones.
	await db.run(
		"CREATE OR REPLACE TABLE counted_hits AS SELECT h.* FROM hits h " +
			"ANTI JOIN held_forms x ON x.spr_id = h.spr_id AND x.query_shape = h.query_shape"
	)

	// A place with several region abbreviations is covered in that shape by a row in any of them.
	await db.run(
		"CREATE OR REPLACE TABLE place_shapes AS SELECT spr_id, country, band, query_shape, sum(rows)::DOUBLE AS rows, " +
			"sum(draws) AS draws FROM counted_hits GROUP BY ALL"
	)

	// Each surface key counts once in its cell, toward the best decile among the ranked places that write it.
	await db.run(
		"CREATE OR REPLACE TABLE surface_rows AS SELECT country, band, query_shape, fold, second, " +
			"min(decile) AS decile, any_value(rows) AS rows, any_value(draws) AS draws FROM counted_hits GROUP BY ALL"
	)

	// A cell's population: its band's places with a population, but those whose form in the cell's shape is held out.
	await db.run(
		"CREATE OR REPLACE TABLE population AS SELECT r.country, r.band, q.query_shape, " +
			"sum(r.population_used) FILTER (WHERE r.decile = 1) / nullif(sum(r.population_used), 0) AS decile1_population_share " +
			"FROM ranked r JOIN (SELECT DISTINCT band, query_shape FROM requirements) q USING (band) " +
			"ANTI JOIN held_forms x ON x.spr_id = r.spr_id AND x.query_shape = q.query_shape " +
			"WHERE r.population_used > 0 GROUP BY ALL"
	)

	await db.run(
		"CREATE OR REPLACE TABLE cells AS SELECT s.country, s.band, s.query_shape, sum(s.rows)::DOUBLE AS rows, " +
			"coalesce(sum(s.rows) FILTER (WHERE s.decile = 1), 0)::DOUBLE AS decile1_rows, " +
			"sum(s.draws)::DOUBLE AS draws, coalesce(sum(s.draws) FILTER (WHERE s.decile = 1), 0)::DOUBLE AS decile1_draws, " +
			"p.decile1_population_share " +
			"FROM surface_rows s JOIN (SELECT DISTINCT p.country, p.band, p.query_shape FROM place_shapes p " +
			"JOIN ranked r USING (spr_id) WHERE r.required) c USING (country, band, query_shape) " +
			"LEFT JOIN population p USING (country, band, query_shape) " +
			"GROUP BY s.country, s.band, s.query_shape, p.decile1_population_share"
	)
}

/**
 * The draws decile 1 lacks in one cell for its share to reach the target: the least `d`
 * with `(decile1 + d) / (total + d) >= target`, or 0 when the cell already reaches it.
 *
 * Draws added for decile-1 places raise both amounts.
 * The gap is therefore larger than `target × total − decile1`.
 */
export function decileOneDeficit(total: number, decile1: number, target: number): number {
	if (target <= 0) return 0

	if (target >= 1) throw new Error(`a demand target of ${target} can't be reached by adding draws`)

	return Math.max(0, (target * total - decile1) / (1 - target))
}

export interface ProminentCoverageReport {
	receipt: "prominent_place_coverage"
	passed: boolean
	places: string
	places_record: Pick<
		ProminentPlacesRecord,
		"candidate_db" | "candidate_db_sha256" | "places_sha256" | "rule" | "counts"
	>
	corpus: ShortAdminScanRecord
	/**
	 * The forms the corpus holds out by design, and the held-out rows the receipt read to find them.
	 * Neither presence nor a demand cell counts those forms.
	 */
	held_out_by_design: {
		policy: ListedGroups["policy"]
		listed_groups: number
		/**
		 * The data files the listed pass read, and the short admin rows of listed groups it found there.
		 * The policy's re-split sends those rows to `val` and `test`.
		 */
		read: ShortAdminScanRecord["listed"] | null
		/**
		 * Forms held out by design, of ranked places and of required ones.
		 */
		forms: number
		required_place_forms: number
		/**
		 * Held-out forms per country and shape.
		 */
		by_country_shape: Array<{ country: string; query_shape: string; forms: number }>
	}
	presence: {
		required_places: number
		required_forms: number
		covered_forms: number
		/**
		 * Selected places that aren't required, by why: a GeoNames match that failed a check.
		 */
		not_required: Record<string, number>
		failing_by_band_shape: Array<{ band: string; query_shape: string; forms: number; failing: number }>
		failing: Array<{ country: string; band: string; query_shape: string; spr_id: number; name: string }>
	}
	/**
	 * The epoch the demand share is measured in: its draws, and each short admin row source's
	 * expected draws per admitted row, short admin train rows and their expected draws.
	 */
	epoch: {
		draws: number
		sources: Array<{ source: string; draws_per_admitted_row: number; short_rows: number; short_draws: number }>
	}
	demand_share: {
		measure: "expected epoch draws"
		fraction_of_population_share: number
		cells: number
		passing: number
		/**
		 * Cells short of their target with no decile-1 place the recipe can write in the shape.
		 *
		 * They don't count against `passed`, and {@linkcode ProminentCoverageReport}
		 * lists each with its reasons.
		 */
		unwritable: number
		/**
		 * Cells short of their target that have a writable decile-1 place.
		 * Any one fails the receipt.
		 */
		failing_count: number
		cells_without_population: number
		by_band_shape: Array<{ band: string; query_shape: string; cells: number; passing: number; unwritable: number }>
		/**
		 * Every unwritable cell, with the draws it lacks and why each of its decile-1 places can't be written.
		 */
		unwritable_cells: Array<{
			country: string
			band: string
			query_shape: string
			decile1_places: number
			deficit_draws: number
			reasons: Array<{ reason: string; places: number; examples: string[] }>
		}>
		failing: Array<{
			country: string
			band: string
			query_shape: string
			rows: number
			decile1_rows: number
			draws: number
			decile1_draws: number
			decile1_draw_share: number
			target: number
			deficit_draws: number
			/**
			 * The cell's writable decile-1 places with a form in the shape
			 * and no expected draws, required or not.
			 *
			 * Presence lists only required places, so a cell short of its target
			 * because a place outside the selection lost its rows is explained here.
			 */
			undrawn_decile1_places: number
			undrawn_examples: string[]
		}>
	}
	coherence: { rows: number; by_source: Array<{ source: string; shape: string; rows: number }> }
	geonames_audit: Array<{
		band_km: string
		accepted: number
		sample: Array<{
			spr_id: number
			country: string
			band: string
			name: string
			region: string
			geonames_id: string
			km: number
			population: number
		}>
	}>
}

/**
 * One DuckDB result row, read field by field into the types the receipt reports.
 */
export interface ResultRow {
	text(key: string): string
	optionalText(key: string): string | null
	number(key: string): number
	optionalNumber(key: string): number | null
	textList(key: string): string[]
}

/**
 * Runs `sql` and projects each result row through `project`.
 */
export async function queryRows<T>(db: DisposableDuckDB, sql: string, project: (row: ResultRow) => T): Promise<T[]> {
	return (await db.runAndReadAll(sql)).getRowObjectsJson().map((values) =>
		project({
			text: (key) => String(values[key] ?? ""),
			optionalText: (key) => (values[key] == null ? null : String(values[key])),
			number: (key) => Number(values[key] ?? 0),
			optionalNumber: (key) => (values[key] == null ? null : Number(values[key])),
			textList: (key) => {
				const value = values[key]

				return Array.isArray(value) ? value.map((item: unknown) => String(item)) : []
			},
		})
	)
}

/**
 * The cells {@linkcode createProminentCoverageTables} wrote, with their demand-share rows.
 */
export interface DemandCell {
	country: string
	band: string
	query_shape: string
	rows: number
	decile1_rows: number
	draws: number
	decile1_draws: number
	decile1_population_share: number | null
}

/**
 * Reads the `cells` table.
 */
export function readDemandCells(db: DisposableDuckDB): Promise<DemandCell[]> {
	return queryRows(db, "SELECT * FROM cells ORDER BY country, band, query_shape", (row) => ({
		country: row.text("country"),
		band: row.text("band"),
		query_shape: row.text("query_shape"),
		rows: row.number("rows"),
		decile1_rows: row.number("decile1_rows"),
		draws: row.number("draws"),
		decile1_draws: row.number("decile1_draws"),
		decile1_population_share: row.optionalNumber("decile1_population_share"),
	}))
}

/**
 * The key of one demand cell: its country, band and shape.
 */
export function demandCellKey(cell: { country: string; band: string; query_shape: string }): string {
	return `${cell.country}\u0000${cell.band}\u0000${cell.query_shape}`
}

/**
 * Why the recipe can't write one decile-1 place in a shape, or `null` when it can.
 */
export interface DecileOnePlace {
	country: string
	band: string
	query_shape: string
	spr_id: number
	name: string
	reason: string | null
}

/**
 * The reason a place without the shape's second segment can't be written in it.
 */
const MISSING_SEGMENT_SQL =
	"CASE c.query_shape WHEN 'parent' THEN 'no WOF parent locality' WHEN 'region' THEN 'no WOF region' " +
	"WHEN 'region_abbr' THEN 'no WOF region abbreviation' ELSE 'no form in the shape' END"

/**
 * Every decile-1 place of each demand cell's country and band, with why the recipe
 * can't write it in the cell's shape: it has no second segment for the shape,
 * or its GeoNames-fallback score failed its checks.
 */
export function readDecileOneWritability(db: DisposableDuckDB): Promise<DecileOnePlace[]> {
	return queryRows(
		db,
		"SELECT c.country, c.band, c.query_shape, r.spr_id, any_value(r.name) AS name, " +
			`CASE WHEN count(f.spr_id) = 0 THEN ${MISSING_SEGMENT_SQL} ` +
			`WHEN NOT any_value(${writablePlaceSQL("r")}) ` +
			"THEN 'GeoNames check failed: ' || coalesce(any_value(r.geonames_check), 'unchecked') END AS reason " +
			"FROM cells c JOIN ranked r ON r.country = c.country AND r.band = c.band AND r.decile = 1 " +
			"ANTI JOIN held_forms x ON x.spr_id = r.spr_id AND x.query_shape = c.query_shape " +
			"LEFT JOIN forms f ON f.spr_id = r.spr_id AND f.query_shape = c.query_shape " +
			"GROUP BY c.country, c.band, c.query_shape, r.spr_id ORDER BY c.country, c.band, c.query_shape, r.spr_id",
		(row) => ({
			country: row.text("country"),
			band: row.text("band"),
			query_shape: row.text("query_shape"),
			spr_id: row.number("spr_id"),
			name: row.text("name"),
			reason: row.optionalText("reason"),
		})
	)
}

/**
 * The decile-1 places of a cell the report names under each reason.
 */
const LISTED_UNWRITABLE_PLACES = 5

/**
 * The three rules over tables {@linkcode createProminentCoverageTables} made.
 */
export async function evaluateProminentCoverage(
	db: DisposableDuckDB
): Promise<Pick<ProminentCoverageReport, "epoch" | "presence" | "demand_share" | "coherence" | "geonames_audit">> {
	const [presenceTotals] = await queryRows(
		db,
		"SELECT count(DISTINCT h.spr_id)::INTEGER AS places, count(*)::INTEGER AS forms, " +
			"count(*) FILTER (WHERE h.rows > 0)::INTEGER AS covered FROM place_shapes h JOIN ranked r USING (spr_id) WHERE r.required",
		(row) => ({ places: row.number("places"), forms: row.number("forms"), covered: row.number("covered") })
	)

	const notRequired = await queryRows(
		db,
		"SELECT CASE WHEN NOT admitted THEN 'country-not-admitted' ELSE coalesce(geonames_check, 'unchecked') END AS reason, " +
			"count(*)::INTEGER AS places FROM ranked " +
			"WHERE (by_rank OR capital) AND NOT required GROUP BY ALL ORDER BY reason",
		(row) => [row.text("reason"), row.number("places")] as const
	)

	const failingByShape = await queryRows(
		db,
		"SELECT h.band, h.query_shape, count(*)::INTEGER AS forms, count(*) FILTER (WHERE h.rows = 0)::INTEGER AS failing " +
			"FROM place_shapes h JOIN ranked r USING (spr_id) WHERE r.required GROUP BY ALL ORDER BY h.band, h.query_shape",
		(row) => ({
			band: row.text("band"),
			query_shape: row.text("query_shape"),
			forms: row.number("forms"),
			failing: row.number("failing"),
		})
	)

	const failingPlaces = await queryRows(
		db,
		"SELECT h.country, h.band, h.query_shape, h.spr_id, r.name FROM place_shapes h JOIN ranked r USING (spr_id) " +
			"WHERE r.required AND h.rows = 0 ORDER BY r.rank, h.country, h.band, h.query_shape",
		(row) => ({
			country: row.text("country"),
			band: row.text("band"),
			query_shape: row.text("query_shape"),
			spr_id: row.number("spr_id"),
			name: row.text("name"),
		})
	)

	const writability = Map.groupBy(await readDecileOneWritability(db), demandCellKey)

	const judged = (await readDemandCells(db)).map((cell) => {
		const target = cell.decile1_population_share == null ? null : DEMAND_SHARE_FRACTION * cell.decile1_population_share
		const share = cell.draws > 0 ? cell.decile1_draws / cell.draws : 0
		const passed = target == null || (cell.draws > 0 && share >= target)
		const places = writability.get(demandCellKey(cell)) ?? []
		const unwritable = !passed && !places.some((place) => place.reason == null)

		return { ...cell, share, target, passed, unwritable, places }
	})

	const [epochDraws] = await queryRows(db, "SELECT draws FROM epoch", (row) => row.number("draws"))

	const epochSources = await queryRows(
		db,
		"SELECT a.source, coalesce(any_value(s.per_row), 0) AS per_row, sum(a.rows)::DOUBLE AS rows, sum(a.draws) AS draws " +
			"FROM agg a LEFT JOIN source_rates s USING (source) GROUP BY a.source ORDER BY draws DESC, a.source",
		(row) => ({
			source: row.text("source"),
			draws_per_admitted_row: row.number("per_row"),
			short_rows: row.number("rows"),
			short_draws: row.number("draws"),
		})
	)

	const shapes = new Map<string, ProminentCoverageReport["demand_share"]["by_band_shape"][number]>()

	for (const cell of judged) {
		const key = `${cell.band}\u0000${cell.query_shape}`

		const entry = shapes.get(key) ?? {
			band: cell.band,
			query_shape: cell.query_shape,
			cells: 0,
			passing: 0,
			unwritable: 0,
		}

		entry.cells++
		entry.passing += cell.passed ? 1 : 0
		entry.unwritable += cell.unwritable ? 1 : 0
		shapes.set(key, entry)
	}

	const coherence = await queryRows(
		db,
		"SELECT source, shape, sum(rows)::DOUBLE AS rows FROM agg WHERE list_contains(tags, 'dependent_locality') " +
			"AND NOT list_contains(tags, 'locality') GROUP BY ALL ORDER BY rows DESC",
		(row) => ({ source: row.text("source"), shape: row.text("shape"), rows: row.number("rows") })
	)

	const bands = GEONAMES_AUDIT_BANDS_KM.slice(1).map(
		(upper, index) => [GEONAMES_AUDIT_BANDS_KM[index]!, upper] as const
	)

	const geonamesAudit: ProminentCoverageReport["geonames_audit"] = []

	for (const [lower, upper] of bands) {
		const where =
			`required AND score_source = 'geonames' AND geonames_km >= ${lower} AND geonames_km ` +
			(upper === GEONAMES_AUDIT_BANDS_KM.at(-1) ? `<= ${upper}` : `< ${upper}`)

		const [accepted] = await queryRows(db, `SELECT count(*)::INTEGER AS n FROM ranked WHERE ${where}`, (row) =>
			row.number("n")
		)

		const sample = await queryRows(
			db,
			"SELECT spr_id, country, band, name, region, geonames_id, round(geonames_km, 2) AS km, population_used " +
				`FROM ranked WHERE ${where} ORDER BY hash(spr_id) LIMIT ${GEONAMES_AUDIT_SAMPLE}`,
			(row) => ({
				spr_id: row.number("spr_id"),
				country: row.text("country"),
				band: row.text("band"),
				name: row.text("name"),
				region: row.text("region"),
				geonames_id: row.text("geonames_id"),
				km: row.number("km"),
				population: row.number("population_used"),
			})
		)

		geonamesAudit.push({ band_km: `${lower}-${upper}`, accepted: accepted ?? 0, sample })
	}

	const failingCells = judged.filter((cell) => !cell.passed && !cell.unwritable)

	const undrawn = Map.groupBy(
		await queryRows(
			db,
			"SELECT p.country, p.band, p.query_shape, p.spr_id, r.name FROM place_shapes p JOIN ranked r USING (spr_id) " +
				`WHERE r.decile = 1 AND ${writablePlaceSQL("r")} AND p.draws = 0 ORDER BY r.rank, p.spr_id`,
			(row) => ({
				country: row.text("country"),
				band: row.text("band"),
				query_shape: row.text("query_shape"),
				place: `${row.text("name")} (${row.number("spr_id")})`,
			})
		),
		demandCellKey
	)

	const unwritableCells = judged
		.filter((cell) => cell.unwritable)
		.map((cell) => ({
			country: cell.country,
			band: cell.band,
			query_shape: cell.query_shape,
			decile1_places: cell.places.length,
			deficit_draws: decileOneDeficit(cell.draws, cell.decile1_draws, cell.target!),
			reasons: [...Map.groupBy(cell.places, (place) => place.reason!)].map(([reason, places]) => ({
				reason,
				places: places.length,
				examples: places.slice(0, LISTED_UNWRITABLE_PLACES).map((place) => `${place.name} (${place.spr_id})`),
			})),
		}))

	return {
		epoch: { draws: epochDraws ?? 0, sources: epochSources },
		presence: {
			required_places: presenceTotals?.places ?? 0,
			required_forms: presenceTotals?.forms ?? 0,
			covered_forms: presenceTotals?.covered ?? 0,
			not_required: Object.fromEntries(notRequired),
			failing_by_band_shape: failingByShape,
			failing: failingPlaces,
		},
		demand_share: {
			measure: "expected epoch draws",
			fraction_of_population_share: DEMAND_SHARE_FRACTION,
			cells: judged.length,
			passing: judged.filter((cell) => cell.passed).length,
			unwritable: unwritableCells.length,
			failing_count: failingCells.length,
			cells_without_population: judged.filter((cell) => cell.target == null).length,
			by_band_shape: [...shapes.values()],
			unwritable_cells: unwritableCells,
			failing: failingCells.slice(0, LISTED_FAILURES).map((cell) => ({
				country: cell.country,
				band: cell.band,
				query_shape: cell.query_shape,
				rows: cell.rows,
				decile1_rows: cell.decile1_rows,
				draws: cell.draws,
				decile1_draws: cell.decile1_draws,
				decile1_draw_share: cell.share,
				target: cell.target!,
				deficit_draws: decileOneDeficit(cell.draws, cell.decile1_draws, cell.target!),
				undrawn_decile1_places: undrawn.get(demandCellKey(cell))?.length ?? 0,
				undrawn_examples: (undrawn.get(demandCellKey(cell)) ?? [])
					.slice(0, LISTED_UNDRAWN_PLACES)
					.map((entry) => entry.place),
			})),
		},
		coherence: {
			rows: coherence.reduce((sum, row) => sum + row.rows, 0),
			by_source: coherence,
		},
		geonames_audit: geonamesAudit,
	}
}

export interface ProminentCoverageOptions {
	/**
	 * The census's `places.parquet`, with its `PLACES.json` beside it.
	 */
	places: string
	/**
	 * The corpus `MANIFEST.json` whose train rows the receipt reads.
	 */
	manifest: string
	/**
	 * The training config's epoch over the same corpus, from {@linkcode readEpochMeasure}.
	 */
	epoch: EpochMeasure
	limits?: DuckDBLimits
	log?: (line: string) => void
}

/**
 * The forms {@linkcode createProminentCoverageTables} held out by design, counted.
 */
export async function readHeldOutForms(
	db: DisposableDuckDB
): Promise<Pick<ProminentCoverageReport["held_out_by_design"], "forms" | "required_place_forms" | "by_country_shape">> {
	const byCountryShape = await queryRows(
		db,
		"SELECT r.country, x.query_shape, count(*)::INTEGER AS forms FROM held_forms x JOIN ranked r USING (spr_id) " +
			"GROUP BY ALL ORDER BY r.country, x.query_shape",
		(row) => ({ country: row.text("country"), query_shape: row.text("query_shape"), forms: row.number("forms") })
	)

	const [required] = await queryRows(
		db,
		"SELECT count(*)::INTEGER AS n FROM held_forms x JOIN ranked r USING (spr_id) WHERE r.required",
		(row) => row.number("n")
	)

	return {
		forms: byCountryShape.reduce((sum, row) => sum + row.forms, 0),
		required_place_forms: required ?? 0,
		by_country_shape: byCountryShape,
	}
}

/**
 * Runs the receipt: scans the corpus's short admin train rows and, when the
 * corpus lists groups, the listed groups' rows, and applies the three rules,
 * the demand share in the config's expected epoch draws.
 */
export async function prominentCoverageReport(options: ProminentCoverageOptions): Promise<ProminentCoverageReport> {
	const record = await readProminentPlacesRecord(options.places)

	await using scratch = await temporaryDirectory("mailwoman-prominent-coverage-")

	// The census module reads the candidate database through `node:sqlite`.
	// The rules need neither.
	const { scanShortAdminRows } = await import("#tools/dev-tools/corpus/prominent/places")

	const listed = await readListedGroups(options.manifest)

	const corpus = await scanShortAdminRows({
		manifest: options.manifest,
		out: scratch.path.toString(),
		...(listed.policy ? { listed: listed.groups } : {}),
		limits: options.limits,
		log: options.log,
	})

	using db = await openDuckDB(options.limits)

	await createProminentCoverageTables(
		db,
		options.places,
		scratch.path("short-admin-rows.parquet").toString(),
		epochRates(options.epoch),
		listed.policy ? scratch.path("listed-short-admin-rows.parquet").toString() : null
	)

	const rules = await evaluateProminentCoverage(db)
	const heldOut = await readHeldOutForms(db)

	const passed =
		rules.presence.covered_forms === rules.presence.required_forms &&
		rules.demand_share.failing_count === 0 &&
		rules.coherence.rows === 0

	return {
		receipt: "prominent_place_coverage",
		passed,
		places: options.places,
		places_record: {
			candidate_db: record.candidate_db,
			candidate_db_sha256: record.candidate_db_sha256,
			places_sha256: record.places_sha256,
			rule: record.rule,
			counts: record.counts,
		},
		corpus,
		held_out_by_design: {
			policy: listed.policy,
			listed_groups: listed.groups.size,
			read: corpus.listed ?? null,
			...heldOut,
		},
		...rules,
	}
}
