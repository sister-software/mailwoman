// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Build-time cross-source coordinate disagreement classification and multi-source deduplication.
 *
 * Across 336,387 matched `(postcode, street, number)` pairs sampled from FR BAN vs. OSM,
 * CA Register vs. OSM, AU G-NAF vs. OSM, and NL BAG vs. OSM:
 * - `d <= 50 m` covers 97.24% of pairs (92.81% FR, 96.64% CA, 98.87% AU, 99.90% NL): normal jitter.
 * - `50 m < d < 500 m` covers 2.47% of pairs (6.30% FR, 3.24% CA, 1.02% AU, 0.10% NL): disputed.
 * - `d >= 500 m` covers 0.28% of pairs: distinct or unmergeable locations.
 */

import { parseJSONStrict } from "@mailwoman/core/values/json"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import type { DatabaseClient } from "@mailwoman/sqlite/client"

import {
	ADDRESS_DUPLICATE_STACK_LIMIT,
	type AddressDuplicateRule,
	type DuplicateCandidate,
	isDuplicateAddress,
	isNearbyDuplicateAddress,
} from "#address/duplicate"
import { addressPointStacksSQL } from "#address/stack"

/**
 * Maximum Haversine separation in meters treated as normal rooftop-vs.-parcel jitter.
 *
 * @public
 */
export const ADDRESS_DISPUTE_MIN_DISTANCE_M = 50

/**
 * Minimum Haversine separation in meters treated as distinct, unmergeable locations.
 *
 * Pairs strictly between {@link ADDRESS_DISPUTE_MIN_DISTANCE_M} and this threshold
 * mark the kept representative record as `disputed = 1`.
 *
 * @public
 */
export const ADDRESS_DISPUTE_MAX_DISTANCE_M = 500

/**
 * Classification of coordinate separation between two distinct-source records sharing a canonical key.
 */
export type CoordinateDisagreementBand = "normal_jitter" | "disputed" | "distinct"

/**
 * Build-time summary counts for multi-source coordinate disagreement checks.
 *
 * @public
 */
export interface DisputedCoordinateBuildStats {
	/**
	 * Number of retained address records marked `disputed = 1`.
	 */
	disputedRecords: number
	/**
	 * Number of distinct-source pairs falling in `(50 m, 500 m)`.
	 */
	disagreementPairs: number
	/**
	 * Number of distinct-source pairs at `>= 500 m` kept separate rather than collapsed.
	 */
	unmergeableDistinctPairs: number
	/**
	 * Maximum Haversine distance in meters observed across `(50 m, 500 m)` disputed pairs,
	 * or `null` when zero disputed pairs occurred.
	 */
	maxDisagreementDistanceM: number | null
}

/**
 * Classifies a cross-source Haversine distance in meters into normal jitter, disputed, or distinct.
 */
export function classifyCoordinateDisagreement(distanceM: number): CoordinateDisagreementBand {
	if (distanceM <= ADDRESS_DISPUTE_MIN_DISTANCE_M) return "normal_jitter"

	if (distanceM < ADDRESS_DISPUTE_MAX_DISTANCE_M) return "disputed"

	return "distinct"
}

/**
 * Creates a zeroed {@link DisputedCoordinateBuildStats} record.
 */
export function emptyDisputedCoordinateStats(): DisputedCoordinateBuildStats {
	return {
		disputedRecords: 0,
		disagreementPairs: 0,
		unmergeableDistinctPairs: 0,
		maxDisagreementDistanceM: null,
	}
}

function normalizeCanonicalUnitKey(unit: string | null): string {
	return (unit ?? "").trim().toLowerCase().replaceAll(/\s+/gu, " ")
}

/**
 * Writes `disputed = 1` onto both `address` and `stage` rows for every address ID in `disputedIDs`.
 */
export function applyDisputedAddressFlags<DB>(db: DatabaseClient<DB>, disputedIDs: ReadonlySet<number>): void {
	if (!disputedIDs.size) return

	const updateAddress = db.prepare("UPDATE address SET disputed = 1 WHERE address_id = ?")
	const updateStage = db.prepare("UPDATE stage SET disputed = 1 WHERE address_id = ?")

	db.exec("BEGIN")

	try {
		for (const addressID of disputedIDs) {
			updateAddress.run(addressID)
			updateStage.run(addressID)
		}

		db.exec("COMMIT")
	} catch (error) {
		db.exec("ROLLBACK")

		throw error
	}
}

/**
 * Populates a temporary `duplicate` table with lower-ranked repeats and flags disputes.
 *
 * Distinct-source pairs in `(50 m, 500 m)` drop the lower row and flag the kept row.
 * Pairs at `>= 500 m` on non-stacked coordinates remain separate rather than collapsing.
 */
export function markDuplicatesAndDisputes<DB>(
	db: DatabaseClient<DB>,
	rule: AddressDuplicateRule,
	sourceNames: ReadonlyMap<number, string>
): DisputedCoordinateBuildStats {
	// SQLite rounds the points for both the stack count and the join, so a record meets its own point's count.
	db.exec(`CREATE TEMP TABLE stack AS ${addressPointStacksSQL(ADDRESS_DUPLICATE_STACK_LIMIT)}`)
	db.exec("CREATE INDEX temp.stack_point ON stack (source_id, la, lo)")
	db.exec("CREATE TEMP TABLE duplicate (address_id INTEGER PRIMARY KEY)")

	const mark = db.prepare("INSERT OR IGNORE INTO duplicate VALUES (?)")
	const droppedIDs = new Set<number>()
	const disputedIDs = new Set<number>()
	const stats = emptyDisputedCoordinateStats()

	type Member = DuplicateCandidate & { addressID: number; country: string; rank: number; postcode: boolean }

	const settleGroups = (query: string, repeats: (higher: Member, lower: Member) => boolean) => {
		let group: Member[] = []
		let key = ""

		const settle = () => {
			for (const lower of group) {
				let shouldDrop = false

				for (const higher of group) {
					if (higher.rank >= lower.rank) continue

					if (higher.country !== lower.country) continue

					if (!repeats(higher, lower)) continue

					const isStacked = higher.stack > ADDRESS_DUPLICATE_STACK_LIMIT || lower.stack > ADDRESS_DUPLICATE_STACK_LIMIT

					if (isStacked) {
						shouldDrop = true

						continue
					}

					const distanceM = haversine(higher.lat, higher.lon, lower.lat, lower.lon, "meters")
					const band = classifyCoordinateDisagreement(distanceM)

					if (band === "distinct") {
						stats.unmergeableDistinctPairs++

						continue
					}

					shouldDrop = true

					if (band === "disputed") {
						stats.disagreementPairs++
						disputedIDs.add(higher.addressID)

						const rounded = Math.round(distanceM * 100) / 100

						stats.maxDisagreementDistanceM =
							stats.maxDisagreementDistanceM == null ? rounded : Math.max(stats.maxDisagreementDistanceM, rounded)
					}
				}

				if (shouldDrop) {
					mark.run(lower.addressID)
					droppedIDs.add(lower.addressID)
				}
			}
		}

		for (const row of db.prepare(query).iterate() as Iterable<{
			country: string
			scope: string
			street: string
			key_number: string
			address_id: number
			source_id: number
			unit: string | null
			number: string
			street_raw: string
			names: string
			lat: number
			lon: number
			stack: number
			postcode: number
		}>) {
			const rowKey = `${row.country}|${row.scope}|${row.street}|${row.key_number}`

			if (rowKey !== key) {
				settle()
				group = []
				key = rowKey
			}

			const source = sourceNames.get(row.source_id)!
			const names = parseJSONStrict<Array<{ level: string; value: string }>>(row.names)

			group.push({
				addressID: row.address_id,
				country: row.country,
				rank: rule.rank(source),
				source,
				unit: row.unit,
				number: row.number,
				streetRaw: row.street_raw,
				localities: names.filter((name) => name.level === "locality").map((name) => name.value),
				lat: row.lat,
				lon: row.lon,
				stack: row.stack,
				postcode: row.postcode === 1,
			})
		}

		settle()
	}

	const memberColumns = `a.country, s.scope, s.street, s.number AS key_number, a.address_id, a.source_id, a.unit, a.number,
		a.street_raw, a.names, a.lat, a.lon, coalesce(k.n, 1) AS stack`

	const stackJoin =
		"LEFT JOIN stack k ON k.source_id = a.source_id AND k.la = round(a.lat, 5) AND k.lo = round(a.lon, 5)"

	db.exec("BEGIN")

	settleGroups(
		`SELECT ${memberColumns}, 1 AS postcode
		 FROM stage s JOIN address a ON a.address_id = s.address_id ${stackJoin}
		 WHERE s.level = 'key_postcode' AND (s.scope, s.street, s.number) IN (
			SELECT scope, street, number FROM stage WHERE level = 'key_postcode'
			GROUP BY 1, 2, 3 HAVING count(DISTINCT source_id) > 1)
		 ORDER BY a.country, s.scope, s.street, s.number`,
		(higher, lower) => isDuplicateAddress(rule, higher, lower)
	)

	// A record with no postcode key shares no postcode group, so it is compared at the region level
	// with every record of its street and number, and repeats one only when their points are near.
	db.exec(
		`CREATE TEMP TABLE keyed (address_id INTEGER PRIMARY KEY);
		 INSERT OR IGNORE INTO keyed SELECT address_id FROM stage WHERE level = 'key_postcode'`
	)

	settleGroups(
		`SELECT ${memberColumns}, p.address_id IS NOT NULL AS postcode
		 FROM stage s JOIN address a ON a.address_id = s.address_id ${stackJoin}
		 LEFT JOIN keyed p ON p.address_id = s.address_id
		 WHERE s.level = 'key_region' AND (s.street, s.number) IN (
			SELECT g.street, g.number FROM stage g LEFT JOIN keyed q ON q.address_id = g.address_id
			WHERE g.level = 'key_region'
			GROUP BY 1, 2 HAVING count(DISTINCT g.source_id) > 1 AND count(q.address_id) < count(*))
		 ORDER BY a.country, s.street, s.number`,
		(higher, lower) => !(higher.postcode && lower.postcode) && isNearbyDuplicateAddress(rule, higher, lower)
	)

	db.exec("DROP TABLE keyed")
	db.exec("COMMIT")
	db.exec("DROP TABLE stack")

	const keptDisputedIDs = new Set<number>()

	for (const id of disputedIDs) {
		if (!droppedIDs.has(id)) {
			keptDisputedIDs.add(id)
		}
	}

	applyDisputedAddressFlags(db, keptDisputedIDs)
	stats.disputedRecords = keptDisputedIDs.size

	return stats
}

interface UndeduplicatedMember {
	addressID: number
	sourceID: number
	unitKey: string
	lat: number
	lon: number
	stack: number
}

/**
 * Scans multi-source `key_postcode` groups without deduplication and marks `(50 m, 500 m)` peers disputed.
 */
export function detectUndeduplicatedDisputes<DB>(db: DatabaseClient<DB>): DisputedCoordinateBuildStats {
	const stats = emptyDisputedCoordinateStats()
	const disputedIDs = new Set<number>()

	db.exec(`CREATE TEMP TABLE dispute_stack AS ${addressPointStacksSQL(ADDRESS_DUPLICATE_STACK_LIMIT)}`)
	db.exec("CREATE INDEX temp.dispute_stack_point ON dispute_stack (source_id, la, lo)")

	try {
		const query = `SELECT a.country, s.scope, s.street, s.number AS key_number,
			a.address_id, a.source_id, a.unit, a.lat, a.lon, coalesce(k.n, 1) AS stack
			FROM stage s
			JOIN address a ON a.address_id = s.address_id
			LEFT JOIN dispute_stack k ON k.source_id = a.source_id AND k.la = round(a.lat, 5) AND k.lo = round(a.lon, 5)
			WHERE s.level = 'key_postcode' AND (s.scope, s.street, s.number) IN (
				SELECT scope, street, number FROM stage WHERE level = 'key_postcode'
				GROUP BY 1, 2, 3 HAVING count(DISTINCT source_id) > 1
			)
			ORDER BY a.country, s.scope, s.street, s.number`

		let group: UndeduplicatedMember[] = []
		let key = ""

		const settle = (): void => {
			for (let i = 0; i < group.length; i++) {
				const left = group[i]!

				if (left.stack > ADDRESS_DUPLICATE_STACK_LIMIT) continue

				for (let j = i + 1; j < group.length; j++) {
					const right = group[j]!

					if (left.sourceID === right.sourceID) continue

					if (left.unitKey !== right.unitKey) continue

					if (right.stack > ADDRESS_DUPLICATE_STACK_LIMIT) continue

					const distanceM = haversine(left.lat, left.lon, right.lat, right.lon, "meters")
					const band = classifyCoordinateDisagreement(distanceM)

					if (band === "disputed") {
						stats.disagreementPairs++
						disputedIDs.add(left.addressID)
						disputedIDs.add(right.addressID)

						const rounded = Math.round(distanceM * 100) / 100

						stats.maxDisagreementDistanceM =
							stats.maxDisagreementDistanceM == null ? rounded : Math.max(stats.maxDisagreementDistanceM, rounded)
					} else if (band === "distinct") {
						stats.unmergeableDistinctPairs++
					}
				}
			}
		}

		for (const row of db.prepare(query).iterate() as Iterable<{
			country: string
			scope: string
			street: string
			key_number: string
			address_id: number
			source_id: number
			unit: string | null
			lat: number
			lon: number
			stack: number
		}>) {
			const rowKey = `${row.country}|${row.scope}|${row.street}|${row.key_number}`

			if (rowKey !== key) {
				settle()
				group = []
				key = rowKey
			}

			group.push({
				addressID: Number(row.address_id),
				sourceID: Number(row.source_id),
				unitKey: normalizeCanonicalUnitKey(row.unit),
				lat: Number(row.lat),
				lon: Number(row.lon),
				stack: Number(row.stack),
			})
		}

		settle()
	} finally {
		db.exec("DROP TABLE IF EXISTS dispute_stack")
	}

	applyDisputedAddressFlags(db, disputedIDs)
	stats.disputedRecords = disputedIDs.size

	return stats
}
