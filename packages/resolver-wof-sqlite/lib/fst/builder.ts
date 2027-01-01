// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build an FST (finite-state transducer) from a WOF SQLite database.
 *
 *   The FST maps normalized token sequences to PlaceEntry arrays, pre-computing the valid
 *   interpretations for every prefix of every place name in the gazetteer.
 *
 *   Build pipeline: open WOF DB → query spr + names → normalize names → insert into
 *   trie → attach PlaceEntry at terminals → return FSTMatcher.
 */

import { GEONAMES_ID_BASE, OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { allRows, getRow } from "@mailwoman/platform-node/utils/sqlite-rows"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePath } from "path-ts"

import { buildFSTDel1Sidecar, type BuiltFSTDel1Sidecar } from "#fst/del1-sidecar"
import { readWOFSourceIdentity } from "#fst/freshness"
import type { FSTNode } from "#fst/matcher"
import { FSTMatcher, normalizeTokens } from "#fst/matcher"
import type { BuildFSTOpts, BuildFSTResult, FSTProvenance, PlaceEntry, PlacetypeID } from "#fst/types"
import type { WOFDatabase } from "#schema"
import { loadImportanceSplit } from "#schema/place-importance"

const DEFAULT_PLACETYPES: PlacetypeID[] = [
	"country",
	"region",
	"county",
	"locality",
	"localadmin",
	"borough",
	"neighbourhood",
]

// country-branch: an FST built with no country list holds the places of one country, the US.
// The commit that added the default recorded no reason, and a required `countries` option would replace it.
const DEFAULT_COUNTRIES = ["US"]
const DEFAULT_LANGUAGES = ["eng", ""]
/**
 * Ids per `IN (…)` batch.
 *
 * SQLITE_MAX_VARIABLE_NUMBER defaults to 32,766. 500 matches the name-load batch a
 * few phases down, so both read paths bind the same shape.
 */
const ANCESTOR_CHUNK = 500

/**
 * Unambiguous road designators that signal a bogus road-as-neighborhood record
 * when they end a multi-word, point-only, unpopulated WOF `neighbourhood` primary name.
 */
const ROAD_NEIGHBORHOOD_DESIGNATORS: ReadonlySet<string> = new Set([
	"rd",
	"road",
	"st",
	"street",
	"ave",
	"avenue",
	"blvd",
	"boulevard",
	"dr",
	"drive",
	"ln",
	"lane",
	"hwy",
	"highway",
	"marg",
	"salai",
])

/**
 * Minimum normalized token count required before treating a trailing road designator as a
 * street-titled neighborhood, so single-word place names such as `Salai` stay intact.
 */
const MIN_ROAD_NEIGHBORHOOD_TOKENS = 2

interface SprRow {
	id: number
	name: string
	placetype: string
	parent_id: number
	latitude: number
	longitude: number
	min_latitude?: number | null
	max_latitude?: number | null
	min_longitude?: number | null
	max_longitude?: number | null
	population?: number | null
}

/**
 * Reports whether a WOF `spr` row is an unpopulated, point-only `neighbourhood` whose primary
 * name ends in an unambiguous road designator (such as `Bellary Rd` or `Outer Ring Road`).
 *
 * Populated records, polygon-backed neighborhoods, non-neighborhood placetypes,
 * and single-word place names return `false`.
 */
export function isPointOnlyUnpopulatedRoadNeighborhood(row: {
	readonly placetype: string
	readonly name: string
	readonly population?: number | null
	readonly min_latitude?: number | null
	readonly max_latitude?: number | null
	readonly min_longitude?: number | null
	readonly max_longitude?: number | null
}): boolean {
	if (row.placetype !== "neighbourhood") return false

	if ((row.population ?? 0) > 0) return false

	const hasPolygonBbox =
		row.min_latitude != null &&
		row.max_latitude != null &&
		row.min_longitude != null &&
		row.max_longitude != null &&
		(row.min_latitude !== row.max_latitude || row.min_longitude !== row.max_longitude)

	if (hasPolygonBbox) return false

	const tokens = normalizeTokens(row.name)

	if (tokens.length < MIN_ROAD_NEIGHBORHOOD_TOKENS) return false

	return ROAD_NEIGHBORHOOD_DESIGNATORS.has(tokens.at(-1)!)
}

interface NameRow {
	id: number
	name: string
	language: string
	privateuse: string
}

export async function buildFSTFromWOF(opts: BuildFSTOpts): Promise<{
	matcher: FSTMatcher
	provenance: FSTProvenance
	result: BuildFSTResult
	del1Sidecar?: BuiltFSTDel1Sidecar
}> {
	const countries = opts.countries ?? DEFAULT_COUNTRIES
	const placetypes = opts.placetypes ?? DEFAULT_PLACETYPES
	const languages = opts.languages ?? DEFAULT_LANGUAGES
	const progress = opts.onProgress ?? (() => {})
	const dbPath = resolvePath(opts.dbPath)

	progress("open", dbPath)
	using db = new DatabaseClient<WOFDatabase>(dbPath, { open: true })

	progress("spr", `Loading places for countries=[${countries}], placetypes=[${placetypes}]`)
	const placeholders = (arr: string[]) => arr.map(() => "?").join(",")

	const sprCols = new Set(
		allRows<{ name: string }>(db.prepare("SELECT name FROM pragma_table_info('spr')")).map((column) => column.name)
	)

	const hasBboxCols =
		sprCols.has("min_latitude") &&
		sprCols.has("max_latitude") &&
		sprCols.has("min_longitude") &&
		sprCols.has("max_longitude")

	const hasPopulationTable =
		allRows<{ name: string }>(
			db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'place_population'")
		).length > 0

	const bboxSelect = hasBboxCols
		? ", s.min_latitude, s.max_latitude, s.min_longitude, s.max_longitude"
		: ", NULL AS min_latitude, NULL AS max_latitude, NULL AS min_longitude, NULL AS max_longitude"

	const popSelect = hasPopulationTable ? ", COALESCE(pp.population, 0) AS population" : ", 0 AS population"
	const popJoin = hasPopulationTable ? " LEFT JOIN place_population pp ON pp.id = s.id" : ""

	const sprStmt = db.prepare(
		`SELECT s.id, s.name, s.placetype, s.parent_id, s.latitude, s.longitude${bboxSelect}${popSelect}
		 FROM spr s${popJoin}
		 WHERE s.is_current = 1
		   AND s.country IN (${placeholders(countries)})
		   AND s.placetype IN (${placeholders(placetypes)})`
	)

	const loadedSprRows = allRows<SprRow>(sprStmt, ...countries, ...placetypes)
	const sprRows: SprRow[] = []
	let excludedRoadNeighborhoods = 0

	for (const row of loadedSprRows) {
		if (isPointOnlyUnpopulatedRoadNeighborhood(row)) {
			excludedRoadNeighborhoods++

			continue
		}

		sprRows.push(row)
	}

	progress(
		"spr",
		`Loaded ${sprRows.length} places` +
			(excludedRoadNeighborhoods
				? ` (${excludedRoadNeighborhoods} point-only unpopulated road neighborhoods excluded)`
				: "")
	)

	// An FST ships in npm packages whose license cannot include the Open Database License,
	// so no place the admin build added from Overture Divisions may reach one.
	const overturePlaces = sprRows.filter((row) => row.id >= OVERTURE_ID_BASE && row.id < GEONAMES_ID_BASE).length

	if (overturePlaces) {
		throw new Error(
			`buildFSTFromWOF: ${overturePlaces} of ${sprRows.length} places for [${countries}] come from Overture ` +
				"Divisions, which is ODbL; build the FST from countries the admin build adds no Overture places for"
		)
	}

	const sprByID = new Map<number, SprRow>()

	for (const row of sprRows) {
		sprByID.set(row.id, row)
	}

	// Load parent rows that might be outside the placetype filter, such as a country for a region.
	const parentStmt = db.prepare("SELECT id, name, placetype, parent_id, latitude, longitude FROM spr WHERE id = ?")

	// Fallback for a sentinel parent_id (-1, -4, …): the ancestors table,
	// read in chunked `IN (…)` batches once.
	// Sort IDs in county → region → country order so one pass groups the rows.
	const ancestorsByID = new Map<number, number[]>()

	try {
		const orphanIDs = sprRows.filter((row) => row.parent_id <= 0).map((row) => row.id)

		for (let i = 0; i < orphanIDs.length; i += ANCESTOR_CHUNK) {
			const chunk = orphanIDs.slice(i, i + ANCESTOR_CHUNK)

			const rows = allRows<{ id: number; ancestor_id: number }>(
				db.prepare(
					`SELECT DISTINCT id, ancestor_id FROM ancestors
					 WHERE id IN (${chunk.map(() => "?").join(",")}) AND ancestor_placetype IN ('country', 'region', 'county')
					 ORDER BY id, CASE ancestor_placetype
					   WHEN 'county' THEN 1
					   WHEN 'region' THEN 2
					   WHEN 'country' THEN 3
					 END`
				),
				...chunk
			)

			for (const row of rows) {
				let chain = ancestorsByID.get(row.id)

				if (!chain) {
					ancestorsByID.set(row.id, (chain = []))
				}

				chain.push(row.ancestor_id)
			}
		}
	} catch {
		progress("ancestors", "No ancestors table — sentinel parent_ids will produce empty chains")
	}

	function resolveParentChain(id: number): number[] {
		const row = sprByID.get(id)

		if (!row) return []

		if (row.parent_id <= 0) {
			return (ancestorsByID.get(id) ?? []).filter((ancestorID) => ancestorID !== id)
		}

		const chain: number[] = []
		let current = row.parent_id
		const seen = new Set<number>([id])

		while (current > 0 && !seen.has(current)) {
			seen.add(current)
			chain.push(current)
			let parentRow = sprByID.get(current)

			if (!parentRow) {
				const fetched = getRow<SprRow>(parentStmt, current)

				if (!fetched) break
				parentRow = fetched
				sprByID.set(current, parentRow)
			}

			if (parentRow.parent_id > 0 && parentRow.parent_id !== current) {
				current = parentRow.parent_id
			} else {
				break
			}
		}

		return chain
	}

	// Load both scores (the two-score split).
	// Referential is always population-anchored and never read out of a legacy
	// `place_importance` column, because a legacy row that got a Wikipedia score overwrote
	// whatever population would have said and the two are indistinguishable afterwards.
	// Encyclopedic importance remains available to consumers and is never handed to the decoder.
	// `loadImportanceSplit` handles all four schema generations.
	// Provenance records the source so the artifact identifies the schema it read.
	progress("importance", "Loading referential + encyclopedic scores")
	const split = loadImportanceSplit(db)

	progress(
		"importance",
		`${split.referential.size} referential, ${split.encyclopedic.size} encyclopedic (source: ${split.source}` +
			(split.legacyFallbackRows ? `, ${split.legacyFallbackRows} legacy rows attributed to the population pass` : "") +
			")"
	)

	progress("names", "Loading name variants")
	const placeIDs = sprRows.map((r) => r.id)
	const namesByPlace = new Map<number, string[]>()

	const allLanguages = languages.includes("*")

	// A WOF record can hold an alias the Overture step added to it.
	// A database built before `names.source` existed holds no such alias,
	// because the Overture step then wrote only its own places.
	const hasSource = allRows<{ name: string }>(db.prepare("SELECT name FROM pragma_table_info('names')")).some(
		(column) => column.name === "source"
	)

	const sourceFilter = hasSource ? " AND source != 'overture'" : ""

	for (let i = 0; i < placeIDs.length; i += 500) {
		const chunk = placeIDs.slice(i, i + 500)
		const idPlaceholders = chunk.map(() => "?").join(",")

		const nameStmt = allLanguages
			? db.prepare(`SELECT id, name, language, privateuse FROM names WHERE id IN (${idPlaceholders})${sourceFilter}`)
			: db.prepare(
					`SELECT id, name, language, privateuse FROM names WHERE id IN (${idPlaceholders}) AND language IN (${languages.map(() => "?").join(",")})${sourceFilter}`
				)

		const nameRows = allLanguages
			? allRows<NameRow>(nameStmt, ...chunk)
			: allRows<NameRow>(nameStmt, ...chunk, ...languages)

		for (const row of nameRows) {
			const existing = namesByPlace.get(row.id) ?? []

			if (!existing.includes(row.name)) {
				existing.push(row.name)
			}

			namesByPlace.set(row.id, existing)
		}
	}

	progress("names", `Loaded names for ${namesByPlace.size} places`)

	progress("trie", "Building trie")
	const nodes: FSTNode[] = [{ edges: new Map(), places: [] }]

	// Degenerate-surface curation (see BuildFSTOpts.excludeSurfaces).
	// Applied to the whole normalized surface only.
	// A multi-token name containing a function word ("los angeles") is never affected.
	const excludeSurfaces = opts.excludeSurfaces
	const excludeAllTokensOf = opts.excludeAllTokensOf
	let excludedCount = excludedRoadNeighborhoods

	function isDegenerate(tokens: string[]): boolean {
		if (!tokens.length) return false

		if (excludeSurfaces?.has(tokens.join(" "))) return true

		if (excludeAllTokensOf && tokens.every((t) => excludeAllTokensOf.has(t))) return true

		return false
	}

	// Surface-ambiguity classes are per-surface facts, so clone the entry for each
	// insertion and attach that surface's count.
	// The same place under "nyc" and "new york city" records a separate ambiguity count for each surface.
	// An absent map means entries have no count for back-compat bytes.
	const surfaceCountryCounts = opts.surfaceCountryCounts

	function insertName(tokens: string[], entry: PlaceEntry): boolean {
		if (!tokens.length) return false

		if (isDegenerate(tokens)) {
			excludedCount++

			return false
		}

		let stateID = 0

		for (const t of tokens) {
			const node = nodes[stateID]!
			let next = node.edges.get(t)

			if (!next) {
				next = nodes.length
				nodes.push({ edges: new Map(), places: [] })
				node.edges.set(t, next)
			}

			stateID = next
		}

		const existing = nodes[stateID]!.places

		if (!existing.some((p) => p.wofID === entry.wofID && p.placetype === entry.placetype)) {
			if (surfaceCountryCounts) {
				const count = surfaceCountryCounts.get(tokens.join(" "))
				existing.push({ ...entry, crossCountryBranches: Math.min(count ?? 1, 255) })
			} else {
				existing.push(entry)
			}
		}

		return true
	}

	let insertCount = 0

	for (const row of sprRows) {
		const parentChain = resolveParentChain(row.id)

		const encyclopedic = split.encyclopedic.get(row.id)

		const entry: PlaceEntry = {
			wofID: row.id,
			placetype: row.placetype as PlacetypeID,
			name: row.name,
			parentChain,
			referential: split.referential.get(row.id) ?? 0,
			// A place with no Wikipedia article is `null` rather than a zero.
			// The serializer's per-place presence bit reads `!== null`.
			encyclopedic: encyclopedic ?? null,
			lat: row.latitude,
			lon: row.longitude,
			crossCountryBranches: null,
		}

		const primaryTokens = normalizeTokens(row.name)

		if (insertName(primaryTokens, entry)) {
			insertCount++
		}

		const altNames = namesByPlace.get(row.id) ?? []

		for (const altName of altNames) {
			if (altName === row.name) continue
			const altTokens = normalizeTokens(altName)

			if (altTokens.length && altTokens.join(" ") !== primaryTokens.join(" ") && insertName(altTokens, entry)) {
				insertCount++
			}
		}
	}

	progress(
		"done",
		`Built trie: ${nodes.length} states, ${insertCount} name insertions` +
			(excludedCount > 0 ? ` (${excludedCount} degenerate surfaces excluded)` : "")
	)

	const edgeCount = nodes.reduce((sum, n) => sum + n.edges.size, 0)
	const matcher = FSTMatcher.fromNodes(nodes)

	// The build stamp.
	// `sourceDB` by itself cannot tell a reader whether this artifact matches the database
	// at that path, because the admin database is sealed and replaced by a rebuild
	// so the path is constant across every generation.
	// `sourceIdentity` lets a caller that already knows the digest, or is building
	// from something that's not a file at all, supply it instead.
	progress("stamp", `Reading source identity for ${dbPath}`)
	const source = opts.sourceIdentity ?? (await readWOFSourceIdentity(dbPath))

	const provenance: FSTProvenance = {
		builtAt: new Date().toISOString(),
		countries,
		stateCount: nodes.length,
		placeCount: sprRows.length,
		edgeCount,
		nameInsertions: insertCount,
		importanceMatches: split.referential.size,
		encyclopedicMatches: split.encyclopedic.size,
		importanceSource: split.source,
		sourceDB: dbPath,
		sourceDBMD5: source.md5,
		sourceDBBytes: source.bytes,
		modelCardVersion: null,
		...(excludeSurfaces || excludeAllTokensOf
			? { exclusionPolicy: opts.exclusionPolicy ?? "unspecified", excludedInsertions: excludedCount }
			: { exclusionPolicy: null, excludedInsertions: null }),
	}

	const del1Sidecar = opts.buildDel1Sidecar
		? buildFSTDel1Sidecar(matcher, opts.buildDel1Sidecar === true ? {} : opts.buildDel1Sidecar)
		: undefined

	return {
		matcher,
		provenance,
		result: {
			stateCount: nodes.length,
			placeCount: sprRows.length,
			edgeCount,
			tokenCount: insertCount,
		},
		...(del1Sidecar ? { del1Sidecar } : {}),
	}
}
