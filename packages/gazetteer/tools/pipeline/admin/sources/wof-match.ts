// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Matches a place another source adds to the admin gazetteer against the WOF records already ingested.
 *
 *   WOF is the gazetteer's record of every place it holds.
 *   What a match does depends on the source's terms:
 *
 *   - A GeoNames place that matches a WOF record adds its names to that record and no row of its own.
 *     GeoNames is CC BY 4.0.
 *     It asks for attribution and sets no condition on the database it joins.
 *   - An Overture division that matches a WOF record keeps its own row,
 *     and the match is recorded in `overture_wof_match`.
 *     Overture Divisions are ODbL, and a WOF record that took their names or Wikidata
 *     ids would make the WOF rows a Derivative Database under ODbL 4.4.
 *     Kept apart, the Overture rows are one independent part of a Collective Database.
 *
 *   A place that matches no WOF record is written as its own row and listed as a gap.
 *   A gap's source decides whether it may enter the `mailwoman` WOF forks:
 *   a GeoNames place may, under CC BY with its `gn:id`, and an Overture division may not,
 *   because its data is ODbL and WOF takes OpenStreetMap data as concordance only.
 */

import { OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import type { DatabaseClient, StatementSync } from "@mailwoman/sqlite/client"

/**
 * The placetype groups a match may cross, each with the farthest a matching WOF record may sit.
 *
 * Each radius is the 90th percentile of the distance between a WOF record
 * and the Overture division that shares its Wikidata id, measured over every WOF
 * repository on 2026-11-09: 4.48 km for 65,853 localities, 2.82 km for 8,498 localadmins,
 * 18.97 km for 12,176 counties and 64.42 km for 1,506 regions.
 * A country matches the WOF country record with the same country code, whatever its name or point.
 *
 * The two sources place a country's point by different rules, and only 29 of the
 * 87 Wikidata-paired countries share a primary name.
 */
export const MATCH_TIERS = {
	country: { placetypes: ["country"], radiusKm: Infinity },
	region: { placetypes: ["region", "macroregion"], radiusKm: 65 },
	county: { placetypes: ["county", "macrocounty"], radiusKm: 20 },
	settlement: { placetypes: ["locality", "localadmin", "borough"], radiusKm: 5 },
} as const

/**
 * The name of a {@link MATCH_TIERS} group.
 */
export type MatchTier = keyof typeof MATCH_TIERS

const TIER_OF_PLACETYPE = new Map<string, MatchTier>(
	Object.entries(MATCH_TIERS).flatMap(([tier, { placetypes }]) =>
		placetypes.map((placetype) => [placetype, tier as MatchTier] as const)
	)
)

/**
 * The tier a placetype matches within, or null for a placetype no source step writes.
 */
export function matchTier(placetype: string): MatchTier | null {
	return TIER_OF_PLACETYPE.get(placetype) ?? null
}

/**
 * The WOF placetypes below the settlement tier that a settlement may match by a shared source id.
 *
 * WOF files a village inside a larger municipality as a `neighbourhood`,
 * and the record holds the GeoNames id of the populated place: 12,697 GeoNames places
 * in the 2026-11-25 admin build, 7,280 of them in Switzerland.
 * The shared id is the evidence, so a name without the id never matches across this boundary.
 *
 * A `county` that holds a populated place's GeoNames id stays a separate place.
 * The 12 such records in that build each hold the id of the county's seat town.
 */
export const SUBSETTLEMENT_PLACETYPES: readonly string[] = ["neighbourhood", "macrohood", "microhood"]

/**
 * A place another source is about to add.
 */
export interface IncomingPlace {
	name: string
	placetype: string
	country: string
	latitude: number
	longitude: number
	wikidata?: string | null
	geonamesID?: number | null
	/**
	 * The Overture GERS id of an Overture division, matched against WOF `ovtr:id` concordances.
	 */
	overtureID?: string | null
	/**
	 * The place's other names in its source, such as the values of an Overture division's `names.common`.
	 *
	 * The matcher reads them only after the primary name matched no record.
	 * A source writes the primary name in one language and script, and the WOF record may hold the place
	 * under another: Overture's `قريطيسه` has the common name `Qaraytaysah`, the WOF record's own name.
	 */
	alternateNames?: readonly string[]
}

/**
 * The WOF record an added place matched, and the evidence that matched it.
 */
export interface WOFMatch {
	id: number
	placetype: string
	by: "country" | "overture" | "wikidata" | "geonames" | "name" | "alternate_name"
}

/**
 * An added place that matched no WOF record, and so was written as its own row.
 */
export interface UnmatchedPlace extends IncomingPlace {
	/**
	 * The source the place came from.
	 */
	source: "overture" | "geonames"
	/**
	 * The SPDX identifier of the license the source publishes its data under.
	 */
	license: string
	/**
	 * Whether the place may be added to the `mailwoman` WOF forks from this source's data.
	 */
	upstreamEligible: boolean
	/**
	 * The place's id in its source: an Overture GERS id or a GeoNames id.
	 */
	sourceID: string
	/**
	 * The id the source step gave the place's own row.
	 */
	id: number
}

/**
 * Each gap source's license, and whether its data may enter the WOF forks.
 *
 * Overture's Divisions theme is ODbL and derived largely from OpenStreetMap.
 * WOF lists OpenStreetMap as a concordance-only source.
 *
 * An Overture gap therefore shows a place WOF lacks, and its data stays out of the forks.
 */
export const GAP_SOURCE_TERMS = {
	overture: { license: "ODbL-1.0", upstreamEligible: false },
	geonames: { license: "CC-BY-4.0", upstreamEligible: true },
} as const satisfies Record<UnmatchedPlace["source"], { license: string; upstreamEligible: boolean }>

/**
 * The name-key table the matcher reads, built in the staging database
 * and dropped by {@link WOFPlaceIndex.dispose}.
 */
const NAME_KEY_TABLE = "source_match_wof_name_key"

/**
 * WOF records ingested so far, indexed for matching the places other sources add.
 */
export interface WOFPlaceIndex {
	/**
	 * The WOF record a candidate is, or null when no current WOF record matches it.
	 *
	 * A match is a record of the candidate's tier, or for a settlement a record of
	 * {@link SUBSETTLEMENT_PLACETYPES} that holds the candidate's GeoNames id.
	 */
	match(candidate: IncomingPlace): WOFMatch | null
	/**
	 * Records an added place's name on a matched WOF record, and answers whether the record lacked it.
	 *
	 * A name the record already has under the same key answers false, so the caller writes each new name once.
	 */
	claimName(match: Pick<WOFMatch, "id" | "placetype">, country: string, name: string): boolean
	/**
	 * Drops the name-key table from the staging database.
	 */
	dispose(): void
}

/**
 * Indexes the current WOF records in an open staging database.
 *
 * It reads every row below {@link OVERTURE_ID_BASE}, so it runs after the WOF ingest
 * and before any other source writes.
 * Names are keyed with {@link normalizeLocalityForKey}, the key the candidate table uses,
 * so a name the matcher treats as the same is one retrieval also treats as the same.
 */
export function buildWOFPlaceIndex(db: DatabaseClient<WOFDatabase>): WOFPlaceIndex {
	const placetypes = [...TIER_OF_PLACETYPE.keys(), ...SUBSETTLEMENT_PLACETYPES]
		.map((placetype) => `'${placetype}'`)
		.join(",")

	// 22,980 Wikidata ids and 9,923 GeoNames ids each sit on more than one current WOF record
	// (2026-11-14 admin build), so an id maps to every record holding it, in id order.
	// The match takes the first in the candidate's tier, and no insertion order can change that choice.
	const concordance = (source: string) => {
		const index = new Map<string, Array<{ id: number; placetype: string }>>()

		for (const row of db
			.prepare(
				`SELECT c.other_id AS other_id, s.id AS id, s.placetype AS placetype FROM concordances c
				 JOIN spr s ON s.id = c.id
				 WHERE c.other_source = ? AND s.is_current = 1 AND s.id < ${OVERTURE_ID_BASE} AND s.placetype IN (${placetypes})
				 ORDER BY c.other_id, s.id`
			)
			.iterate(source) as Iterable<{ other_id: string; id: number; placetype: string }>) {
			const key = String(row.other_id)
			const records = index.get(key)

			if (records) {
				if (records.at(-1)!.id !== row.id) {
					records.push({ id: row.id, placetype: row.placetype })
				}
			} else {
				index.set(key, [{ id: row.id, placetype: row.placetype }])
			}
		}

		return index
	}

	const byOverture = concordance("ovtr:id")
	const byWikidata = concordance("wd:id")
	const byGeonames = concordance("gn:id")

	const countryRecords = new Map(
		(
			db
				.prepare(
					`SELECT country, min(id) AS id FROM spr
					 WHERE placetype = 'country' AND is_current = 1 AND id < ${OVERTURE_ID_BASE} GROUP BY country`
				)
				.all() as Array<{ country: string; id: number }>
		).map((row) => [row.country.toUpperCase(), row.id])
	)

	db.exec(`DROP TABLE IF EXISTS ${NAME_KEY_TABLE}`)

	db.exec(
		`CREATE TABLE ${NAME_KEY_TABLE} (country TEXT NOT NULL, name_key TEXT NOT NULL, id INTEGER NOT NULL, placetype TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, PRIMARY KEY (country, name_key, id)) WITHOUT ROWID`
	)

	// A place's name and its variants can fold to one key, and the key is stored once per place.
	const insert = db.prepare(`INSERT OR IGNORE INTO ${NAME_KEY_TABLE} VALUES (?, ?, ?, ?, ?, ?)`)

	const names = db
		.prepare(
			`SELECT s.id AS id, s.placetype AS placetype, s.country AS country, s.latitude AS latitude, s.longitude AS longitude, n.name AS name
			 FROM spr s JOIN names n ON n.id = s.id
			 WHERE s.is_current = 1 AND s.id < ${OVERTURE_ID_BASE} AND s.placetype IN (${placetypes})
			 UNION ALL
			 SELECT id, placetype, country, latitude, longitude, name FROM spr
			 WHERE is_current = 1 AND id < ${OVERTURE_ID_BASE} AND placetype IN (${placetypes})`
		)
		.iterate() as Iterable<{
		id: number
		placetype: string
		country: string
		latitude: number
		longitude: number
		name: string | null
	}>

	db.exec("BEGIN")

	for (const row of names) {
		const key = row.name ? normalizeLocalityForKey(row.name) : null

		if (key) {
			insert.run(row.country.toUpperCase(), key, row.id, row.placetype, row.latitude, row.longitude)
		}
	}

	db.exec("COMMIT")

	const byName: StatementSync = db.prepare(
		`SELECT id, placetype, latitude, longitude FROM ${NAME_KEY_TABLE} WHERE country = ? AND name_key = ?`
	)

	const hasName: StatementSync = db.prepare(
		`SELECT 1 FROM ${NAME_KEY_TABLE} WHERE country = ? AND name_key = ? AND id = ?`
	)

	/**
	 * The `<id>\0<key>` pairs claimed so far, so a name two sources share is written once.
	 */
	const claimed = new Set<string>()

	const sameTier = (placetype: string, tier: MatchTier) => matchTier(placetype) === tier

	/**
	 * Whether a record that shares a source id with a candidate of `tier` is the same place:
	 * a record of the tier, or a record below the settlement tier for a settlement.
	 */
	const sameTierByID = (placetype: string, tier: MatchTier) =>
		sameTier(placetype, tier) || (tier === "settlement" && SUBSETTLEMENT_PLACETYPES.includes(placetype))

	return {
		match(candidate) {
			const tier = matchTier(candidate.placetype)

			if (!tier) return null

			if (tier === "country") {
				const id = countryRecords.get(candidate.country.toUpperCase())

				return id != null ? { id, placetype: "country", by: "country" } : null
			}

			const overtureRecords = candidate.overtureID ? byOverture.get(candidate.overtureID) : undefined

			const overture =
				overtureRecords?.find((record) => sameTier(record.placetype, tier)) ??
				overtureRecords?.find((record) => sameTierByID(record.placetype, tier))

			if (overture) return { ...overture, by: "overture" }

			const wikidata = candidate.wikidata
				? byWikidata.get(candidate.wikidata)?.find((record) => sameTier(record.placetype, tier))
				: undefined

			if (wikidata) return { ...wikidata, by: "wikidata" }

			// A record of the candidate's own tier is preferred over one below it.
			const geonamesRecords = candidate.geonamesID != null ? byGeonames.get(String(candidate.geonamesID)) : undefined

			const geonames =
				geonamesRecords?.find((record) => sameTier(record.placetype, tier)) ??
				geonamesRecords?.find((record) => sameTierByID(record.placetype, tier))

			if (geonames) return { ...geonames, by: "geonames" }

			const country = candidate.country.toUpperCase()

			/**
			 * The nearest record of `within` that holds one of `keys`, inside the tier's radius.
			 */
			const nearest = (keys: readonly string[], within: MatchTier) => {
				const { radiusKm } = MATCH_TIERS[within]
				let best: { id: number; placetype: string; km: number } | null = null

				for (const key of keys) {
					const rows = byName.all(country, key) as Array<{
						id: number
						placetype: string
						latitude: number
						longitude: number
					}>

					for (const row of rows) {
						if (!sameTier(row.placetype, within)) continue

						const km = haversine(candidate.latitude, candidate.longitude, row.latitude, row.longitude)

						if (km <= radiusKm && (!best || km < best.km)) {
							best = { id: row.id, placetype: row.placetype, km }
						}
					}
				}

				return best
			}

			// Some sources give a localadmin a county's extent: Overture's Belgian localadmins
			// are arrondissements, and WOF files an arrondissement as a county.
			// A localadmin with no settlement match therefore tries the county group
			// before it is written as a place of its own.
			const nearestInTiers = (keys: readonly string[]) =>
				nearest(keys, tier) ?? (candidate.placetype === "localadmin" ? nearest(keys, "county") : null)

			const primaryKey = normalizeLocalityForKey(candidate.name)
			const primary = primaryKey ? nearestInTiers([primaryKey]) : null

			if (primary) return { id: primary.id, placetype: primary.placetype, by: "name" }

			// The primary name decides first, so a place that matched before alternate
			// names were read keeps the record it matched.
			const alternateKeys = [
				...new Set((candidate.alternateNames ?? []).map((name) => normalizeLocalityForKey(name) as string)),
			].filter((key) => key && key !== primaryKey)

			const alternate = alternateKeys.length ? nearestInTiers(alternateKeys) : null

			return alternate ? { id: alternate.id, placetype: alternate.placetype, by: "alternate_name" } : null
		},
		claimName(match, country, name) {
			const key = normalizeLocalityForKey(name)

			if (!key) return false

			const claim = `${match.id}\u0000${key}`

			if (claimed.has(claim) || hasName.get(country.toUpperCase(), key, match.id)) return false

			claimed.add(claim)

			return true
		},
		dispose() {
			db.exec(`DROP TABLE IF EXISTS ${NAME_KEY_TABLE}`)
		},
	}
}
