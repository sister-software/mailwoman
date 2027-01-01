// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure classification and prominence soft-target helpers for the outcome mask generator.
 *
 * GeoNames rows are routed by both feature class (`c6`) and feature code (`c7`).
 * Natural features (`H`/`T`/`U`/`V`), transit hubs (`S` or `L` with a configured transit code,
 * including ports `L.PRT`), and parks/areas (`L`) each receive their identity top-level reading.
 * Unmapped GeoNames rows stay masked.
 *
 * Ambiguous single-span surfaces receive normalized prominence-weighted target distributions
 * deduplicated by Wikidata QID when `landmarks.db` and/or WOF `candidate.db` supply entities.
 * When a CC0 QRank table is supplied, each deduplicated QID contributes
 * `sqrt(qrank)` to its single primary reading.
 *
 * Otherwise each QID contributes `log10(sitelinks + 1)`.
 * Surfaces without complete prominence coverage stay in `shared_surfaces` for loss masking.
 */

import { OUTCOME_VOCABULARY } from "@mailwoman/gazetteer/whosonfirst/outcomes/vocabulary"
import { gunzipChunks } from "@mailwoman/platform-node/fs/compression"
import { openReadStream } from "@mailwoman/platform-node/fs/streams"
import { normalizeTokens } from "@mailwoman/resolver-wof-sqlite/fst"
import { DatabaseClient } from "@mailwoman/sqlite/client"

/**
 * Schema covering either a sealed `landmarks.db` or a standalone `sitelinks` SQLite file.
 */
interface LandmarkSitelinkDatabase {
	landmark_name: {
		name_key: string
		qid: string
		name: string
		kind: string
		sitelinks: number
	}
	outcome_default: {
		placetype: string
		outcome_id: number
	}
	record_outcome: {
		qid: string
		outcome_id: number
		contested: number
	}
	sitelinks: {
		surface: string
		qid: string
		reading: string
		sitelinks: number
	}
}

/**
 * Minimal schema read from a built WOF `candidate.db` to collect administrative entities
 * keyed by `name_key` and joined to Wikidata QIDs through `concordances`.
 */
interface CandidateWOFDatabase {
	candidate: {
		name_key: string
		placetype_id: number
		spr_id: number
		name_role: string | null
	}
	placetype_codes: {
		id: number
		placetype: string
	}
	concordances: {
		id: number
		other_source: string
		other_id: string
	}
	outcome_default: {
		placetype: string
		outcome_id: number
	}
	candidate_sitelinks: {
		spr_id: number
		sitelinks: number
	}
}

/**
 * Options for reading entities from `landmarks.db` or a standalone `sitelinks` table.
 */
export interface ReadLandmarkEntitiesOptions {
	/**
	 * Include rows whose `sitelinks` count is zero or null.
	 *
	 * Enable this when an external prominence table such as QRank supplies entity weights.
	 */
	includeZeroSitelinks?: boolean
}

/**
 * The source-to-reading table read from `packages/trainer/data/outcome_readings.json`.
 */
export interface OutcomeReadingTable {
	head_classes: readonly string[]
	family_prefixes: Record<string, string>
	geonames_natural_classes: readonly string[]
	geonames_venue_classes?: readonly string[]
	geonames_transit_codes?: readonly string[]
	sources: Record<string, string>
}

/**
 * Subset of {@linkcode OutcomeReadingTable} used to route GeoNames rows.
 */
export type GeonamesRoutingTable = Pick<
	OutcomeReadingTable,
	"geonames_natural_classes" | "geonames_venue_classes" | "geonames_transit_codes"
>

/**
 * One GeoNames feature record joined from the country dumps.
 */
export interface GeonamesFeatureRow {
	id: number
	featureClass: string | null
	featureCode: string | null
}

/**
 * Outcome routing results for `geonames-features` rows in one corpus.
 */
export interface GeonamesFeatureMasks {
	/**
	 * Sorted GeoNames numeric IDs that map to no configured outcome reading.
	 */
	unknownClassIDs: number[]
	/**
	 * Per-ID reading overrides keyed by GeoNames ID string.
	 *
	 * Includes features whose reading differs from the source default (`"natural"`), such as
	 * class `L` (`"venue"`) and transit `S` codes (`"transit"`).
	 */
	featureReadings: Record<string, string>
}

/**
 * One Wikidata-backed entity contributing sitelink prominence to a folded surface.
 */
export interface SitelinkEntity {
	surface: string
	qid: string
	reading: string
	sitelinks: number
}

/**
 * Soft-target distributions for shared single-span surfaces and the remaining surfaces
 * without sitelink prominence that fall back to hard masking.
 */
export interface SoftTargetComputation {
	softTargets: Record<string, number[]>
	remainingSharedSurfaces: string[]
}

/**
 * The surface fold shared with DuckDB (`lower(regexp_replace(trim(raw), '\s+', ' ', 'g'))`)
 * and `trainer-loop/src/outcomes.rs::fold_surface`.
 */
function foldSurface(raw: string): string {
	return raw
		.replaceAll(/^ +| +$/gu, "")
		.replaceAll(/[ \t\n\f\r]+/gu, " ")
		.toLowerCase()
}

/**
 * Maps one GeoNames feature class (`c6`) and feature code (`c7`) to its identity top-level
 * outcome reading, or `null` when the feature maps to no configured reading.
 */
function classifyGeonamesFeature(
	featureClass: string | null | undefined,
	featureCode: string | null | undefined,
	table: GeonamesRoutingTable
): string | null {
	if (!featureClass) return null

	if (table.geonames_natural_classes.includes(featureClass)) return "natural"

	// Check transit codes before class L venue routing because GeoNames classifies ports as `L.PRT`.
	if (
		(featureClass === "S" || featureClass === "L") &&
		featureCode &&
		table.geonames_transit_codes?.includes(featureCode)
	) {
		return "transit"
	}

	if (table.geonames_venue_classes?.includes(featureClass)) return "venue"

	return null
}

/**
 * Classifies all GeoNames features referenced by a corpus into `geonames_unknown_class_ids`
 * and `geonames_feature_readings` overrides.
 */
export function buildGeonamesFeatureMasks(
	rows: Iterable<GeonamesFeatureRow>,
	table: GeonamesRoutingTable,
	defaultReading = "natural"
): GeonamesFeatureMasks {
	const unknownIDs = new Set<number>()
	const overrideEntries = new Map<number, string>()

	for (const row of rows) {
		const reading = classifyGeonamesFeature(row.featureClass, row.featureCode, table)

		if (reading === null) {
			unknownIDs.add(row.id)

			continue
		}

		if (reading !== defaultReading) {
			overrideEntries.set(row.id, reading)
		}
	}

	const featureReadings: Record<string, string> = {}

	for (const [id, reading] of [...overrideEntries].toSorted(([a], [b]) => a - b)) {
		featureReadings[String(id)] = reading
	}

	return {
		unknownClassIDs: [...unknownIDs].toSorted((a, b) => a - b),
		featureReadings,
	}
}

/**
 * Single-span administrative place tags that always resolve to the `place` reading
 * rather than `address`, even when emitted by an address source such as `tiger`,
 * `fragment-assay`, `fragment-fr`, `fragment-no`, or `overture-jp` (#3543).
 *
 * Keep lockstep parity with `SINGLE_SPAN_PLACE_TAGS` in `trainer-loop/src/outcomes.rs`.
 */
export const SINGLE_SPAN_PLACE_TAGS: readonly string[] = [
	"country",
	"region",
	"subregion",
	"locality",
	"dependent_locality",
	"neighbourhood",
	"prefecture",
	"municipality",
	"district",
	"locality_unit",
]

/**
 * Deterministic priority for choosing one top-level identity reading when a single
 * Wikidata QID has multiple identity assertions (#3543).
 *
 * Specific non-place identities take precedence over generic `venue` and `place`,
 * so one QID never splits its sitelink prominence across multiple classes.
 */
const QID_READING_PRIORITY: readonly string[] = ["transit", "natural", "venue", "place", "address", "postal"]

/**
 * Picks the single primary top-level identity reading for one Wikidata QID from a set of candidate
 * readings, preferring {@linkcode QID_READING_PRIORITY} and falling back to `headClasses` order.
 */
function selectPrimaryReading(readings: ReadonlySet<string>, headClasses: readonly string[]): string | null {
	for (const candidate of QID_READING_PRIORITY) {
		if (readings.has(candidate)) return candidate
	}

	for (const candidate of headClasses) {
		if (readings.has(candidate)) return candidate
	}

	return null
}

/**
 * Builds the `outcome_id -> top-level identity reading` map from the pinned vocabulary.
 */
function identityOutcomeIDMap(headClassSet: ReadonlySet<string>): Map<number, string> {
	const outcomeIDToReading = new Map<number, string>()

	for (const member of OUTCOME_VOCABULARY) {
		if (member.facet !== "identity") continue

		const top = topLevelReading(member.name, headClassSet)

		if (top) {
			outcomeIDToReading.set(member.id, top)
		}
	}

	return outcomeIDToReading
}

/**
 * Computes normalized prominence-weighted soft-target distributions over `headClasses` for
 * ambiguous single-span surfaces, deduplicating entities per surface by Wikidata QID.
 *
 * When `qrankByQID` is supplied, every deduplicated QID uses `sqrt(qrank)` on a single
 * comparable scale across `landmarks.db` and WOF `candidate.db`.
 * QIDs absent from `qrankByQID` have unknown prominence and contribute no weight.
 *
 * When `qrankByQID` is omitted, each QID contributes `log10(sitelinks + 1)`.
 * Each QID contributes to its single primary reading rather than splitting
 * prominence across classes (#3543).
 *
 * A surface receives a soft target only when at least two distinct readings have
 * positive prominence and every known corpus reading observed on that surface
 * (when supplied via `corpusReadingsBySurface`) has positive prominence.
 * Otherwise the surface stays in `remainingSharedSurfaces` for clean loss masking.
 */
export function computeSoftTargets(
	sharedSurfaces: Iterable<string>,
	entities: Iterable<SitelinkEntity>,
	headClasses: readonly string[],
	corpusReadingsBySurface?: ReadonlyMap<string, ReadonlySet<string>>,
	qrankByQID?: ReadonlyMap<string, number>
): SoftTargetComputation {
	const sharedSet = new Set<string>()

	for (const surface of sharedSurfaces) {
		sharedSet.add(foldSurface(surface))
	}

	const foldedCorpusReadings = new Map<string, Set<string>>()

	if (corpusReadingsBySurface) {
		for (const [rawSurface, readings] of corpusReadingsBySurface) {
			const surface = foldSurface(rawSurface)
			let set = foldedCorpusReadings.get(surface)

			if (!set) {
				set = new Set()
				foldedCorpusReadings.set(surface, set)
			}

			for (const reading of readings) {
				set.add(reading)
			}
		}
	}

	const classIndex = new Map<string, number>(headClasses.map((name, index) => [name, index]))
	const bySurface = new Map<string, Map<string, { maxSitelinks: number; readings: Set<string> }>>()

	for (const entity of entities) {
		const surface = foldSurface(entity.surface)

		if (!sharedSet.has(surface)) continue

		if (!classIndex.has(entity.reading)) continue

		if (!Number.isFinite(entity.sitelinks) || entity.sitelinks < 0) continue

		const qid = entity.qid.trim()

		if (!qid) continue

		let qids = bySurface.get(surface)

		if (!qids) {
			qids = new Map()
			bySurface.set(surface, qids)
		}

		const existing = qids.get(qid)

		if (existing) {
			if (entity.sitelinks > existing.maxSitelinks) {
				existing.maxSitelinks = entity.sitelinks
			}

			existing.readings.add(entity.reading)
		} else {
			qids.set(qid, { maxSitelinks: entity.sitelinks, readings: new Set([entity.reading]) })
		}
	}

	const softTargets: Record<string, number[]> = {}
	const remainingSharedSurfaces: string[] = []

	for (const surface of [...sharedSet].toSorted()) {
		const qids = bySurface.get(surface)

		if (!qids || !qids.size) {
			remainingSharedSurfaces.push(surface)

			continue
		}

		const weights = new Array<number>(headClasses.length).fill(0)

		for (const [qid, { maxSitelinks, readings }] of qids) {
			if (!readings.size) continue

			let prominence: number

			if (qrankByQID) {
				const qrank = qrankByQID.get(qid)

				if (qrank == null || !Number.isFinite(qrank) || qrank <= 0) continue

				prominence = Math.sqrt(qrank)
			} else {
				prominence = Math.log10(maxSitelinks + 1)
			}

			if (prominence <= 0) continue

			const primary = selectPrimaryReading(readings, headClasses)

			if (!primary) continue

			const index = classIndex.get(primary)!

			weights[index] = weights[index]! + prominence
		}

		const nonZeroReadings = weights.filter((value) => value > 0).length
		const requiredReadings = foldedCorpusReadings.get(surface)
		let coversAllCorpusReadings = true

		if (requiredReadings) {
			for (const reading of requiredReadings) {
				const index = classIndex.get(reading)

				if (index != null && weights[index]! <= 0) {
					coversAllCorpusReadings = false

					break
				}
			}
		}

		const total = weights.reduce((sum, value) => sum + value, 0)

		if (total > 0 && nonZeroReadings >= 2 && coversAllCorpusReadings) {
			softTargets[surface] = weights.map((value) => value / total)
		} else {
			remainingSharedSurfaces.push(surface)
		}
	}

	return { softTargets, remainingSharedSurfaces }
}

/**
 * Top-level identity reading for an outcome vocabulary name such as `"natural.mountain"`.
 */
function topLevelReading(outcomeName: string, headClassSet: ReadonlySet<string>): string | null {
	const top = outcomeName.split(".")[0]

	return top && headClassSet.has(top) ? top : null
}

/**
 * Resolves the single primary identity reading for a `landmarks.db` QID from its
 * `record_outcome` assertions, falling back to `outcome_default` and `landmark_name.kind`.
 */
function resolveLandmarkQIDReading(
	qid: string,
	kind: string | undefined,
	assertedByQID: ReadonlyMap<string, ReadonlySet<string>>,
	defaultsByKind: ReadonlyMap<string, ReadonlySet<string>>,
	headClasses: readonly string[],
	headClassSet: ReadonlySet<string>
): string | null {
	const asserted = assertedByQID.get(qid)

	if (asserted?.size) {
		return selectPrimaryReading(asserted, headClasses)
	}

	if (kind) {
		const defaulted = defaultsByKind.get(kind)

		if (defaulted?.size) {
			return selectPrimaryReading(defaulted, headClasses)
		}

		if (kind === "settlement" && headClassSet.has("place")) return "place"

		if (kind === "venue" && headClassSet.has("venue")) return "venue"
	}

	return null
}

/**
 * Reads per-QID primary identity readings from a sealed `landmarks.db` for the
 * `wikidata-vital-places` QIDs referenced in a corpus (#3543).
 *
 * Returns a QID-sorted map of `qid -> top-level reading`, omitting QIDs with no
 * mapped identity reading so they remain masked.
 */
export function readWikidataQIDReadings(
	dbPath: string,
	targetQIDs: ReadonlySet<string>,
	headClasses: readonly string[]
): Record<string, string> {
	if (!targetQIDs.size) return {}

	const headClassSet = new Set(headClasses)

	using db = new DatabaseClient<LandmarkSitelinkDatabase>(dbPath, { readOnly: true })

	const tableRows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
	const tables = new Set(tableRows.map((row) => String(row.name)))

	if (!tables.has("landmark_name") && !tables.has("record_outcome")) return {}

	const outcomeIDToReading = identityOutcomeIDMap(headClassSet)
	const defaultsByKind = new Map<string, Set<string>>()

	if (tables.has("outcome_default")) {
		const rows = db.prepare("SELECT placetype, outcome_id FROM outcome_default").all() as Array<{
			placetype: string
			outcome_id: number
		}>

		for (const row of rows) {
			const reading = outcomeIDToReading.get(Number(row.outcome_id))

			if (!reading) continue

			let set = defaultsByKind.get(row.placetype)

			if (!set) {
				set = new Set()
				defaultsByKind.set(row.placetype, set)
			}

			set.add(reading)
		}
	}

	const assertedByQID = new Map<string, Set<string>>()

	if (tables.has("record_outcome")) {
		const rows = db.prepare("SELECT qid, outcome_id FROM record_outcome").all() as Array<{
			qid: string
			outcome_id: number
		}>

		for (const row of rows) {
			if (!targetQIDs.has(row.qid)) continue

			const reading = outcomeIDToReading.get(Number(row.outcome_id))

			if (!reading) continue

			let set = assertedByQID.get(row.qid)

			if (!set) {
				set = new Set()
				assertedByQID.set(row.qid, set)
			}

			set.add(reading)
		}
	}

	const kindByQID = new Map<string, string>()

	if (tables.has("landmark_name")) {
		const rows = db.prepare("SELECT DISTINCT qid, kind FROM landmark_name").all() as Array<{
			qid: string
			kind: string
		}>

		for (const row of rows) {
			if (!targetQIDs.has(row.qid)) continue

			if (!kindByQID.has(row.qid)) {
				kindByQID.set(row.qid, row.kind)
			}
		}
	}

	const readings: Record<string, string> = {}

	for (const qid of [...targetQIDs].toSorted()) {
		const reading = resolveLandmarkQIDReading(
			qid,
			kindByQID.get(qid),
			assertedByQID,
			defaultsByKind,
			headClasses,
			headClassSet
		)

		if (reading) {
			readings[qid] = reading
		}
	}

	return readings
}

/**
 * Groups folded `targetSurfaces` by their FST `name_key` (`normalizeTokens(surface).join(" ")`).
 */
function indexSurfacesByNameKey(targetSurfaces: ReadonlySet<string>): Map<string, string[]> {
	const byNameKey = new Map<string, string[]>()

	for (const surface of targetSurfaces) {
		const nameKey = normalizeTokens(surface).join(" ")

		if (!nameKey) continue

		let surfaces = byNameKey.get(nameKey)

		if (!surfaces) {
			surfaces = []
			byNameKey.set(nameKey, surfaces)
		}

		surfaces.push(surface)
	}

	return byNameKey
}

/**
 * Reads sitelink prominence entities matching `targetSurfaces` from a SQLite database.
 *
 * Accepts either a sealed `landmarks.db` (`landmark_name` plus optional `record_outcome`
 * and `outcome_default` tables) or a standalone `sitelinks` table.
 * Each QID emits one primary reading rather than splitting prominence across assertions.
 */
export function readLandmarkSitelinkEntities(
	dbPath: string,
	targetSurfaces: ReadonlySet<string>,
	headClasses: readonly string[],
	options: ReadLandmarkEntitiesOptions = {}
): SitelinkEntity[] {
	if (!targetSurfaces.size) return []

	const includeZeroSitelinks = options.includeZeroSitelinks ?? false
	const headClassSet = new Set(headClasses)
	const surfacesByNameKey = indexSurfacesByNameKey(targetSurfaces)

	using db = new DatabaseClient<LandmarkSitelinkDatabase>(dbPath, { readOnly: true })

	const tableRows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
	const tables = new Set(tableRows.map((row) => String(row.name)))

	if (tables.has("landmark_name")) {
		const outcomeIDToReading = identityOutcomeIDMap(headClassSet)
		const defaultsByKind = new Map<string, Set<string>>()

		if (tables.has("outcome_default")) {
			const rows = db.prepare("SELECT placetype, outcome_id FROM outcome_default").all() as Array<{
				placetype: string
				outcome_id: number
			}>

			for (const row of rows) {
				const reading = outcomeIDToReading.get(Number(row.outcome_id))

				if (!reading) continue

				let set = defaultsByKind.get(row.placetype)

				if (!set) {
					set = new Set()
					defaultsByKind.set(row.placetype, set)
				}

				set.add(reading)
			}
		}

		const assertedByQID = new Map<string, Set<string>>()

		if (tables.has("record_outcome")) {
			const rows = db.prepare("SELECT qid, outcome_id FROM record_outcome").all() as Array<{
				qid: string
				outcome_id: number
			}>

			for (const row of rows) {
				const reading = outcomeIDToReading.get(Number(row.outcome_id))

				if (!reading) continue

				let set = assertedByQID.get(row.qid)

				if (!set) {
					set = new Set()
					assertedByQID.set(row.qid, set)
				}

				set.add(reading)
			}
		}

		const query = includeZeroSitelinks
			? "SELECT name, name_key, qid, kind, coalesce(sitelinks, 0) AS sitelinks FROM landmark_name"
			: "SELECT name, name_key, qid, kind, sitelinks FROM landmark_name WHERE sitelinks > 0"

		const landmarkRows = db.prepare(query).all() as Array<{
			name: string
			name_key: string
			qid: string
			kind: string
			sitelinks: number
		}>

		const entities: SitelinkEntity[] = []

		for (const row of landmarkRows) {
			const matchedSurfaces = new Set<string>()
			const foldedName = foldSurface(row.name)
			const foldedKey = foldSurface(row.name_key)

			if (targetSurfaces.has(foldedName)) {
				matchedSurfaces.add(foldedName)
			}

			if (targetSurfaces.has(foldedKey)) {
				matchedSurfaces.add(foldedKey)
			}

			const normalizedKey = normalizeTokens(row.name_key).join(" ")
			const keyMatches = normalizedKey ? surfacesByNameKey.get(normalizedKey) : undefined

			if (keyMatches) {
				for (const surface of keyMatches) {
					matchedSurfaces.add(surface)
				}
			}

			if (!matchedSurfaces.size) continue

			const reading = resolveLandmarkQIDReading(
				row.qid,
				row.kind,
				assertedByQID,
				defaultsByKind,
				headClasses,
				headClassSet
			)

			if (!reading) continue

			const sitelinks = Math.max(0, Number(row.sitelinks ?? 0))

			for (const surface of matchedSurfaces) {
				entities.push({ surface, qid: row.qid, reading, sitelinks })
			}
		}

		return entities
	}

	if (tables.has("sitelinks")) {
		const query = includeZeroSitelinks
			? "SELECT surface, qid, reading, coalesce(sitelinks, 0) AS sitelinks FROM sitelinks"
			: "SELECT surface, qid, reading, sitelinks FROM sitelinks WHERE sitelinks > 0"

		const rows = db.prepare(query).all() as Array<{
			surface: string
			qid: string
			reading: string
			sitelinks: number
		}>

		const entities: SitelinkEntity[] = []

		for (const row of rows) {
			const surface = foldSurface(row.surface)

			if (!targetSurfaces.has(surface)) continue

			if (!headClassSet.has(row.reading)) continue

			entities.push({ surface, qid: row.qid, reading: row.reading, sitelinks: Math.max(0, Number(row.sitelinks ?? 0)) })
		}

		return entities
	}

	throw new Error(`${dbPath} holds neither a landmark_name table nor a sitelinks table`)
}

/**
 * Reads Wikidata-concorded administrative entities matching `targetSurfaces`
 * from a built WOF `candidate.db` (#3543).
 *
 * Each target surface is normalized with {@linkcode normalizeTokens} to match `candidate.name_key`.
 * Postalcode rows and foreign-language `gloss` aliases are excluded so non-postal settlements
 * and abbreviations (`abbr`) supply place readings without false matches.
 *
 * Each row resolves its reading from `outcome_default` (falling back to `"place"` for
 * administrative placetypes), and reads `candidate_sitelinks` when that table exists.
 */
export function readCandidateWOFEntities(
	dbPath: string,
	targetSurfaces: ReadonlySet<string>,
	headClasses: readonly string[]
): SitelinkEntity[] {
	if (!targetSurfaces.size) return []

	const headClassSet = new Set(headClasses)
	const surfacesByNameKey = indexSurfacesByNameKey(targetSurfaces)

	if (!surfacesByNameKey.size) return []

	using db = new DatabaseClient<CandidateWOFDatabase>(dbPath, { readOnly: true })

	const tableRows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
	const tables = new Set(tableRows.map((row) => String(row.name)))

	for (const required of ["candidate", "placetype_codes", "concordances"]) {
		if (!tables.has(required)) {
			throw new Error(`${dbPath} is missing required table ${required}`)
		}
	}

	const outcomeIDToReading = identityOutcomeIDMap(headClassSet)
	const defaultsByPlacetype = new Map<string, Set<string>>()

	if (tables.has("outcome_default")) {
		const rows = db.prepare("SELECT placetype, outcome_id FROM outcome_default").all() as Array<{
			placetype: string
			outcome_id: number
		}>

		for (const row of rows) {
			const reading = outcomeIDToReading.get(Number(row.outcome_id))

			if (!reading) continue

			let set = defaultsByPlacetype.get(row.placetype)

			if (!set) {
				set = new Set()
				defaultsByPlacetype.set(row.placetype, set)
			}

			set.add(reading)
		}
	}

	const hasSitelinksTable = tables.has("candidate_sitelinks")

	const selectQuery = hasSitelinksTable
		? `SELECT DISTINCT p.placetype, w.other_id AS qid, coalesce(s.sitelinks, 0) AS sitelinks
			FROM candidate c
			JOIN placetype_codes p ON p.id = c.placetype_id
			JOIN concordances w ON w.id = c.spr_id AND w.other_source = 'wd:id'
			LEFT JOIN candidate_sitelinks s ON s.spr_id = c.spr_id
			WHERE c.name_key = ?
				AND p.placetype <> 'postalcode'
				AND (c.name_role IS NULL OR c.name_role <> 'gloss')`
		: `SELECT DISTINCT p.placetype, w.other_id AS qid, 0 AS sitelinks
			FROM candidate c
			JOIN placetype_codes p ON p.id = c.placetype_id
			JOIN concordances w ON w.id = c.spr_id AND w.other_source = 'wd:id'
			WHERE c.name_key = ?
				AND p.placetype <> 'postalcode'
				AND (c.name_role IS NULL OR c.name_role <> 'gloss')`

	const lookup = db.prepare(selectQuery)
	const entities: SitelinkEntity[] = []

	for (const [nameKey, surfaces] of surfacesByNameKey) {
		const rows = lookup.all(nameKey) as Array<{
			placetype: string
			qid: string
			sitelinks: number
		}>

		for (const row of rows) {
			const qid = row.qid.trim()

			if (!qid) continue

			const defaulted = defaultsByPlacetype.get(row.placetype)

			const reading = defaulted?.size
				? selectPrimaryReading(defaulted, headClasses)
				: headClassSet.has("place")
					? "place"
					: null

			if (!reading) continue

			const sitelinks = Math.max(0, Number(row.sitelinks ?? 0))

			for (const surface of surfaces) {
				entities.push({ surface, qid, reading, sitelinks })
			}
		}
	}

	return entities
}

/**
 * Streams a CC0 QRank CSV file (`.csv` or `.csv.gz`) with `Entity,QRank` rows
 * and returns the positive numeric QRank for each QID present in `targetQIDs` (#3543).
 *
 * QIDs absent from the file or with non-positive values are omitted rather than
 * stored as zero so missing prominence stays unknown.
 */
export async function readQRankMap(filePath: string, targetQIDs: ReadonlySet<string>): Promise<Map<string, number>> {
	const result = new Map<string, number>()

	if (!targetQIDs.size) return result

	const rawStream = openReadStream(filePath)
	const byteStream: AsyncIterable<Uint8Array | string> = filePath.endsWith(".gz") ? gunzipChunks(rawStream) : rawStream
	const decoder = new TextDecoder("utf-8")
	let remainder = ""
	let seenHeader = false

	const processLine = (line: string): boolean => {
		if (!seenHeader) {
			if (!line) return false

			seenHeader = true

			if (line !== "Entity,QRank") {
				throw new Error(`${filePath}: expected Entity,QRank header, got ${line}`)
			}

			return false
		}

		if (!line) return false

		const comma = line.indexOf(",")

		if (comma <= 0) return false

		const qid = line.slice(0, comma)

		if (!targetQIDs.has(qid)) return false

		const value = Number(line.slice(comma + 1))

		if (Number.isFinite(value) && value > 0) {
			result.set(qid, value)

			if (result.size === targetQIDs.size) return true
		}

		return false
	}

	for await (const chunk of byteStream) {
		const text = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true })
		const combined = remainder + text
		let start = 0

		while (true) {
			const nl = combined.indexOf("\n", start)

			if (nl === -1) break

			const rawLine = combined.slice(start, nl)
			const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine

			if (processLine(line)) {
				return result
			}

			start = nl + 1
		}

		remainder = combined.slice(start)
	}

	const tail = remainder + decoder.decode()

	if (tail) {
		const cleanTail = tail.endsWith("\r") ? tail.slice(0, -1) : tail

		processLine(cleanTail)
	}

	if (!seenHeader) {
		throw new Error(`${filePath}: empty QRank file`)
	}

	return result
}
