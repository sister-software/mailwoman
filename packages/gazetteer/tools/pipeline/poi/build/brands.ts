// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The POI brand lexicon builder — part 1 of 2 (part 2 wires `lookupPOIBrand` into the runtime
 *   pipeline. no pipeline wiring here). Reads a built `poi.db` (Overture Places, the `poi` table
 *   `build-poi.ts` materializes) read-only via `node:sqlite` and aggregates its `(brand_wikidata,
 *   name)` pairs into a `@mailwoman/poi-taxonomy` brand table: one row per Wikidata QID, its
 *   most-frequently observed name plus alias spellings that clear a noise floor.
 *
 *   The output (`poi-taxonomy/data/brands.json`) is committed.
 *   A rebuild against the same `poi.db` must be byte-identical.
 *
 *   Every ordering decision in {@linkcode aggregateBrands} is an explicit, deterministic tie-break
 *   (rows desc → QID asc for brands. count desc → name asc for the modal pick. alphabetical for aliases),
 *   never left to SQL row order or `Map` iteration order.
 *
 *   Two phases, split the way `build-poi.ts` splits ingest from materialize,
 *   so the aggregation logic is unit-testable without touching sqlite:
 *
 *   1. {@linkcode readBrandNameCounts} / {@linkcode readSourceLayer} — `node:sqlite`, read-only,
 *      the exact `group BY brand_wikidata, name` aggregate plus the source layer's manifest identity.
 *   2. {@linkcode aggregateBrands} — a pure function over an `Iterable<BrandNameCount>`
 *      (real rows or an injected test fixture) — mirrors `build-poi.ts`'s injected-`rows` injection
 *      point (`POISourceRow`) and `chooseCategoryColumn`'s pure-function-over-decoded-rows pattern.
 */

import { readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { obligationFindings, ObligationRefusal } from "@mailwoman/license/refusals"
import { makeDirectories, writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { workspacePathBuilder } from "@mailwoman/platform-node/paths"
import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import type { BrandRecord, POIBrandSourceLayer, POIBrandTable } from "@mailwoman/poi-taxonomy"
import { poiDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { POIDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { dirname, type PathBuilder, type PathBuilderLike } from "path-ts"

import { DEFAULT_DOMINANCE, DEFAULT_MIN_ROWS } from "#tools/pipeline/poi/defaults"

/**
 * The brand table's own schema/data version — bump when the shape or matching semantics change.
 *
 * Independent of {@link POIBrandSourceLayer.version}, which tracks the source
 * `poi.db`'s own layer-manifest version.
 */
export const BRAND_TABLE_VERSION = "0.3.0"

/**
 * Default `poi.db` read location.
 *
 * Same default `build/poi.tsx`'s command uses for its `--out`.
 */
export function defaultPOIDatabasePath(): PathBuilder {
	return poiDatabasePath("poi.db")
}

/**
 * Default commit location: `poi-taxonomy/data/brands.json`.
 *
 * Resolved via `repoRootPath` (source-vs-compiled-tree-aware — see `core/utils/repo.ts`)
 * rather than a hand-rolled relative path off `import.meta.dirname`: this module's directory
 * depth relative to the repo root differs between source (`mailwoman/gazetteer-pipeline/poi/`)
 * and compiled (`mailwoman/out/gazetteer-pipeline/poi/`) trees, so a fixed `../../../`
 * would resolve to the wrong package under `yarn compile`'s output.
 */
export function defaultBrandTableOutPath(): PathBuilder {
	return workspacePathBuilder("poi-taxonomy", "data", "brands.json")
}

/**
 * One `(brand_wikidata, name)` group from `poi` — the injected-iterator injection
 * point (mirrors `POISourceRow`).
 *
 * When the source table stores Overture's `brand.names.primary` (`brand_name`),
 * {@link brandName} stores it so canonical chain names are captured alongside place names.
 */
export interface BrandNameCount {
	wikidata: string
	name: string
	n: number
	brandName?: string | null
}

/**
 * Throws when `license` declares any share-alike obligation (such as `ODbL-1.0` or `CC-BY-SA`),
 * preventing OSM or other share-alike POI layers from entering shipped `brands.json`.
 */
function assertPermissiveBrandSource(source: { name: string; license?: string | null }): void {
	if (!source.license) return

	const findings = obligationFindings(source.license, [ObligationRefusal.ShareAlike])

	if (findings.length) {
		throw new Error(
			`buildBrandTable refuses share-alike source layer "${source.name}" (${findings.map((finding) => finding.reason).join("; ")}); shipped brands.json admits permissive sources only.`
		)
	}
}

/**
 * Reads the exact aggregate the design calls for:
 * `select brand_wikidata, name, count(*) n from poi where brand_wikidata is not NULL and name is not NULL group BY brand_wikidata, name`
 * (including `brand_name` from Overture `brand.names.primary` when present on the table).
 *
 * Opens `dbPath` read-only.
 * This builder only ever reads a sealed `poi.db`, never writes one.
 */
export function readBrandNameCounts(dbPath: PathBuilderLike): BrandNameCount[] {
	using db = new DatabaseClient<POIDatabase>(dbPath, { readOnly: true })

	const tableColumns = allRows<{ name: string }>(db.prepare("PRAGMA table_info(poi)"))
	const hasBrandName = tableColumns.some((column) => column.name === "brand_name")

	if (hasBrandName) {
		return allRows<BrandNameCount>(
			db.prepare(
				`SELECT brand_wikidata AS wikidata, name, brand_name AS brandName, COUNT(*) AS n
				 FROM poi
				 WHERE brand_wikidata IS NOT NULL AND name IS NOT NULL
				 GROUP BY brand_wikidata, name, brand_name`
			)
		)
	}

	return allRows<BrandNameCount>(
		db.prepare(
			`SELECT brand_wikidata AS wikidata, name, COUNT(*) AS n
			 FROM poi
			 WHERE brand_wikidata IS NOT NULL AND name IS NOT NULL
			 GROUP BY brand_wikidata, name`
		)
	)
}

/**
 * Reads `dbPath`'s layer manifest and narrows it to what {@link POIBrandSourceLayer} needs,
 * refusing any layer whose recorded license declares share-alike obligations.
 */
export async function readSourceLayer(dbPath: PathBuilderLike): Promise<POIBrandSourceLayer> {
	using kdb = new DatabaseClient<layerschemadatabase>(dbPath, { readOnly: true })

	const manifest = await readLayerManifest(kdb)

	assertPermissiveBrandSource({ name: manifest.name, license: manifest.license })

	return {
		name: manifest.name,
		version: manifest.version,
		sourceVintage: manifest.sourceVintage,
		license: manifest.license,
	}
}

/**
 * {@link aggregateBrands}'s pre-branded output — a plain-string `wikidata`,
 * cast to `BrandRecord["wikidata"]` by the caller.
 */
interface RawBrandAggregate {
	wikidata: string
	name: string
	aliases: string[]
	rows: number
}

const SCRIPT_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
	[/\p{Script=Hangul}/u, "Hang"],
	[/[\p{Script=Hiragana}\p{Script=Katakana}]/u, "Jpan"],
	[/\p{Script=Han}/u, "Hani"],
	[/\p{Script=Cyrillic}/u, "Cyrl"],
	[/\p{Script=Arabic}/u, "Arab"],
	[/\p{Script=Greek}/u, "Grek"],
	[/\p{Script=Hebrew}/u, "Hebr"],
	[/\p{Script=Thai}/u, "Thai"],
	[/\p{Script=Devanagari}/u, "Deva"],
	[/\p{Script=Latin}/u, "Latn"],
]

function primaryScriptOf(name: string): string {
	for (const [pattern, script] of SCRIPT_PATTERNS) {
		if (pattern.test(name)) return script
	}

	return "Other"
}

/**
 * Aggregates per-QID brand name counts without touching SQLite.
 *
 * Per QID, `rows` sums counts and `name` picks the modal variant.
 * `aliases` keeps variants clearing `max(3, 1% of rows)`.
 * QIDs below `minRows` or `dominance` are dropped.
 *
 * Canonical share sums each script's case-folded modal name clearing the noise floor.
 * Multi-script chains pass while mistagged single-script QIDs drop.
 */
export function aggregateBrands(
	rows: Iterable<BrandNameCount>,
	minRows: number = DEFAULT_MIN_ROWS,
	dominance: number = DEFAULT_DOMINANCE
): RawBrandAggregate[] {
	const byBrand = new Map<string, Map<string, number>>()
	const brandPrimaryNames = new Map<string, Map<string, number>>()

	for (const row of rows) {
		let variants = byBrand.get(row.wikidata)

		if (!variants) {
			variants = new Map()
			byBrand.set(row.wikidata, variants)
		}

		variants.set(row.name, (variants.get(row.name) ?? 0) + row.n)

		const primaryBrandName = row.brandName?.trim()

		if (primaryBrandName) {
			let primaries = brandPrimaryNames.get(row.wikidata)

			if (!primaries) {
				primaries = new Map()
				brandPrimaryNames.set(row.wikidata, primaries)
			}

			primaries.set(primaryBrandName, (primaries.get(primaryBrandName) ?? 0) + row.n)
		}
	}

	const brands: RawBrandAggregate[] = []

	for (const [wikidata, variants] of byBrand) {
		const total = [...variants.values()].reduce((sum, n) => sum + n, 0)

		if (total < minRows) continue

		const sortedVariants = [...variants.entries()].toSorted(
			([nameA, nA], [nameB, nB]) => nB - nA || nameA.localeCompare(nameB)
		)

		const modalName = sortedVariants[0]![0]
		const modalScript = primaryScriptOf(modalName)
		const noiseFloor = Math.max(3, total * 0.01)

		// Group case-folded counts by script so multi-script chains keep their share.
		const byScript = new Map<string, Map<string, number>>()

		for (const [name, n] of variants) {
			const script = primaryScriptOf(name)
			let scriptMap = byScript.get(script)

			if (!scriptMap) {
				scriptMap = new Map()
				byScript.set(script, scriptMap)
			}

			const folded = name.toLocaleLowerCase("en")

			scriptMap.set(folded, (scriptMap.get(folded) ?? 0) + n)
		}

		let canonicalCount = 0

		for (const [script, scriptMap] of byScript) {
			const scriptModal = Math.max(...scriptMap.values())

			if (script === modalScript || scriptModal >= noiseFloor) {
				canonicalCount += scriptModal
			}
		}

		if (canonicalCount / total < dominance) continue

		const aliasSet = new Set(
			sortedVariants
				.slice(1)
				.filter(([, n]) => n >= noiseFloor)
				.map(([name]) => name)
		)

		const primaries = brandPrimaryNames.get(wikidata)

		if (primaries) {
			for (const [primaryName, count] of primaries) {
				if (primaryName !== modalName && count >= noiseFloor) {
					aliasSet.add(primaryName)
				}
			}
		}

		const aliases = [...aliasSet].toSorted((a, b) => a.localeCompare(b))

		brands.push({ wikidata, name: modalName, aliases, rows: total })
	}

	brands.sort((a, b) => b.rows - a.rows || a.wikidata.localeCompare(b.wikidata))

	return brands
}

export interface BuildBrandTableOptions {
	/**
	 * A built `poi.db` to read.
	 *
	 * Ignored when `rows` is given.
	 * Required (along with `sourceLayer`, or it's read from here too) unless `rows` is given.
	 */
	dbPath?: PathBuilderLike
	/**
	 * Injected row source — the injection point.
	 *
	 * When given, `node:sqlite` is never touched.
	 */
	rows?: Iterable<BrandNameCount>
	/**
	 * Injected source-layer identity — bypasses reading `dbPath`'s layer manifest.
	 *
	 * Required when `rows` is given without `dbPath`.
	 */
	sourceLayer?: POIBrandSourceLayer
	minRows?: number
	/**
	 * Dominance floor — see {@link aggregateBrands}.
	 *
	 * @defaultValue {@linkcode DEFAULT_DOMINANCE}
	 */
	dominance?: number
	/**
	 * The brand table's own `version` field.
	 *
	 * @defaultValue {@linkcode BRAND_TABLE_VERSION}
	 */
	version?: string
}

/**
 * Builds a {@link POIBrandTable} in memory: read (or take injected) rows →
 * {@link aggregateBrands} → wrap with the source layer's manifest identity.
 * Doesn't write anything — see {@link writeBrandTable}.
 */
export async function buildBrandTable(opts: BuildBrandTableOptions = {}): Promise<POIBrandTable> {
	if (!opts.rows && !opts.dbPath) {
		throw new Error("buildBrandTable: pass either `rows` (test/injected source) or `dbPath` (a built poi.db)")
	}

	if (!opts.sourceLayer && !opts.dbPath) {
		throw new Error("buildBrandTable: pass either `sourceLayer` (test/injected source) or `dbPath` (a built poi.db)")
	}

	const sourceLayer = opts.sourceLayer ?? (await readSourceLayer(opts.dbPath!))

	assertPermissiveBrandSource(sourceLayer)

	const rows = opts.rows ?? readBrandNameCounts(opts.dbPath!)

	const brands: BrandRecord[] = aggregateBrands(
		rows,
		opts.minRows ?? DEFAULT_MIN_ROWS,
		opts.dominance ?? DEFAULT_DOMINANCE
	).map((b) => ({
		wikidata: b.wikidata as BrandRecord["wikidata"],
		name: b.name,
		aliases: b.aliases,
		rows: b.rows,
	}))

	return { version: opts.version ?? BRAND_TABLE_VERSION, sourceLayer, brands }
}

/**
 * Stable, deterministic serialization — tab-indented (matches `taxonomy.json`), trailing newline.
 */
export function serializeBrandTable(table: POIBrandTable): string {
	return prettyJSON(table)
}

/**
 * Writes `table` to `out` (creating parent directories as needed) via {@link serializeBrandTable}.
 */
export async function writeBrandTable(table: POIBrandTable, out: PathBuilderLike): Promise<void> {
	await makeDirectories(dirname(out))
	await writeLocalFile(serializeBrandTable(table), out)
}
