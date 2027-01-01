// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Writes a corpus's outcome mask file.
 *
 * The trainer's outcome head and hint read it beside
 * `packages/trainer/data/outcome_readings.json` (`trainer-loop/src/outcomes.rs`).
 *
 * The file holds five entries:
 *
 * - `geonames_unknown_class_ids`: the `geonames-features` ids whose GeoNames feature
 *   class (`c6`) and feature code (`c7`) map to no reading in `outcome_readings.json`.
 * - `geonames_feature_readings`: per-id reading overrides keyed by GeoNames id string for features
 *   whose reading differs from the `natural` default (`L` as `venue`, transit `S` codes as `transit`).
 * - `wikidata_qid_readings`: per-QID reading overrides keyed by Wikidata QID for `wikidata-vital-places`
 *   rows resolved from `landmarks.db` (`record_outcome` / `outcome_default` / `kind`).
 * - `soft_targets`: normalized prominence-weighted distributions over `head_classes` deduplicated
 *   by Wikidata QID across `--landmarks-db` (or `--sitelinks-db`) and `--candidate-db`.
 *   When `--qrank` is given, each QID contributes `sqrt(qrank)`.
 *   Otherwise each QID contributes `log10(sitelinks + 1)`.
 *   Soft targets are emitted only when at least two readings have positive prominence
 *   and every observed corpus reading on that surface is covered.
 * - `shared_surfaces`: folded single-span surfaces written by two known readings
 *   or more that have no valid prominence soft target and fall back to loss masking.
 *
 * The fold is DuckDB's `lower(regexp_replace(trim(raw), '\s+', ' ', 'g'))`,
 * which `fold_surface` reproduces.
 *
 * Usage:
 *   node --env-file=.env packages/mailwoman/tools/training/outcomes/masks.run.ts \
 *     --corpus <corpus dir> --out <json> [--landmarks-db <landmarks.db>] \
 *     [--candidate-db <candidate.db>] [--qrank <qrank.csv.gz>]
 */

import { DuckDBInstance } from "@duckdb/node-api"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"

import {
	buildGeonamesFeatureMasks,
	computeSoftTargets,
	readCandidateWOFEntities,
	readLandmarkSitelinkEntities,
	readQRankMap,
	readWikidataQIDReadings,
	SINGLE_SPAN_PLACE_TAGS,
	type GeonamesFeatureRow,
	type OutcomeReadingTable,
	type SitelinkEntity,
} from "./masks.ts"

interface CorpusManifest {
	files: Array<{ source: string; path: string }>
}

const { values } = parseArguments({
	options: {
		corpus: { type: "string" },
		out: { type: "string" },
		"landmarks-db": { type: "string" },
		"sitelinks-db": { type: "string" },
		"candidate-db": { type: "string" },
		qrank: { type: "string" },
	},
})

if (!values.corpus || !values.out) throw new Error("--corpus and --out are required")

if (values["landmarks-db"] && values["sitelinks-db"] && values["landmarks-db"] !== values["sitelinks-db"]) {
	throw new Error("pass only one of --landmarks-db or --sitelinks-db")
}

const sitelinksDBPath = values["landmarks-db"] ?? values["sitelinks-db"] ?? null
const candidateDBPath = values["candidate-db"] ?? null
const qrankPath = values.qrank ?? null

if (qrankPath && !sitelinksDBPath && !candidateDBPath) {
	throw new Error("--qrank requires --landmarks-db, --sitelinks-db, or --candidate-db")
}

const volumePath = (path: string) => path.replace(/^\/data\//, `${dataRootPath()}/`)
const table = await readLocalJSONFile<OutcomeReadingTable>(repoRootPath("packages/trainer/data/outcome_readings.json"))
const manifest = await readLocalJSONFile<CorpusManifest>(`${volumePath(values.corpus)}/MANIFEST.json`)
const sources = [...new Set(manifest.files.map((f) => f.source))].toSorted()
const readings = new Map<string, string>()

for (const source of sources) {
	const prefix = Object.keys(table.family_prefixes).find((p) => source.startsWith(p))
	const reading = table.sources[source] ?? (prefix ? table.family_prefixes[prefix] : undefined)

	if (!reading) throw new Error(`outcome_readings.json maps no reading for source ${source}`)
	readings.set(source, reading)
}

const sql = (s: string) => `'${s.replaceAll("'", "''")}'`
const files = `[${manifest.files.map((f) => sql(volumePath(f.path))).join(",")}]`
const db = await DuckDBInstance.create(":memory:")
const conn = await db.connect()

await conn.run(`SET memory_limit='8GB'`)

await conn.run(
	`CREATE TABLE readings AS SELECT * FROM (VALUES ${[...readings].map(([s, r]) => `(${sql(s)}, ${sql(r)})`).join(",")}) t(source, reading)`
)

const geonamesID = `TRY_CAST(regexp_extract(source_id, '^geonames-features-([0-9]+)-', 1) AS BIGINT)`
const wikidataQID = `NULLIF(regexp_extract(source_id, '^wikidata-vital-places-(Q[0-9]+)(?:-|$)', 1), '')`
const singleSpanPlaceTagsSQL = SINGLE_SPAN_PLACE_TAGS.map(sql).join(", ")
// The GeoNames dump's 19 columns: the id, then 18 read as text.
const dumpColumns = `{${Array.from({ length: 19 }, (_, i) => `'c${i}': '${i === 0 ? "BIGINT" : "VARCHAR"}'`).join(", ")}}`

const geonamesJoined = await conn.runAndReadAll(`
	WITH ids AS (SELECT DISTINCT ${geonamesID} id FROM read_parquet(${files}) WHERE source = 'geonames-features'),
	dump AS (SELECT c0 id, c6 cls, c7 code FROM read_csv(${sql(`${dataRootPath()}/geonames/[A-Z][A-Z].txt`)}, delim='\t', header=false,
		quote='', null_padding=true, columns=${dumpColumns}))
	SELECT ids.id, dump.cls, dump.code FROM ids LEFT JOIN dump USING (id)
	WHERE ids.id IS NOT NULL
	ORDER BY ids.id`)

const geonamesRows: GeonamesFeatureRow[] = geonamesJoined.getRowObjectsJson().map((row) => ({
	id: Number(row.id),
	featureClass: row.cls == null ? null : String(row.cls),
	featureCode: row.code == null ? null : String(row.code),
}))

const defaultGeonamesReading = table.sources["geonames-features"] ?? "natural"
const geonamesMasks = buildGeonamesFeatureMasks(geonamesRows, table, defaultGeonamesReading)

await conn.run(`CREATE TABLE geonames_overrides (id BIGINT, reading VARCHAR)`)
const overrideAppender = await conn.createAppender("geonames_overrides")

for (const id of geonamesMasks.unknownClassIDs) {
	overrideAppender.appendBigInt(BigInt(id))
	overrideAppender.appendVarchar("unknown")
	overrideAppender.endRow()
}

for (const [id, reading] of Object.entries(geonamesMasks.featureReadings)) {
	overrideAppender.appendBigInt(BigInt(id))
	overrideAppender.appendVarchar(reading)
	overrideAppender.endRow()
}

overrideAppender.closeSync()

// Resolve per-QID readings for `wikidata-vital-places` rows from `landmarks.db` (#3543).
let wikidataQIDReadings: Record<string, string> = {}

if (sitelinksDBPath && sources.includes("wikidata-vital-places")) {
	const wikidataIDsResult = await conn.runAndReadAll(`
		SELECT DISTINCT ${wikidataQID} qid
		FROM read_parquet(${files})
		WHERE source = 'wikidata-vital-places' AND ${wikidataQID} IS NOT NULL`)

	const wikidataQIDs = new Set(wikidataIDsResult.getRowObjectsJson().map((row) => String(row.qid)))

	wikidataQIDReadings = readWikidataQIDReadings(volumePath(sitelinksDBPath), wikidataQIDs, table.head_classes)
}

await conn.run(`CREATE TABLE wikidata_overrides (qid VARCHAR, reading VARCHAR)`)
const wikidataAppender = await conn.createAppender("wikidata_overrides")

for (const [qid, reading] of Object.entries(wikidataQIDReadings)) {
	wikidataAppender.appendVarchar(qid)
	wikidataAppender.appendVarchar(reading)
	wikidataAppender.endRow()
}

wikidataAppender.closeSync()

// Only a single-span row can be masked or soft-targeted for its surface,
// so only those rows keep their text.
// Single-span admin-place rows (`locality`, `region`, `subregion`, `country`, etc.)
// always read as `place` rather than `address`, matching `OutcomeReadings::target`
// in `trainer-loop/src/outcomes.rs` (#3543).
await conn.run(`
	CREATE TABLE singles AS
	SELECT p.source,
		CASE
			WHEN coalesce(g.reading, w.reading, r.reading) = 'unknown' THEN 'unknown'
			WHEN span_tags[1] IN (${singleSpanPlaceTagsSQL}) THEN 'place'
			ELSE coalesce(g.reading, w.reading, r.reading)
		END reading,
		span_tags[1] first,
		lower(regexp_replace(trim(raw), '\\s+', ' ', 'g')) surface,
		CASE WHEN p.source = 'geonames-features' THEN ${geonamesID} END gid
	FROM read_parquet(${files}) p
	JOIN readings r USING (source)
	LEFT JOIN geonames_overrides g ON p.source = 'geonames-features' AND g.id = ${geonamesID}
	LEFT JOIN wikidata_overrides w ON p.source = 'wikidata-vital-places' AND w.qid = ${wikidataQID}
	WHERE len(span_tags) = 1`)

// Exclude `unknown` readings from shared-surface ambiguity so unmapped rows never pollute known readings (#3543).
await conn.run(`
	CREATE TABLE shared AS
	SELECT surface, list(DISTINCT reading ORDER BY reading) AS readings
	FROM singles
	WHERE first <> 'postcode' AND reading <> 'unknown'
	GROUP BY surface HAVING count(DISTINCT reading) >= 2 ORDER BY surface`)

const sharedRows = (await conn.runAndReadAll(`SELECT surface, readings FROM shared`)).getRowObjectsJson()
const allSharedSurfaces = sharedRows.map((r) => String(r.surface))

const corpusReadingsBySurface = new Map<string, Set<string>>(
	sharedRows.map((r) => [
		String(r.surface),
		new Set((Array.isArray(r.readings) ? r.readings : []).map((value) => String(value))),
	])
)

let softTargets: Record<string, number[]> = {}
let remainingSharedSurfaces = allSharedSurfaces

if (sitelinksDBPath || candidateDBPath) {
	const sharedSurfaceSet = new Set(allSharedSurfaces)
	const entities: SitelinkEntity[] = []

	if (sitelinksDBPath) {
		entities.push(
			...readLandmarkSitelinkEntities(volumePath(sitelinksDBPath), sharedSurfaceSet, table.head_classes, {
				includeZeroSitelinks: Boolean(qrankPath),
			})
		)
	}

	if (candidateDBPath) {
		entities.push(...readCandidateWOFEntities(volumePath(candidateDBPath), sharedSurfaceSet, table.head_classes))
	}

	let qrankByQID: Map<string, number> | undefined

	if (qrankPath) {
		const targetQIDs = new Set<string>()

		for (const entity of entities) {
			const qid = entity.qid.trim()

			if (qid) {
				targetQIDs.add(qid)
			}
		}

		qrankByQID = await readQRankMap(volumePath(qrankPath), targetQIDs)
	}

	const computed = computeSoftTargets(
		allSharedSurfaces,
		entities,
		table.head_classes,
		corpusReadingsBySurface,
		qrankByQID
	)

	softTargets = computed.softTargets
	remainingSharedSurfaces = computed.remainingSharedSurfaces
}

await writeLocalJSONFile(
	{
		corpus: values.corpus,
		geonames_unknown_class_ids: geonamesMasks.unknownClassIDs,
		geonames_feature_readings: geonamesMasks.featureReadings,
		wikidata_qid_readings: wikidataQIDReadings,
		shared_surfaces: remainingSharedSurfaces,
		soft_targets: softTargets,
	},
	values.out
)

await conn.run(`CREATE TABLE soft_surfaces (surface VARCHAR)`)
const softAppender = await conn.createAppender("soft_surfaces")

for (const surface of Object.keys(softTargets)) {
	softAppender.appendVarchar(surface)
	softAppender.endRow()
}

softAppender.closeSync()

await conn.run(`CREATE TABLE masked_shared (surface VARCHAR)`)
const maskedAppender = await conn.createAppender("masked_shared")

for (const surface of remainingSharedSurfaces) {
	maskedAppender.appendVarchar(surface)
	maskedAppender.endRow()
}

maskedAppender.closeSync()

const counts = await conn.runAndReadAll(`
	WITH multi AS (
		SELECT coalesce(g.reading, w.reading, r.reading) reading, CASE
				WHEN coalesce(g.reading, w.reading, r.reading) = 'unknown'
				THEN 'unknown-reading' ELSE 'target' END status
		FROM read_parquet(${files}) p
		JOIN readings r USING (source)
		LEFT JOIN geonames_overrides g ON p.source = 'geonames-features' AND g.id = ${geonamesID}
		LEFT JOIN wikidata_overrides w ON p.source = 'wikidata-vital-places' AND w.qid = ${wikidataQID}
		WHERE len(span_tags) <> 1),
	single AS (
		SELECT reading, CASE
				WHEN first = 'postcode' THEN 'recognizer'
				WHEN reading = 'unknown' THEN 'unknown-reading'
				WHEN surface IN (SELECT surface FROM soft_surfaces) THEN 'soft-target'
				WHEN surface IN (SELECT surface FROM masked_shared) THEN 'shared-name-no-prominence'
				ELSE 'target' END status
		FROM singles)
	SELECT reading, status, count(*) n FROM (SELECT * FROM multi UNION ALL SELECT * FROM single)
	GROUP BY ALL ORDER BY ALL`)

const overrideCount = Object.keys(geonamesMasks.featureReadings).length
const wikidataCount = Object.keys(wikidataQIDReadings).length
const softCount = Object.keys(softTargets).length

console.log(
	`${geonamesMasks.unknownClassIDs.length} geonames-features ids without a reading, ` +
		`${overrideCount} geonames-features overrides, ` +
		`${wikidataCount} wikidata-vital-places QID overrides, ` +
		`${softCount} soft-target surfaces, ${remainingSharedSurfaces.length} masked shared surfaces`
)

for (const row of counts.getRowObjectsJson()) {
	console.log(`${row.reading}\t${row.status}\t${row.n}`)
}
