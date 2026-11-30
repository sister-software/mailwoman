// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Writes a corpus's outcome mask file.
 *
 * The trainer's outcome head and hint read it beside
 * `packages/trainer/data/outcome_readings.json` (`trainer-loop/src/outcomes.rs`).
 *
 * The file holds four entries:
 *
 * - `geonames_unknown_class_ids`: the `geonames-features` ids whose GeoNames feature
 *   class (`c6`) and feature code (`c7`) map to no reading in `outcome_readings.json`.
 * - `geonames_feature_readings`: per-id reading overrides keyed by GeoNames id string for features
 *   whose reading differs from the `natural` default (`L` as `venue`, transit `S` codes as `transit`).
 * - `soft_targets`: normalized sitelink-weighted distributions over `head_classes`
 *   deduplicated by Wikidata QID when `--landmarks-db` (or `--sitelinks-db`) is given.
 * - `shared_surfaces`: folded single-span surfaces written by two readings
 *   or more that have no sitelink soft target and fall back to loss masking.
 *
 * The fold is DuckDB's `lower(regexp_replace(trim(raw), '\s+', ' ', 'g'))`,
 * which `fold_surface` reproduces.
 *
 * Usage:
 *   node --env-file=.env packages/mailwoman/tools/training/outcomes/masks.run.ts \
 *     --corpus <corpus dir> --out <json> [--landmarks-db <landmarks.db>]
 */

import { DuckDBInstance } from "@duckdb/node-api"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { parseArguments } from "@mailwoman/core/scripting/arguments"

import {
	buildGeonamesFeatureMasks,
	computeSoftTargets,
	readLandmarkSitelinkEntities,
	type GeonamesFeatureRow,
	type OutcomeReadingTable,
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
	},
})

if (!values.corpus || !values.out) throw new Error("--corpus and --out are required")

if (values["landmarks-db"] && values["sitelinks-db"] && values["landmarks-db"] !== values["sitelinks-db"]) {
	throw new Error("pass only one of --landmarks-db or --sitelinks-db")
}

const sitelinksDBPath = values["landmarks-db"] ?? values["sitelinks-db"] ?? null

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

// Only a single-span row can be masked or soft-targeted for its surface, so only those rows keep their text.
await conn.run(`
	CREATE TABLE singles AS
	SELECT p.source, coalesce(g.reading, r.reading) reading, span_tags[1] first,
		lower(regexp_replace(trim(raw), '\\s+', ' ', 'g')) surface,
		CASE WHEN p.source = 'geonames-features' THEN ${geonamesID} END gid
	FROM read_parquet(${files}) p
	JOIN readings r USING (source)
	LEFT JOIN geonames_overrides g ON p.source = 'geonames-features' AND g.id = ${geonamesID}
	WHERE len(span_tags) = 1`)

await conn.run(`
	CREATE TABLE shared AS
	SELECT surface FROM singles
	WHERE first <> 'postcode'
	GROUP BY surface HAVING count(DISTINCT reading) >= 2 ORDER BY surface`)

const allSharedSurfaces = (await conn.runAndReadAll(`SELECT surface FROM shared`))
	.getRowObjectsJson()
	.map((r) => String(r.surface))

let softTargets: Record<string, number[]> = {}
let remainingSharedSurfaces = allSharedSurfaces

if (sitelinksDBPath) {
	const entities = readLandmarkSitelinkEntities(
		volumePath(sitelinksDBPath),
		new Set(allSharedSurfaces),
		table.head_classes
	)

	const computed = computeSoftTargets(allSharedSurfaces, entities, table.head_classes)

	softTargets = computed.softTargets
	remainingSharedSurfaces = computed.remainingSharedSurfaces
}

await writeLocalJSONFile(
	{
		corpus: values.corpus,
		geonames_unknown_class_ids: geonamesMasks.unknownClassIDs,
		geonames_feature_readings: geonamesMasks.featureReadings,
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
		SELECT coalesce(g.reading, r.reading) reading, CASE
				WHEN coalesce(g.reading, r.reading) = 'unknown'
				THEN 'unknown-reading' ELSE 'target' END status
		FROM read_parquet(${files}) p
		JOIN readings r USING (source)
		LEFT JOIN geonames_overrides g ON p.source = 'geonames-features' AND g.id = ${geonamesID}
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
const softCount = Object.keys(softTargets).length

console.log(
	`${geonamesMasks.unknownClassIDs.length} geonames-features ids without a reading, ` +
		`${overrideCount} geonames-features overrides, ` +
		`${softCount} soft-target surfaces, ${remainingSharedSurfaces.length} masked shared surfaces`
)

for (const row of counts.getRowObjectsJson()) {
	console.log(`${row.reading}\t${row.status}\t${row.n}`)
}
