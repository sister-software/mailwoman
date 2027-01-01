// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The place-coverage receipt: the share of the WOF places the `wof-admin` adapter
 *   renders that hold a train row in the config's corpus.
 *
 *   The denominator is read from the WOF record store with the adapter's own rules
 *   (`rendersWOFAdminPlace` and `writesParentLocality` through `variantsFor`),
 *   so parentless dependent localities that the adapter never renders are excluded.
 *   The numerator counts places with a `wof-admin` train row by WOF id (`covered_by_id`)
 *   plus id-absent places whose rendered `(country, raw, sorted tags)` row matches an
 *   unaugmented `wof-admin` train row (`covered_by_twin`, covering deduplicated homonyms).
 *
 *   Rows are read through `stageTrainRows` less every group the corpus's evaluation-group policy lists.
 *   Under `read_order: stored` every train row is read once, so presence is training.
 *
 *   Under the mixture, presence is a precondition, and the draws decide.
 */

import { recordIDSQL } from "@mailwoman/corpus/adapters/record-id"
import type { CorpusDeletion } from "@mailwoman/corpus/overlay/deletions"
import { baseManifestFiles, localManifestFilePath } from "@mailwoman/corpus/overlay/manifest"
import { parquetColumnNames } from "@mailwoman/corpus/parquet/readers"
import {
	placetypeToTag,
	rendersWOFAdminPlace,
	variantsFor,
	WOF_NO_COUNTRY,
} from "@mailwoman/corpus/sdk/adapters/wof/admin/json/adapter"
import { COUNTRY_DISPLAY_NAME, renderHierarchy } from "@mailwoman/corpus/sdk/adapters/wof/json-rows"
import { stageTrainRows, type TrainManifestFile } from "@mailwoman/corpus/tools/support-index"
import type { TrainingConfig } from "@mailwoman/corpus/training/config/schema"
import {
	ancestorRecordsOf,
	readRefutedParentIDs,
	recordFromFeature,
	stripAttestation,
	type WOFFeature,
	type WOFRecord,
} from "@mailwoman/corpus/utils/wof-json"
import { type DisposableDuckDB, type DuckDBLimits, openDuckDB } from "@mailwoman/duckdb"
import {
	openWOFRecordStoreReader,
	refreshWOFRecordStore,
	wofRecordStorePathFor,
	wofRepositories,
} from "@mailwoman/gazetteer/whosonfirst/record-store"
import { md5Bytes } from "@mailwoman/platform-node/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { isFile } from "@mailwoman/platform-node/fs/readers/stat"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"

import { readListedGroups } from "../prominent/records.ts"

/**
 * The corpus source whose rows are the gazetteer's places.
 */
export const PLACE_SOURCE = "wof-admin"

/**
 * The WOF placetypes that {@linkcode placetypeToTag} maps to a component tag.
 */
const WOF_ADMIN_PLACETYPES: readonly string[] = [
	"country",
	"nation",
	"macroregion",
	"region",
	"macrocounty",
	"county",
	"localadmin",
	"locality",
	"borough",
	"macrohood",
	"neighbourhood",
	"microhood",
]

/**
 * The maximum number of resolved WOF records held in the ancestor lookup cache.
 */
const LOOKUP_CACHE_LIMIT = 500_000

/**
 * Covered and renderable places in one group of the report.
 */
export interface PlaceCount {
	covered: number
	renderable: number
	share: number
}

/**
 * The corpus-side coverage index read from `wof-admin` train files.
 */
export interface CoveredPlaces {
	places: Set<number>
	/**
	 * Sorted 64-bit MD5 hashes of `(country, normalized raw, sorted tags)` for
	 * unaugmented `wof-admin` train rows.
	 */
	rowKeys: BigUint64Array
	/**
	 * Sorted 64-bit MD5 hashes of `(country, span tag, normalized span text)` for
	 * unaugmented `wof-admin` train rows.
	 */
	placeNames: BigUint64Array
	filesRead: number
	trainRows: number
	listedGroups: number
}

export interface PlaceCoverageReport {
	receipt: "place_coverage"
	passed: boolean
	/**
	 * The share the config requires, `data.required_place_coverage`.
	 */
	required_share: number
	read_order: TrainingConfig["data"]["read_order"]
	/**
	 * `source_reps`, else `source_weights`, for {@linkcode PLACE_SOURCE}; `null`
	 * when the config sets neither.
	 */
	source_weight: number | null
	all: PlaceCount
	us: PlaceCount
	by_placetype: Record<string, PlaceCount>
	/**
	 * Renderable places matched directly by WOF id in train.
	 */
	covered_by_id: number
	/**
	 * ID-absent renderable places whose rendered row matches an unaugmented
	 * `wof-admin` train row by text and tags.
	 */
	covered_by_twin: number
	/**
	 * Dependent-locality records without a parent locality that `wof-admin` leaves
	 * unrendered, excluded from `renderable`.
	 */
	unrenderable_dependent_localities: number
	/**
	 * Places with a train row that the record store doesn't render, such as a
	 * record the store dropped since the build.
	 */
	covered_outside_store: number
	corpus: { manifest: string; files_read: number; train_rows: number; listed_groups: number }
	wof_repos: string
}

function count(covered: number, renderable: number): PlaceCount {
	return { covered, renderable, share: renderable ? covered / renderable : 0 }
}

function normalizeText(value: string): string {
	return value.trim().replaceAll(/\s+/g, " ").toLowerCase()
}

/**
 * Matches DuckDB's `md5_number_lower(text)`, which reads the upper 8 bytes of
 * the MD5 digest as little-endian uint64.
 */
function md5Lower64(text: string): bigint {
	return md5Bytes(text).readBigUInt64LE(8)
}

function rowKeyHash(country: string, raw: string, tags: readonly string[]): bigint {
	const sortedTags = [...tags].toSorted().join(",")

	return md5Lower64(`${country}\u001E${normalizeText(raw)}\u001E${sortedTags}`)
}

function nameKeyHash(country: string, tag: string, name: string): bigint {
	return md5Lower64(`${country}\u001E${tag}\u001E${normalizeText(name)}`)
}

function hasHash(sorted: BigUint64Array, target: bigint): boolean {
	let lo = 0
	let hi = sorted.length - 1

	while (lo <= hi) {
		const mid = (lo + hi) >>> 1
		const value = sorted[mid]!

		if (value === target) return true

		if (value < target) {
			lo = mid + 1
		} else {
			hi = mid - 1
		}
	}

	return false
}

function hasRenderedTwin(
	record: WOFRecord,
	variants: ReturnType<typeof variantsFor>,
	rowKeys: BigUint64Array
): boolean {
	const byWidth = [...variants].toSorted((a, b) => Object.keys(b.components).length - Object.keys(a.components).length)

	for (const variant of byWidth) {
		const rendered = renderHierarchy(variant.components, variant.layoutCountry ?? record.country)

		if (!rendered) continue

		if (hasHash(rowKeys, rowKeyHash(record.country, rendered.raw, Object.keys(rendered.components)))) {
			return true
		}
	}

	return false
}

async function readSortedHashes(db: DisposableDuckDB, sql: string): Promise<BigUint64Array> {
	const reader = await db.runAndReadAll(sql)
	const rows = reader.getRows()
	const out = new BigUint64Array(rows.length)

	for (let i = 0; i < rows.length; i++) {
		out[i] = BigInt(rows[i]![0] as bigint | number | string)
	}

	return out
}

/**
 * The WOF ids and canonical row hashes of the places with at least one
 * {@linkcode PLACE_SOURCE} train row in the manifest's files.
 *
 * A row's place is read from its `base_source_id`, else its own `source_id`.
 */
export async function readCoveredPlaces(manifestPath: string, limits: DuckDBLimits): Promise<CoveredPlaces> {
	const manifest = await readLocalJSONFile<{ deletions?: CorpusDeletion[] }>(manifestPath)
	const files = baseManifestFiles<TrainManifestFile>(manifest).filter((file) => file.source === PLACE_SOURCE)
	const listed = await readListedGroups(manifestPath)

	using db: DisposableDuckDB = await openDuckDB(limits)

	await db.run("CREATE TEMP TABLE excluded_ids (id VARCHAR)")
	await db.run("CREATE TEMP TABLE listed_groups (g VARCHAR PRIMARY KEY)")

	// The re-split sends a listed group's rows to `val` and `test`, and leaves the place's other groups in train.
	const listedGroups = [...listed.groups]

	for (let start = 0; start < listedGroups.length; start += 5000) {
		await db.run(
			`INSERT OR IGNORE INTO listed_groups VALUES ${listedGroups
				.slice(start, start + 5000)
				.map((group) => `('${group.replaceAll("'", "''")}')`)
				.join(", ")}`
		)
	}

	await db.run("CREATE TEMP TABLE covered (place BIGINT)")
	await db.run("CREATE TEMP TABLE covered_rows (k UBIGINT)")
	await db.run("CREATE TEMP TABLE covered_names (k UBIGINT)")

	let filesRead = 0
	let trainRows = 0

	for (const file of files) {
		const columns = await parquetColumnNames(localManifestFilePath(file.path))
		const id = columns.includes("base_source_id") ? "coalesce(base_source_id, source_id)" : "source_id"
		const place = `TRY_CAST(regexp_extract(${id}, '^wof-admin-([0-9]+)-', 1) AS BIGINT)`

		const hasTwinColumns =
			columns.includes("raw") &&
			columns.includes("country") &&
			columns.includes("span_starts") &&
			columns.includes("span_ends") &&
			columns.includes("span_tags")

		const unaugmented = columns.includes("augmentation") ? "(augmentation IS NULL OR augmentation = '')" : "true"

		const projection = hasTwinColumns
			? `${place} AS place, ` +
				`CASE WHEN ${unaugmented} THEN ` +
				`md5_number_lower(country || chr(30) || lower(regexp_replace(trim(raw), '\\s+', ' ', 'g')) || chr(30) || ` +
				`array_to_string(list_sort(span_tags), ',')) END AS row_key, ` +
				`CASE WHEN ${unaugmented} THEN ` +
				`list_transform(range(1, len(span_starts) + 1), lambda i: ` +
				`md5_number_lower(country || chr(30) || span_tags[i] || chr(30) || lower(regexp_replace(trim(substr(raw, span_starts[i] + 1, ` +
				`span_ends[i] - span_starts[i])), '\\s+', ' ', 'g')))) END AS name_keys`
			: `${place} AS place`

		const staged = await stageTrainRows(
			db,
			manifestPath,
			file,
			manifest.deletions ?? [],
			projection,
			limits,
			`${recordIDSQL(id)} NOT IN (SELECT g FROM listed_groups)`
		)

		if (staged === null) continue

		filesRead++
		trainRows += staged

		await db.run("INSERT INTO covered SELECT DISTINCT place FROM r WHERE place IS NOT NULL")

		if (hasTwinColumns) {
			await db.run("INSERT INTO covered_rows SELECT DISTINCT row_key FROM r WHERE row_key IS NOT NULL")
			await db.run("INSERT INTO covered_names SELECT DISTINCT unnest(name_keys) FROM r WHERE name_keys IS NOT NULL")
		}
	}

	const rows = (await db.runAndReadAll("SELECT DISTINCT place FROM covered")).getRowObjectsJson()
	const rowKeys = await readSortedHashes(db, "SELECT DISTINCT k FROM covered_rows ORDER BY k")
	const placeNames = await readSortedHashes(db, "SELECT DISTINCT k FROM covered_names ORDER BY k")

	return {
		places: new Set(rows.map((row) => Number(row["place"]))),
		rowKeys,
		placeNames,
		filesRead,
		trainRows,
		listedGroups: listed.groups.size,
	}
}

/**
 * Counts the renderable places, overall, in the US and by placetype,
 * and the count of each that `covered` holds.
 *
 * Reads the cached WOF record store directly without parsing full feature JSON for id-covered
 * records, refreshing the store only when absent or when `options.refresh` is set.
 */
export async function countRenderedPlaces(
	wofRepos: string,
	covered: ReadonlySet<number> | Pick<CoveredPlaces, "places" | "rowKeys" | "placeNames">,
	options: { refresh?: boolean } = {}
): Promise<
	Pick<
		PlaceCoverageReport,
		| "all"
		| "us"
		| "by_placetype"
		| "covered_by_id"
		| "covered_by_twin"
		| "unrenderable_dependent_localities"
		| "covered_outside_store"
	>
> {
	const places = "places" in covered ? covered.places : covered
	const rowKeys = "places" in covered ? covered.rowKeys : new BigUint64Array(0)
	const placeNames = "places" in covered ? covered.placeNames : new BigUint64Array(0)

	const storePath = wofRecordStorePathFor(wofRepos)

	if (options.refresh || !(await isFile(storePath))) {
		await refreshWOFRecordStore(storePath, wofRepos)
	}

	const repos = (await wofRepositories(wofRepos)).map((repo) => repo.basename())
	const inScope = new Set(repos)
	const refuted = await readRefutedParentIDs()

	using db = openWOFRecordStoreReader(storePath)

	const cache = new Map<number, WOFRecord | null>()
	const selectByID = db.prepare("SELECT repo, feature FROM wof_record WHERE id = ?")

	const lookup = (id: number): WOFRecord | undefined => {
		const cached = cache.get(id)

		if (cached !== undefined) {
			cache.delete(id)
			cache.set(id, cached)

			return cached ?? undefined
		}

		const stored = selectByID.get(id) as { repo: string; feature: string } | undefined

		const parsed =
			stored && inScope.has(stored.repo)
				? recordFromFeature(parseJSONStrict<WOFFeature>(stored.feature), refuted)
				: null

		const record = parsed && rendersWOFAdminPlace(parsed) ? parsed : null

		cache.set(id, record)

		if (cache.size > LOOKUP_CACHE_LIMIT) {
			cache.delete(cache.keys().next().value!)
		}

		return record ?? undefined
	}

	const placeholders = WOF_ADMIN_PLACETYPES.map(() => "?").join(", ")

	const statement = db.prepare(
		`SELECT id, repo, country, placetype, ` +
			`json_extract(feature, '$.type') AS feature_type, ` +
			`json_extract(feature, '$.properties."wof:name"') AS raw_name, ` +
			`json_extract(feature, '$.properties."mz:is_current"') AS is_current, ` +
			`feature ` +
			`FROM wof_record ` +
			`WHERE placetype IN (${placeholders}) AND country != '' AND country != ? ` +
			`ORDER BY id`
	)

	const totals = new Map<string, { covered: number; renderable: number }>()
	const seen = new Set<number>()
	let usCovered = 0
	let usRenderable = 0
	let coveredByID = 0
	let coveredByTwin = 0
	let unrenderableDependentLocalities = 0

	for (const row of statement.iterate(...WOF_ADMIN_PLACETYPES, WOF_NO_COUNTRY) as Iterable<{
		id: number
		repo: string
		country: string
		placetype: string
		feature_type: unknown
		raw_name: unknown
		is_current: unknown
		feature: string
	}>) {
		if (!inScope.has(row.repo)) continue

		if (row.feature_type !== "Feature") continue

		const current =
			typeof row.is_current === "number"
				? row.is_current
				: typeof row.is_current === "string"
					? Number(row.is_current)
					: 1

		if (current === 0) continue

		const name = typeof row.raw_name === "string" ? stripAttestation(row.raw_name) : ""

		if (!name) continue

		const country = row.country.toUpperCase()

		if (!country || country === WOF_NO_COUNTRY) continue

		const id = Number(row.id)
		const hitByID = places.has(id)
		let hit = hitByID

		if (hitByID) {
			coveredByID++
		} else {
			const tag = placetypeToTag(row.placetype)
			const isDependentLocality = tag === "dependent_locality"
			const canonicalSelfName = tag === "country" ? (COUNTRY_DISPLAY_NAME[country] ?? name) : name

			const mayHaveTwin =
				tag != null && rowKeys.length > 0 && hasHash(placeNames, nameKeyHash(country, tag, canonicalSelfName))

			if (isDependentLocality || mayHaveTwin) {
				const parsed = recordFromFeature(parseJSONStrict<WOFFeature>(row.feature), refuted)
				const record = parsed && rendersWOFAdminPlace(parsed) ? parsed : undefined

				if (!record) continue

				const ancestors = ancestorRecordsOf(record, lookup, placetypeToTag)
				const variants = variantsFor(record, ancestors, { key: "default", value: canonicalSelfName })

				if (!variants.length) {
					unrenderableDependentLocalities++

					continue
				}

				if (mayHaveTwin && hasRenderedTwin(record, variants, rowKeys)) {
					hit = true

					coveredByTwin++
				}
			}
		}

		const tally = totals.get(row.placetype) ?? { covered: 0, renderable: 0 }

		tally.renderable++
		tally.covered += hit ? 1 : 0
		totals.set(row.placetype, tally)
		seen.add(id)

		// country-branch: the receipt reports the United States as one extra count beside `all`.
		// A per-country table in the receipt would replace it.
		if (country === "US") {
			usRenderable++
			usCovered += hit ? 1 : 0
		}
	}

	let allCovered = 0
	let allRenderable = 0

	for (const tally of totals.values()) {
		allCovered += tally.covered
		allRenderable += tally.renderable
	}

	return {
		all: count(allCovered, allRenderable),
		us: count(usCovered, usRenderable),
		by_placetype: Object.fromEntries(
			[...totals.entries()]
				.toSorted(([a], [b]) => a.localeCompare(b))
				.map(([type, t]) => [type, count(t.covered, t.renderable)])
		),
		covered_by_id: coveredByID,
		covered_by_twin: coveredByTwin,
		unrenderable_dependent_localities: unrenderableDependentLocalities,
		covered_outside_store: [...places].filter((id) => !seen.has(id)).length,
	}
}

/**
 * The place-coverage receipt for `config`: it passes when the covered share of
 * every renderable place reaches `data.required_place_coverage` and the config
 * draws {@linkcode PLACE_SOURCE} at a weight above zero.
 */
export async function placeCoverageReport(options: {
	config: TrainingConfig
	manifest: string
	wofRepos: string
	limits: DuckDBLimits
	/**
	 * The share to require in place of `data.required_place_coverage`, to measure a config that sets none.
	 */
	required?: number
	/**
	 * Force a refresh of the WOF record store from the clones under `wofRepos` before scanning.
	 */
	refresh?: boolean
}): Promise<PlaceCoverageReport> {
	const { config } = options
	const required = options.required ?? config.data.required_place_coverage

	if (typeof required !== "number") {
		throw new TypeError("the config sets no data.required_place_coverage, and no required share was given")
	}

	const corpus = await readCoveredPlaces(options.manifest, options.limits)
	const counts = await countRenderedPlaces(options.wofRepos, corpus, { refresh: options.refresh })
	const sourceWeight = config.data.source_reps?.[PLACE_SOURCE] ?? config.data.source_weights?.[PLACE_SOURCE] ?? null

	return {
		receipt: "place_coverage",
		passed: counts.all.share >= required && sourceWeight !== 0,
		required_share: required,
		read_order: config.data.read_order,
		source_weight: sourceWeight,
		...counts,
		corpus: {
			manifest: options.manifest,
			files_read: corpus.filesRead,
			train_rows: corpus.trainRows,
			listed_groups: corpus.listedGroups,
		},
		wof_repos: options.wofRepos,
	}
}
