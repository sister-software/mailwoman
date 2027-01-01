// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OVERTURE_GAZETTEER_RELEASE } from "@mailwoman/core/asset/overture-pins"
import { EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { snapshotSourcePath } from "@mailwoman/platform-node/data-root"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import type { POINameVariant } from "@mailwoman/resolver-wof-sqlite/poi"
import { detectNameScript } from "@mailwoman/resolver-wof-sqlite/schema/name-variant"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"
import { dirname, PathBuilder } from "path-ts"

const MIN_CONFIDENCE = 0.85
const S3_GLOB = (release: string) => `s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*.parquet`

/**
 * Describes one row of a DuckDB `DESCRIBE` result, of which the schema probe reads only the column name.
 */
export interface DescribeColumn {
	column_name: string
}

/**
 * Chooses the Overture places category column, preferring `taxonomy.primary`
 * when the release has a `taxonomy` column and falling back to `categories.primary`.
 */
export function chooseCategoryColumn(
	describeRows: readonly DescribeColumn[]
): "taxonomy.primary" | "categories.primary" {
	return describeRows.some((r) => r.column_name === "taxonomy") ? "taxonomy.primary" : "categories.primary"
}

/**
 * Pure: whether the `brand` struct column is present in this release's places schema.
 */
export function hasBrandColumn(describeRows: readonly DescribeColumn[]): boolean {
	return describeRows.some((r) => r.column_name === "brand")
}

/**
 * SQL expressions extracting Overture `brand.wikidata` and `brand.names.primary`
 * when the release schema includes the `brand` struct column.
 */
export function chooseBrandExpressions(describeRows: readonly DescribeColumn[]): {
	wikidataExpr: string
	nameExpr: string
} {
	if (!hasBrandColumn(describeRows)) {
		return {
			wikidataExpr: "CAST(NULL AS VARCHAR) AS brand_wikidata",
			nameExpr: "CAST(NULL AS VARCHAR) AS brand_name",
		}
	}

	return {
		wikidataExpr: "brand.wikidata AS brand_wikidata",
		nameExpr: "NULLIF(TRIM(brand.names.primary), '') AS brand_name",
	}
}

/**
 * The expression pair {@link chooseCountryExpression} resolves — one for the `where`, one for the `select`.
 */
export interface CountryExpression {
	/**
	 * The bare column or struct access compared against the country code in the `WHERE` clause.
	 */
	filterExpr: string

	/**
	 * The same expression aliased to `country` for the `SELECT` list.
	 */
	selectExpr: string
}

/**
 * Chooses the SQL expressions that filter and select a place's country, preferring a
 * top-level `country` column and falling back to `addresses[1].country`.
 *
 * Under the fallback, a place with no `addresses` entry has a NULL country
 * and is excluded from every per-country ingest.
 *
 * @throws If the schema has neither column.
 */
export function chooseCountryExpression(describeRows: readonly DescribeColumn[]): CountryExpression {
	if (describeRows.some((r) => r.column_name === "country")) {
		return { filterExpr: "country", selectExpr: "country" }
	}

	if (describeRows.some((r) => r.column_name === "addresses")) {
		return { filterExpr: "addresses[1].country", selectExpr: "addresses[1].country AS country" }
	}

	throw new Error(
		`ingestPlaces: Overture places schema has neither a top-level "country" column nor an "addresses" column to ` +
			`derive one from. Columns found: ${describeRows.map((r) => r.column_name).join(", ")}`
	)
}

/**
 * Chooses the SQL expression that extracts a place's street line from `addresses[1].freeform`.
 *
 * Returns `CAST(NULL AS VARCHAR) AS street` when the release schema has no `addresses` column.
 */
export function chooseStreetExpression(describeRows: readonly DescribeColumn[]): string {
	return describeRows.some((r) => r.column_name === "addresses")
		? "NULLIF(TRIM(addresses[1].freeform), '') AS street"
		: "CAST(NULL AS VARCHAR) AS street"
}

/**
 * SQL expressions extracting Overture `names.common` and `names.rules` as JSON strings
 * when the release schema includes the `names` struct column.
 */
export function chooseAlternateNameExpressions(describeRows: readonly DescribeColumn[]): {
	commonExpr: string
	rulesExpr: string
} {
	if (!describeRows.some((r) => r.column_name === "names")) {
		return {
			commonExpr: "CAST(NULL AS VARCHAR) AS common_names_json",
			rulesExpr: "CAST(NULL AS VARCHAR) AS name_rules_json",
		}
	}

	return {
		commonExpr: "to_json(names.common) AS common_names_json",
		rulesExpr: "to_json(names.rules) AS name_rules_json",
	}
}

interface OvertureNameRule {
	variant?: string | null
	language?: string | null
	value?: string | null
}

/**
 * Decodes language-tagged alternate POI names from Overture `names.common` and `names.rules` JSON.
 *
 * Every language-tagged variant enters the POI layer with `kind: "variant"`, `attestation: "observed"`,
 * and an ISO 15924 `script` derived from the language tag's script subtag or text script detection.
 * Names that fold to the primary name's key or lack a language tag are omitted.
 */
export function extractOverturePOIVariants(
	primaryName: string | null,
	commonJSON: string | null | undefined,
	rulesJSON: string | null | undefined
): POINameVariant[] {
	const primaryKey = primaryName ? normalizeLocalityForKey(primaryName) : ""
	const seen = new Set<string>(primaryKey ? [primaryKey] : [])
	const variants: POINameVariant[] = []

	const pushVariant = (rawName: unknown, rawLanguage: unknown): void => {
		if (typeof rawName !== "string" || typeof rawLanguage !== "string") return

		const name = rawName.trim()
		const language = rawLanguage.trim()

		if (!name || !language) return

		const key = normalizeLocalityForKey(name)

		if (!key || seen.has(key)) return
		seen.add(key)

		variants.push({
			name,
			language,
			script: detectNameScript(name, language),
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Observed,
		})
	}

	if (commonJSON) {
		const common = tryParsingJSON<Record<string, unknown>>(commonJSON)

		if (common && typeof common === "object" && !Array.isArray(common)) {
			for (const [language, value] of Object.entries(common)) {
				pushVariant(value, language)
			}
		}
	}

	if (rulesJSON) {
		const rules = tryParsingJSON<unknown>(rulesJSON)

		if (Array.isArray(rules)) {
			for (const rule of rules as OvertureNameRule[]) {
				if (rule && typeof rule === "object") {
					pushVariant(rule.value, rule.language)
				}
			}
		}
	}

	return variants
}

/**
 * Configures {@link ingestPlaces}: the Overture release, the countries to copy,
 * the output directory and an optional per-country row limit.
 */
export interface IngestPlacesOptions {
	/**
	 * The pinned Overture release, defaulting to {@link OVERTURE_GAZETTEER_RELEASE}.
	 */
	release?: string

	/**
	 * The ISO 3166-1 alpha-2 codes to copy, compared verbatim against Overture's country values.
	 */
	countries: readonly string[]

	/**
	 * The output directory for the per-country Parquet files, defaulting
	 * to `$MAILWOMAN_DATA_ROOT/snapshots/overture/<release>/places`.
	 */
	out?: string

	/**
	 * Caps the rows copied per country, for debugging.
	 */
	limit?: number | null
	onPhase?: (phase: string, detail?: string) => void
}

/**
 * Describes the per-country Parquet files {@link ingestPlaces} wrote
 * and the schema choices it made for the release.
 */
export interface IngestPlacesResult {
	release: string
	outDir: string

	/**
	 * Maps each requested country code to the Parquet file written for it.
	 */
	countryParquet: Record<string, string>
	categoryColumn: "taxonomy.primary" | "categories.primary"
	hasBrand: boolean
}

/**
 * Copies Overture places at or above the confidence floor into one local Parquet
 * file per country, probing the release schema first.
 */
export async function ingestPlaces(opts: IngestPlacesOptions): Promise<IngestPlacesResult> {
	const release = opts.release ?? OVERTURE_GAZETTEER_RELEASE
	const outDir = PathBuilder.from(opts.out ?? snapshotSourcePath("overture", release, "places"))
	await makeDirectories(outDir)
	const phase = opts.onPhase ?? (() => {})

	const { DuckDBInstance } = await import("@duckdb/node-api")
	const instance = await DuckDBInstance.create()
	const db = await instance.connect()

	await db.run("INSTALL httpfs; LOAD httpfs;")
	await db.run("INSTALL spatial; LOAD spatial;")
	await db.run("SET s3_region='us-west-2';")
	await db.run("SET threads=4;")
	await db.run("SET memory_limit='8GB';")

	const glob = S3_GLOB(release)

	phase("probe", "DESCRIBE places schema")
	const describeResult = await db.runAndReadAll(`DESCRIBE SELECT * FROM read_parquet('${glob}') LIMIT 1`)

	const describeRows: DescribeColumn[] = describeResult
		.getRowObjects()
		.map((row) => ({ column_name: String(row["column_name"]) }))

	const categoryColumn = chooseCategoryColumn(describeRows)
	const hasBrand = hasBrandColumn(describeRows)
	const countryExpression = chooseCountryExpression(describeRows)
	const streetExpression = chooseStreetExpression(describeRows)
	const altNameExpressions = chooseAlternateNameExpressions(describeRows)

	phase(
		"probe",
		`category column: ${categoryColumn}; brand: ${hasBrand ? "present" : "absent"}; country: ${countryExpression.filterExpr}`
	)

	const brandExpressions = chooseBrandExpressions(describeRows)

	const countryParquet: Record<string, string> = {}

	for (const cc of opts.countries) {
		const dest = outDir(`places-${cc.toLowerCase()}.parquet`).toString()
		const limitClause = typeof opts.limit === "number" ? `LIMIT ${opts.limit}` : ""
		const started = Date.now()

		await db.run(`
			COPY (
				SELECT
					id AS gers_id,
					names.primary AS name,
					${categoryColumn} AS category,
					${brandExpressions.wikidataExpr},
					${brandExpressions.nameExpr},
					confidence,
					ST_X(geometry) AS lon,
					ST_Y(geometry) AS lat,
					${countryExpression.selectExpr},
					${streetExpression},
					${altNameExpressions.commonExpr},
					${altNameExpressions.rulesExpr}
				FROM read_parquet('${glob}', hive_partitioning = 1)
				WHERE ${countryExpression.filterExpr} = '${cc}' AND confidence >= ${MIN_CONFIDENCE}
				${limitClause}
			) TO '${dest}' (FORMAT PARQUET, COMPRESSION SNAPPY)
		`)

		const secs = ((Date.now() - started) / 1000).toFixed(0)
		phase("ingest", `${cc} -> ${dest} (${secs}s)`)
		countryParquet[cc] = dest
	}

	db.closeSync()

	return { release, outDir: outDir.toString(), countryParquet, categoryColumn, hasBrand }
}

/**
 * The default path of {@link ingestPlaceNames}'s output for a release.
 */
export function placeNamesPath(release: string): string {
	return snapshotSourcePath("overture", release, "place-names", "names.parquet").toString()
}

/**
 * Copies the primary name, category and country of every Overture place at or above the
 * confidence floor, in every country the release holds, into one Parquet file.
 */
export async function ingestPlaceNames(opts: {
	release: string
	out?: string
	onPhase?: (phase: string, detail?: string) => void
}): Promise<{ path: string; rows: number; countries: number }> {
	const path = opts.out ?? placeNamesPath(opts.release)
	const phase = opts.onPhase ?? (() => {})
	await makeDirectories(dirname(path))

	const { DuckDBInstance } = await import("@duckdb/node-api")
	const db = await (await DuckDBInstance.create()).connect()

	for (const statement of ["INSTALL httpfs; LOAD httpfs;", "SET s3_region='us-west-2';", "SET threads=8;"]) {
		await db.run(statement)
	}

	const glob = S3_GLOB(opts.release)
	const describe = await db.runAndReadAll(`DESCRIBE SELECT * FROM read_parquet('${glob}') LIMIT 1`)
	const columns = describe.getRowObjects().map((row) => ({ column_name: String(row["column_name"]) }))
	const country = chooseCountryExpression(columns)
	const started = Date.now()

	await db.run(`
		COPY (
			SELECT names.primary AS name, ${chooseCategoryColumn(columns)} AS category, ${country.selectExpr}
			FROM read_parquet('${glob}', hive_partitioning = 1)
			WHERE confidence >= ${MIN_CONFIDENCE} AND names.primary IS NOT NULL
		) TO '${path}' (FORMAT PARQUET, COMPRESSION ZSTD)
	`)

	const summary = (
		await db.runAndReadAll(`SELECT count(*) AS n, count(DISTINCT country) AS c FROM read_parquet('${path}')`)
	).getRowObjects()[0]!

	db.closeSync()
	phase("ingest", `${path} (${((Date.now() - started) / 1000).toFixed(0)}s)`)

	return { path, rows: Number(summary["n"]), countries: Number(summary["c"]) }
}
