// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Applies one ledger entry to one Who's On First record, as a pure function per op.
 *
 *   Each function returns the changed record with what it changed, or a refusal with its reason.
 *   A function refuses whenever the record doesn't hold what the entry assumes: the name to move
 *   isn't there, the value is already there, another value is in its place. It never chooses
 *   between two readings of an entry.
 *
 *   A changed record states the entry's source in `mailwoman:sources`, the property the fork's
 *   other tools write, and in the `src:` property Who's On First keeps for the changed value
 *   where it keeps one (`src:population`, `src:lbl_centroid`).
 */

import { isOverturePartID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"

import {
	CorrectionCheck,
	CorrectionOp,
	CorrectionSourceKind,
	CorrectionStatus,
	isSupportedCorrectionOp,
	parseCorrectionValue,
	type CorrectionEntry,
	type CorrectionEntryOf,
	type SupportedCorrectionEntry,
} from "#tools/pipeline/wof/corrections/ledger"
import type { WOFRecordFeature } from "#tools/pipeline/wof/record"
import { isAtLeastAsSpecific, SUB_LOCALITY_PLACETYPES } from "#whosonfirst/placetypes/specificity"

/**
 * Why an entry changed no record.
 */
export const CorrectionRefusal = {
	/**
	 * The ledger line isn't a valid entry.
	 */
	InvalidEntry: "invalid_entry",
	/**
	 * The entry's `status` isn't `ready`.
	 */
	NotReady: "not_ready",
	/**
	 * The entry's `checked` isn't `confirmed`.
	 */
	NotConfirmed: "not_confirmed",
	/**
	 * The entry's source is `needs_source`, or states no id of a row in its publication.
	 */
	NeedsSource: "needs_source",
	/**
	 * The entry cites a gazetteer row of the Overture Divisions part.
	 * A WOF record can't take that part's values.
	 */
	OvertureSource: "overture_source",
	/**
	 * The entry cites a gazetteer row and states no row id, so the row can't be told from an Overture row.
	 */
	SourceRowUnverifiable: "source_row_unverifiable",
	/**
	 * The op is one this tool doesn't apply.
	 */
	UnsupportedOp: "unsupported_op",
	/**
	 * The entry's `wof_id` is null, and its op changes a record.
	 */
	NoRecordID: "no_wof_id",
	/**
	 * The country's fork isn't cloned under the repositories root.
	 */
	RepositoryMissing: "repository_missing",
	/**
	 * The clone holds no file for the record.
	 */
	RecordMissing: "record_missing",
	/**
	 * The record's file isn't in the exporter's layout, so it can't be changed in place.
	 */
	RecordUnreadable: "record_unreadable",
	/**
	 * Another record has replaced this one.
	 */
	RecordSuperseded: "record_superseded",
	/**
	 * The entry's `record_name` isn't the record's `wof:name`.
	 */
	RecordNameMismatch: "record_name_mismatch",
	/**
	 * The record already holds the value.
	 */
	AlreadyPresent: "already_present",
	/**
	 * The record doesn't hold the name the entry moves or removes.
	 */
	NameAbsent: "name_absent",
	/**
	 * The record holds another value where the entry adds one.
	 */
	ConflictingValue: "conflicting_value",
	/**
	 * The value can't be written as a Who's On First property.
	 */
	InvalidValue: "invalid_value",
	/**
	 * The clone holds no file for the new parent.
	 */
	ParentMissing: "parent_missing",
	/**
	 * The entry's `parent_name` isn't the parent record's `wof:name`.
	 */
	ParentNameMismatch: "parent_name_mismatch",
	/**
	 * The new parent detaches a sub-locality record from its `locality`.
	 */
	ParentDropsLocality: "parent_drops_locality",
} as const

export type CorrectionRefusal = (typeof CorrectionRefusal)[keyof typeof CorrectionRefusal]

/**
 * What one entry did to one record.
 */
export type CorrectionOutcome =
	| {
			applied: true
			feature: WOFRecordFeature
			/**
			 * The change in one sentence.
			 */
			description: string
			/**
			 * What a reader of the change should know that the record doesn't state.
			 */
			notes: string[]
	  }
	| { applied: false; refusal: CorrectionRefusal; reason: string }

/**
 * An entry that changed no record, with the reason.
 */
export type CorrectionRefused = Extract<CorrectionOutcome, { applied: false }>

/**
 * The name kinds the admin ingest reads from a `name:<language>_x_<kind>` property,
 * `ADDRESS_NAME_KINDS` in `#tools/pipeline/admin/wof/feature`.
 */
export const INGESTED_NAME_KINDS: ReadonlySet<string> = new Set(["preferred", "variant", "colloquial", "unknown"])

/**
 * The name kinds a correction may write: the ingested kinds and `historical`,
 * which Who's On First keeps and the ingest leaves out.
 */
const WRITABLE_NAME_KINDS: ReadonlySet<string> = new Set([...INGESTED_NAME_KINDS, "historical"])

/**
 * A name property's language tag: an ISO 639-3 code and any subtags, as in `zho_tw`.
 */
const NAME_LANGUAGE = /^[a-z]{3}(?:_[a-z0-9]+)*$/u

/**
 * The concordance key each publication's ledger name maps to.
 */
const CONCORDANCE_KEYS: Readonly<Record<string, string>> = {
	geonames: "gn:id",
	gn: "gn:id",
	wikidata: "wd:id",
	wd: "wd:id",
}

/**
 * A concordance key as a record writes it: a publication prefix and a field, as in `gn:id`.
 */
const CONCORDANCE_KEY = /^[a-z0-9]+:[a-z0-9_]+$/u

function refuse(refusal: CorrectionRefusal, reason: string): CorrectionOutcome {
	return { applied: false, refusal, reason }
}

/**
 * The refusal of a name a property doesn't hold, naming a spelling it does hold
 * that differs only by case or accents.
 */
function refuseAbsentName(feature: WOFRecordFeature, key: string, name: string): CorrectionOutcome {
	const folded = normalizeLocalityForKey(name)
	const near = namesAt(feature, key).find((other) => normalizeLocalityForKey(other) === folded)

	return refuse(
		CorrectionRefusal.NameAbsent,
		`${key} doesn't hold "${name}"${near ? `; it holds "${near}", and the entry must spell the name as the record does` : ""}`
	)
}

/**
 * A copy of a record with some properties set and some dropped.
 */
function withProperties(
	feature: WOFRecordFeature,
	changes: Record<string, unknown>,
	removed: readonly string[] = []
): WOFRecordFeature {
	const kept = Object.entries({ ...feature.properties, ...changes }).filter(([key]) => !removed.includes(key))

	return { ...feature, properties: Object.fromEntries(kept) }
}

function namesAt(feature: WOFRecordFeature, key: string): string[] {
	const names = feature.properties[key]

	return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : []
}

/**
 * The name property a language and kind address, or the reason they address none.
 */
function nameKey(language: string, kind: string): { key: string } | { key: null; reason: string } {
	if (!NAME_LANGUAGE.test(language)) {
		return { key: null, reason: `language "${language}" isn't an ISO 639-3 tag such as eng or und` }
	}

	if (!WRITABLE_NAME_KINDS.has(kind)) {
		return { key: null, reason: `kind "${kind}" isn't one of ${[...WRITABLE_NAME_KINDS].join(", ")}` }
	}

	return { key: `name:${language}_x_${kind}` }
}

/**
 * The note a name kind takes when the admin ingest doesn't read it.
 */
function kindNotes(kind: string): string[] {
	return INGESTED_NAME_KINDS.has(kind) ? [] : [`The admin ingest doesn't read a ${kind} name.`]
}

/**
 * What a record states about the source of an entry.
 */
interface SourceStatement {
	/**
	 * The publication as a `src:` property spells it.
	 */
	tag: string
	citation: string
	url: string | null
}

/**
 * An entry's source as a record states it, or `null` when the entry states no row id.
 */
function sourceStatement(entry: CorrectionEntry): SourceStatement | null {
	const { kind, quote } = entry.source
	const id = entry.source.id == null ? "" : String(entry.source.id).trim()
	const quoted = quote?.trim() ? `: "${quote.trim()}"` : ""

	if (!id) return null

	switch (kind) {
		case CorrectionSourceKind.GeoNames:
			return { tag: "geonames", citation: `GeoNames row ${id}${quoted}`, url: `https://www.geonames.org/${id}` }
		case CorrectionSourceKind.WikidataConcordance:
			return {
				tag: "wikidata",
				citation: `Wikidata item ${id}${quoted}`,
				url: `https://www.wikidata.org/wiki/${id}`,
			}
		case CorrectionSourceKind.GazetteerRow:
			return { tag: "mailwoman", citation: `Mailwoman gazetteer row ${id}${quoted}`, url: null }
		case CorrectionSourceKind.NeedsSource:
			return null
	}
}

/**
 * A gazetteer row id a citation states: `id=101914257`, the first field of a row written as
 * `(8664347572789, wd:id, Q3114)`, or any thirteen-digit integer, the width of a synthetic id.
 *
 * A concordance written `gn:id=2193733` and the digits of a coordinate are neither.
 */
const CITED_ROW_ID = /(?<![:\w.])id\s*=\s*(\d+)|\(\s*(\d{6,})\s*,|(?<![\d.])(\d{13})(?![\d.])/gu

/**
 * A citation that states the row's `names.source` is Overture, as `source overture` or `source='overture'`.
 */
const CITED_OVERTURE_SOURCE = /\bsource\b[\s=:'"]*(?:is\s+)?['"]?overture\b/iu

/**
 * Whether the gazetteer row an entry cites is one of the Overture Divisions part.
 *
 * The citation is free text, so it is read for what it states: `overture` when it holds
 * a row id in the Overture range or states that the row's source is Overture, `other`
 * when every row id it holds is outside that range, and `unknown` when it holds no row id.
 */
function gazetteerRowOrigin(
	entry: CorrectionEntry
): { kind: "overture"; evidence: string } | { kind: "other" } | { kind: "unknown" } {
	const citation = `${entry.source.id ?? ""} ${entry.source.quote ?? ""}`
	const ids = [...citation.matchAll(CITED_ROW_ID)].map((match) => Number(match[1] ?? match[2] ?? match[3]))
	const overture = ids.find(isOverturePartID)

	if (typeof overture === "number") return { kind: "overture", evidence: `row ${overture}` }

	const stated = CITED_OVERTURE_SOURCE.exec(citation)

	if (stated) return { kind: "overture", evidence: `"${stated[0]}"` }

	return ids.length ? { kind: "other" } : { kind: "unknown" }
}

/**
 * Whether an entry adds an Overture id to `wof:concordances`, the one value a
 * WOF record may take from Overture.
 */
function writesOvertureConcordance(entry: SupportedCorrectionEntry): boolean {
	return entry.op === CorrectionOp.AddConcordance && /^(?:overture|ovtr)\b/iu.test(entry.value.other_source)
}

/**
 * A record's `mailwoman:sources` with one more entry, for the property a correction changed.
 * Every entry the record already holds is kept.
 */
function sourcesWith(feature: WOFRecordFeature, property: string, source: SourceStatement): unknown[] {
	const sources = feature.properties["mailwoman:sources"]

	return [
		...(Array.isArray(sources) ? sources : []),
		{ property, citation: source.citation, ...(source.url ? { url: source.url } : {}) },
	]
}

/**
 * The `wof:population_rank` of a population.
 *
 * The 13 lower bounds from 200 to 10,000,000 agree with the ranks 1 to 14 of the 67,100
 * records in the United States fork that state both properties, read on 2026-11-30.
 * The bounds above them are Natural Earth's `rank_max` scale.
 */
export function wofPopulationRank(population: number): number {
	const bounds = [
		1_000_000_000, 100_000_000, 50_000_000, 20_000_000, 10_000_000, 5_000_000, 1_000_000, 500_000, 200_000, 100_000,
		50_000, 20_000, 10_000, 5000, 2000, 1000, 200, 1,
	]

	const above = bounds.findIndex((bound) => population >= bound)

	return above === -1 ? 0 : bounds.length - above
}

/**
 * Adds a name under `name:<language>_x_<kind>`.
 */
function addName(
	feature: WOFRecordFeature,
	entry: CorrectionEntryOf<typeof CorrectionOp.AddName>,
	source: SourceStatement
): CorrectionOutcome {
	const { name, language, kind } = entry.value
	const target = nameKey(language, kind)

	if (target.key === null) return refuse(CorrectionRefusal.InvalidValue, target.reason)

	if (namesAt(feature, target.key).includes(name)) {
		return refuse(CorrectionRefusal.AlreadyPresent, `${target.key} already holds "${name}"`)
	}

	const prefix = `name:${language}_x_`

	const elsewhere = Object.keys(feature.properties).find(
		(key) => key.startsWith(prefix) && namesAt(feature, key).includes(name)
	)

	if (elsewhere) {
		return refuse(
			CorrectionRefusal.ConflictingValue,
			`${elsewhere} already holds "${name}"; moving it to ${target.key} is a retype_name`
		)
	}

	return {
		applied: true,
		feature: withProperties(feature, {
			[target.key]: [...namesAt(feature, target.key), name],
			"mailwoman:sources": sourcesWith(feature, target.key, source),
		}),
		description: `added "${name}" to ${target.key}`,
		notes: kindNotes(kind),
	}
}

/**
 * Moves a name from `name:<language>_x_<from_kind>` to `name:<language>_x_<to_kind>`.
 */
function retypeName(
	feature: WOFRecordFeature,
	entry: CorrectionEntryOf<typeof CorrectionOp.RetypeName>,
	source: SourceStatement
): CorrectionOutcome {
	const { name, language } = entry.value
	const from = nameKey(language, entry.value.from_kind)
	const to = nameKey(language, entry.value.to_kind)

	if (from.key === null) return refuse(CorrectionRefusal.InvalidValue, `from_kind: ${from.reason}`)

	if (to.key === null) return refuse(CorrectionRefusal.InvalidValue, `to_kind: ${to.reason}`)

	if (from.key === to.key) return refuse(CorrectionRefusal.InvalidValue, `from_kind and to_kind are both ${from.key}`)

	if (namesAt(feature, to.key).includes(name)) {
		return refuse(CorrectionRefusal.AlreadyPresent, `${to.key} already holds "${name}"`)
	}

	if (!namesAt(feature, from.key).includes(name)) {
		return refuseAbsentName(feature, from.key, name)
	}

	const remaining = namesAt(feature, from.key).filter((other) => other !== name)

	return {
		applied: true,
		feature: withProperties(
			feature,
			{
				...(remaining.length ? { [from.key]: remaining } : {}),
				[to.key]: [...namesAt(feature, to.key), name],
				"mailwoman:sources": sourcesWith(feature, to.key, source),
			},
			remaining.length ? [] : [from.key]
		),
		description: `moved "${name}" from ${from.key} to ${to.key}`,
		notes: kindNotes(entry.value.to_kind),
	}
}

/**
 * Removes a name from `name:<language>_x_<kind>`, and the property with its last name.
 */
function removeName(
	feature: WOFRecordFeature,
	entry: CorrectionEntryOf<typeof CorrectionOp.RemoveName>,
	source: SourceStatement
): CorrectionOutcome {
	const { name, language, kind } = entry.value
	const target = nameKey(language, kind)

	if (target.key === null) return refuse(CorrectionRefusal.InvalidValue, target.reason)

	if (!namesAt(feature, target.key).includes(name)) {
		return refuseAbsentName(feature, target.key, name)
	}

	const remaining = namesAt(feature, target.key).filter((other) => other !== name)
	const isRecordName = feature.properties["wof:name"] === name

	return {
		applied: true,
		feature: withProperties(
			feature,
			{
				...(remaining.length ? { [target.key]: remaining } : {}),
				"mailwoman:sources": sourcesWith(feature, target.key, source),
			},
			remaining.length ? [] : [target.key]
		),
		description: `removed "${name}" from ${target.key}`,
		notes: isRecordName ? [`"${name}" is still the record's wof:name, which the admin ingest reads as a name.`] : [],
	}
}

/**
 * Sets `wof:population`, its rank and its source.
 *
 * A GeoNames figure is written to `gn:population` too, and a Wikidata figure to `wd:population`.
 * `src:population_date` is dropped, because it dated the figure this one replaces.
 */
function setPopulation(
	feature: WOFRecordFeature,
	entry: CorrectionEntryOf<typeof CorrectionOp.SetPopulation>,
	source: SourceStatement
): CorrectionOutcome {
	const { population } = entry.value
	const before = feature.properties["wof:population"]

	if (before === population) {
		return refuse(CorrectionRefusal.AlreadyPresent, `wof:population is already ${population}`)
	}

	const ownKey = { geonames: "gn:population", wikidata: "wd:population" }[source.tag]

	return {
		applied: true,
		feature: withProperties(
			feature,
			{
				"wof:population": population,
				"wof:population_rank": wofPopulationRank(population),
				"src:population": source.tag,
				...(ownKey ? { [ownKey]: population } : {}),
				"mailwoman:sources": sourcesWith(feature, "wof:population", source),
			},
			["src:population_date"]
		),
		description: `set wof:population to ${population}${typeof before === "number" ? `, from ${before}` : ""}`,
		notes: [],
	}
}

/**
 * A coordinate at the six decimal places a record prints.
 */
function sixPlaces(value: number): number {
	return Number(value.toFixed(6))
}

/**
 * Sets the record's label point, `lbl:latitude` and `lbl:longitude`, and its source.
 *
 * The admin ingest stores the label point when a record has one and the geometry point
 * otherwise, so the label point moves the stored point without touching the geometry.
 */
function setPoint(
	feature: WOFRecordFeature,
	entry: CorrectionEntryOf<typeof CorrectionOp.SetPoint>,
	source: SourceStatement
): CorrectionOutcome {
	const latitude = sixPlaces(entry.value.latitude)
	const longitude = sixPlaces(entry.value.longitude)
	const { properties } = feature
	const hasLabel = typeof properties["lbl:latitude"] === "number" && typeof properties["lbl:longitude"] === "number"
	const held = hasLabel ? "lbl" : "geom"

	if (properties[`${held}:latitude`] === latitude && properties[`${held}:longitude`] === longitude) {
		return refuse(CorrectionRefusal.AlreadyPresent, `the ${held} point is already ${latitude}, ${longitude}`)
	}

	const isAdjudicated =
		properties["wof:placetype"] === "locality" &&
		typeof properties["geom:latitude"] === "number" &&
		typeof properties["geom:longitude"] === "number"

	return {
		applied: true,
		feature: withProperties(feature, {
			"lbl:latitude": latitude,
			"lbl:longitude": longitude,
			"src:lbl_centroid": source.tag,
			"mailwoman:sources": sourcesWith(feature, "lbl:latitude", source),
		}),
		description: hasLabel
			? `moved the label point to ${latitude}, ${longitude}, from ${String(properties["lbl:latitude"])}, ${String(properties["lbl:longitude"])}`
			: `set the label point to ${latitude}, ${longitude}`,
		notes: isAdjudicated
			? [
					"The admin ingest adjudicates a locality's label point against its geometry point by the record's GeoNames anchor, and may store the geometry point.",
				]
			: [],
	}
}

/**
 * Resolves a concordance key and validates the target id it writes.
 */
function parseConcordanceTarget(
	otherSource: string,
	otherID: string | number
): { key: string; stated: string; id: string | number } | { key: null; reason: string } {
	const named = otherSource.toLowerCase()
	const key = CONCORDANCE_KEYS[named] ?? (CONCORDANCE_KEY.test(named) ? named : null)

	if (!key) {
		return {
			key: null,
			reason: `other_source "${otherSource}" isn't geonames, wikidata or a concordance key such as gn:id`,
		}
	}

	const stated = String(otherID).trim()
	let id: string | number = stated

	if (key === "gn:id") {
		if (!/^[1-9]\d*$/u.test(stated)) {
			return { key: null, reason: `other_id "${stated}" isn't a GeoNames id` }
		}

		id = Number(stated)
	}

	if (key === "wd:id" && !/^Q[1-9]\d*$/u.test(stated)) {
		return { key: null, reason: `other_id "${stated}" isn't a Wikidata item id` }
	}

	return { key, stated, id }
}

/**
 * Adds one key to `wof:concordances`.
 */
function addConcordance(
	feature: WOFRecordFeature,
	entry: CorrectionEntryOf<typeof CorrectionOp.AddConcordance>,
	source: SourceStatement
): CorrectionOutcome {
	const target = parseConcordanceTarget(entry.value.other_source, entry.value.other_id)

	if (target.key === null) return refuse(CorrectionRefusal.InvalidValue, target.reason)

	const { key, stated, id } = target
	const held = feature.properties["wof:concordances"]
	const concordances = held && typeof held === "object" ? (held as Record<string, unknown>) : {}
	const before = concordances[key]

	if (before != null && String(before) === String(id)) {
		return refuse(CorrectionRefusal.AlreadyPresent, `wof:concordances already holds ${key} ${stated}`)
	}

	if (before != null) {
		return refuse(
			CorrectionRefusal.ConflictingValue,
			`wof:concordances holds ${key} ${String(before)}, and the entry adds ${stated}`
		)
	}

	return {
		applied: true,
		feature: withProperties(feature, {
			"wof:concordances": { ...concordances, [key]: id },
			"mailwoman:sources": sourcesWith(feature, "wof:concordances", source),
		}),
		description: `added ${key} ${stated} to wof:concordances`,
		notes: [],
	}
}

/**
 * Replaces one existing key in `wof:concordances` when the record holds `expected_other_id`.
 */
function replaceConcordance(
	feature: WOFRecordFeature,
	entry: CorrectionEntryOf<typeof CorrectionOp.ReplaceConcordance>,
	source: SourceStatement
): CorrectionOutcome {
	const target = parseConcordanceTarget(entry.value.other_source, entry.value.other_id)

	if (target.key === null) return refuse(CorrectionRefusal.InvalidValue, target.reason)

	const { key, stated, id } = target
	const held = feature.properties["wof:concordances"]
	const concordances = held && typeof held === "object" ? (held as Record<string, unknown>) : {}
	const before = concordances[key]

	if (before != null && String(before) === String(id)) {
		return refuse(CorrectionRefusal.AlreadyPresent, `wof:concordances already holds ${key} ${stated}`)
	}

	if (before == null) {
		return refuse(
			CorrectionRefusal.ConflictingValue,
			`wof:concordances holds no ${key}; adding one is an add_concordance`
		)
	}

	const expected = String(entry.value.expected_other_id).trim()

	if (String(before) !== expected) {
		return refuse(
			CorrectionRefusal.ConflictingValue,
			`wof:concordances holds ${key} ${String(before)}, and the entry expects ${expected}`
		)
	}

	return {
		applied: true,
		feature: withProperties(feature, {
			"wof:concordances": { ...concordances, [key]: id },
			"mailwoman:sources": sourcesWith(feature, "wof:concordances", source),
		}),
		description: `replaced ${key} ${String(before)} with ${stated} in wof:concordances`,
		notes: [],
	}
}

function hierarchyBranches(feature: WOFRecordFeature): Array<Record<string, unknown>> {
	const held = feature.properties["wof:hierarchy"]

	return (Array.isArray(held) ? held : []).filter(
		(branch): branch is Record<string, unknown> => !!branch && typeof branch === "object" && !Array.isArray(branch)
	)
}

function localityIDsInBranches(branches: readonly Record<string, unknown>[]): number[] {
	const ids = new Set<number>()

	for (const branch of branches) {
		const localityID = branch["locality_id"]

		if (typeof localityID === "number" && localityID > 0) {
			ids.add(localityID)
		}
	}

	return [...ids].toSorted((a, b) => a - b)
}

function currentLocalityIDsOf(feature: WOFRecordFeature, currentParent: WOFRecordFeature | null): number[] {
	const ids = new Set<number>(localityIDsInBranches(hierarchyBranches(feature)))
	const currentParentID = feature.properties["wof:parent_id"]

	if (
		currentParent &&
		typeof currentParentID === "number" &&
		currentParentID > 0 &&
		currentParent.id === currentParentID
	) {
		if (currentParent.properties["wof:placetype"] === "locality") {
			ids.add(currentParent.id)
		}

		for (const localityID of localityIDsInBranches(hierarchyBranches(currentParent))) {
			ids.add(localityID)
		}
	}

	return [...ids].toSorted((a, b) => a - b)
}

/**
 * Reports whether reparenting a sub-locality record would detach it from its
 * `locality`, or returns `null` when the change keeps a `locality` ancestor
 * (or the record isn't a sub-locality belonging to a `locality`).
 *
 * Sub-locality records (`borough`, `macrohood`, `neighbourhood`, `microhood`) that belong to a
 * `locality` lose their `locality_id` in `wof:hierarchy` and `ancestors` if reparented to a `county`
 * or coarser record, or to any parent whose resulting hierarchy holds no `locality_id`.
 */
export function checkSetParentLocalityPreservation(params: {
	placetype: string | null | undefined
	parentPlacetype: string | null | undefined
	currentLocalityIDs: readonly number[]
	resultingLocalityIDs: readonly number[]
}): { droppedLocalityIDs: number[]; cause: "county_or_coarser" | "no_resulting_locality" } | null {
	if (!params.placetype || !SUB_LOCALITY_PLACETYPES.has(params.placetype)) return null

	if (!params.currentLocalityIDs.length) return null

	if (isAtLeastAsSpecific("county", params.parentPlacetype) === true) {
		return { droppedLocalityIDs: [...params.currentLocalityIDs], cause: "county_or_coarser" }
	}

	if (!params.resultingLocalityIDs.length) {
		return { droppedLocalityIDs: [...params.currentLocalityIDs], cause: "no_resulting_locality" }
	}

	return null
}

/**
 * Sets `wof:parent_id`, and rebuilds `wof:hierarchy` and `wof:belongsto` from the parent's own hierarchy.
 *
 * Each branch of the parent's hierarchy becomes a branch of the record's,
 * with the parent and the record added under their placetypes.
 * `parent` is the new parent's record, or `null` when the clone holds none.
 *
 * `currentParent` is the record's existing parent when available, used to detect locality
 * membership via `wof:parent_id` even if `wof:hierarchy` omits `locality_id`.
 */
function setParent(
	feature: WOFRecordFeature,
	entry: CorrectionEntryOf<typeof CorrectionOp.SetParent>,
	source: SourceStatement,
	parent: WOFRecordFeature | null,
	currentParent: WOFRecordFeature | null
): CorrectionOutcome {
	const parentID = entry.value.parent_wof_id

	if (parentID === feature.id) return refuse(CorrectionRefusal.InvalidValue, "the record can't be its own parent")

	if (feature.properties["wof:parent_id"] === parentID) {
		return refuse(CorrectionRefusal.AlreadyPresent, `wof:parent_id is already ${parentID}`)
	}

	if (!parent) return refuse(CorrectionRefusal.ParentMissing, `the clone holds no record ${parentID}`)

	const parentName = String(parent.properties["wof:name"] ?? "")
	const statedName = entry.value.parent_name?.trim()

	if (statedName && normalizeLocalityForKey(statedName) !== normalizeLocalityForKey(parentName)) {
		return refuse(
			CorrectionRefusal.ParentNameMismatch,
			`parent_name "${statedName}" isn't record ${parentID}'s wof:name "${parentName}"`
		)
	}

	const placetype = feature.properties["wof:placetype"]
	const parentPlacetype = parent.properties["wof:placetype"]

	if (typeof placetype !== "string" || typeof parentPlacetype !== "string") {
		return refuse(CorrectionRefusal.InvalidValue, "the record or its new parent states no wof:placetype")
	}

	const held = parent.properties["wof:hierarchy"]

	const branches = (Array.isArray(held) ? held : []).filter(
		(branch): branch is Record<string, number> => !!branch && typeof branch === "object" && !Array.isArray(branch)
	)

	if (branches.some((branch) => Object.values(branch).includes(feature.id))) {
		return refuse(CorrectionRefusal.InvalidValue, `record ${parentID}'s hierarchy lists this record as an ancestor`)
	}

	// The parent's own id is set too, because a parent's hierarchy can omit it.
	const hierarchy = (branches.length ? branches : [{}]).map((branch) => ({
		...branch,
		[`${parentPlacetype}_id`]: parentID,
		[`${placetype}_id`]: feature.id,
	}))

	const localityViolation = checkSetParentLocalityPreservation({
		placetype,
		parentPlacetype,
		currentLocalityIDs: currentLocalityIDsOf(feature, currentParent),
		resultingLocalityIDs: localityIDsInBranches(hierarchy),
	})

	const notes = ["Records below this one keep the hierarchy they state, and aren't rewritten."]

	if (localityViolation) {
		const dropped = localityViolation.droppedLocalityIDs.join(", ")

		const localityLabel =
			localityViolation.droppedLocalityIDs.length === 1 ? `locality_id ${dropped}` : `locality_id values ${dropped}`

		if (entry.value.allow_drop_locality !== true) {
			const cause =
				localityViolation.cause === "county_or_coarser"
					? `new parent ${parentID} (${parentPlacetype} ${parentName}) is ${parentPlacetype}, which is county or coarser`
					: `new parent ${parentID} (${parentPlacetype} ${parentName}) produces a hierarchy with no locality_id`

			return refuse(
				CorrectionRefusal.ParentDropsLocality,
				`reparenting ${placetype} ${feature.id} to ${parentID} would drop ${localityLabel} (${cause}); set value.allow_drop_locality to true only when detaching from the locality is intentional`
			)
		}

		notes.push(`Dropped ${localityLabel} because allow_drop_locality is true.`)
	}

	const belongsTo = [...new Set(hierarchy.flatMap((branch) => Object.values(branch)))]
		.filter((other) => other !== feature.id && other > 0)
		.toSorted((a, b) => a - b)

	return {
		applied: true,
		feature: withProperties(feature, {
			"wof:parent_id": parentID,
			"wof:hierarchy": hierarchy,
			"wof:belongsto": belongsTo,
			"mailwoman:sources": sourcesWith(feature, "wof:parent_id", source),
		}),
		description: `set wof:parent_id to ${parentID} (${parentPlacetype} ${parentName}), from ${String(feature.properties["wof:parent_id"])}`,
		notes,
	}
}

/**
 * Admits an entry or refuses it for what the entry itself states, before any record is read:
 * its status, its check, its source, its op and the value the op requires.
 *
 * The status and the check are read first, so an entry its author never marked ready
 * is refused for that and never for the value it left out.
 */
export function admitCorrectionEntry(
	entry: CorrectionEntry
): { admitted: SupportedCorrectionEntry; refused: null } | { admitted: null; refused: CorrectionRefused } {
	const refused = (refusal: CorrectionRefusal, reason: string) => ({
		admitted: null,
		refused: { applied: false as const, refusal, reason },
	})

	if (entry.status !== CorrectionStatus.Ready) {
		return refused(CorrectionRefusal.NotReady, `status is ${entry.status}`)
	}

	if (entry.checked !== CorrectionCheck.Confirmed) {
		return refused(CorrectionRefusal.NotConfirmed, `checked is ${entry.checked ?? "absent"}`)
	}

	if (entry.source.kind === CorrectionSourceKind.NeedsSource) {
		return refused(CorrectionRefusal.NeedsSource, "the source kind is needs_source")
	}

	const { op } = entry

	if (!op) return refused(CorrectionRefusal.InvalidEntry, "op: the entry is ready and states no op")

	if (!isSupportedCorrectionOp(op)) {
		return refused(CorrectionRefusal.UnsupportedOp, `${op} isn't applied by this tool`)
	}

	const parsed = parseCorrectionValue({ ...entry, op })

	if (!parsed.entry) return refused(CorrectionRefusal.InvalidEntry, parsed.reason)

	if (entry.source.kind === CorrectionSourceKind.GazetteerRow && !writesOvertureConcordance(parsed.entry)) {
		const origin = gazetteerRowOrigin(entry)

		if (origin.kind === "overture") {
			return refused(
				CorrectionRefusal.OvertureSource,
				`the cited row is Overture's (${origin.evidence}), and a WOF record takes no name, point, population or parent from Overture Divisions, which is ODbL`
			)
		}

		if (origin.kind === "unknown") {
			return refused(
				CorrectionRefusal.SourceRowUnverifiable,
				"the citation names no gazetteer row id, so the row can't be told from an Overture row"
			)
		}
	}

	if (!sourceStatement(entry)) {
		return refused(CorrectionRefusal.NeedsSource, `the ${entry.source.kind} source states no id`)
	}

	if (typeof entry.wof_id !== "number") {
		return refused(CorrectionRefusal.NoRecordID, `${op} changes a record, and wof_id is null`)
	}

	return { admitted: parsed.entry, refused: null }
}

/**
 * What {@link applyCorrection} reads beside the record and the entry.
 */
export interface CorrectionContext {
	/**
	 * The `wof:lastmodified` a changed record takes, in Unix seconds.
	 */
	lastModified: number
	/**
	 * The record a `set_parent` entry names as the new parent, or `null` when the clone holds none.
	 */
	parent?: WOFRecordFeature | null
	/**
	 * The record's current parent from `wof:parent_id`, when loaded from the clone.
	 */
	currentParent?: WOFRecordFeature | null
}

/**
 * Applies one ledger entry to its record.
 *
 * The entry is refused when {@link admitCorrectionEntry} refuses it, when another
 * record has replaced this one, when its `record_name` isn't the record's `wof:name`
 * under the name key, or when its op's function refuses it.
 * A changed record takes `context.lastModified`.
 */
export function applyCorrection(
	feature: WOFRecordFeature,
	given: CorrectionEntry,
	context: CorrectionContext
): CorrectionOutcome {
	const { admitted, refused } = admitCorrectionEntry(given)

	if (!admitted) return refused

	const entry: SupportedCorrectionEntry = admitted
	const source = sourceStatement(entry)!
	const successors = feature.properties["wof:superseded_by"]

	if (Array.isArray(successors) && successors.length) {
		return refuse(CorrectionRefusal.RecordSuperseded, `the record is superseded by ${successors.join(", ")}`)
	}

	const recordName = String(feature.properties["wof:name"] ?? "")

	if (
		typeof entry.record_name !== "string" ||
		normalizeLocalityForKey(entry.record_name) !== normalizeLocalityForKey(recordName)
	) {
		return refuse(
			CorrectionRefusal.RecordNameMismatch,
			`record_name ${typeof entry.record_name === "string" ? `"${entry.record_name}"` : "null"} isn't the record's wof:name "${recordName}"`
		)
	}

	let outcome: CorrectionOutcome

	switch (entry.op) {
		case CorrectionOp.AddName:
			outcome = addName(feature, entry, source)
			break
		case CorrectionOp.RetypeName:
			outcome = retypeName(feature, entry, source)
			break
		case CorrectionOp.RemoveName:
			outcome = removeName(feature, entry, source)
			break
		case CorrectionOp.SetPopulation:
			outcome = setPopulation(feature, entry, source)
			break
		case CorrectionOp.SetPoint:
			outcome = setPoint(feature, entry, source)
			break
		case CorrectionOp.AddConcordance:
			outcome = addConcordance(feature, entry, source)
			break
		case CorrectionOp.ReplaceConcordance:
			outcome = replaceConcordance(feature, entry, source)
			break
		case CorrectionOp.SetParent:
			outcome = setParent(feature, entry, source, context.parent ?? null, context.currentParent ?? null)
			break
	}

	if (!outcome.applied) return outcome

	return {
		...outcome,
		feature: withProperties(outcome.feature, { "wof:lastmodified": context.lastModified }),
	}
}
