// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Country groupings: organizations such as the G20 and the EU, and classifications such
 *   as the IMF advanced economies, with each country's membership between stated dates.
 *
 *   Every question takes a date, because a grouping's members change:
 *   the United Kingdom left the EU on 2020-01-31.
 *   A grouping the normalizer couldn't classify throws with its reasons
 *   rather than answering with no members.
 */

import {
	CONTINENT_IDS,
	type ContinentID,
	ECONOMIC_CLASSIFICATION_IDS,
	type EconomicClassificationID,
	ECONOMIC_FORUM_IDS,
	type EconomicForumID,
	GROUPING_IDS,
	type GroupingID,
	groupingRows,
	membershipRows,
	POLITICAL_ORG_IDS,
	type PoliticalOrgID,
	TRADE_UNION_IDS,
	type TradeUnionID,
} from "#artifacts/groupings/groupings"
import type { GroupingRecord, MembershipRow } from "#types"

/**
 * A member of a grouping on one date.
 */
export interface GroupingMember {
	/**
	 * The ISO 3166-1 alpha-2 code, or the publisher's own code when `codeStatus` is `source-extension`.
	 */
	code: string
	codeStatus: MembershipRow["codeStatus"]
	/**
	 * True when the source states no start for the membership interval that covers the date.
	 * The member is then assumed to have joined before the date.
	 */
	startUnknown: boolean
	/**
	 * The deduplicated statement or source-row references backing this member on the queried date.
	 */
	evidence: readonly string[]
	/**
	 * Present on members of a `continent` grouping: true when the member belongs to
	 * more than one continent grouping on the queried date.
	 */
	transcontinental?: boolean
	/**
	 * Present on members of a `continent` grouping: every continent grouping ID the
	 * member belongs to on the queried date, sorted alphabetically.
	 */
	continents?: readonly ContinentID[]
}

/**
 * Raised for a question about a grouping whose source statements the normalizer couldn't classify.
 */
export class BlockedGroupingError extends Error {
	readonly grouping: GroupingID
	readonly reasons: readonly string[]

	constructor(grouping: GroupingID, reasons: readonly string[]) {
		super(`grouping ${grouping} is blocked: ${reasons.join("; ")}`)
		this.name = "BlockedGroupingError"
		this.grouping = grouping
		this.reasons = reasons
	}
}

/**
 * Returns whether `value` is a declared grouping ID.
 */
export function isGroupingID(value: string): value is GroupingID {
	return (GROUPING_IDS as readonly string[]).includes(value)
}

/**
 * Returns whether `value` is an economic-classification grouping ID.
 *
 * @public
 */
export function isEconomicClassificationID(value: string): value is EconomicClassificationID {
	return (ECONOMIC_CLASSIFICATION_IDS as readonly string[]).includes(value)
}

/**
 * Returns whether `value` is an economic-forum grouping ID.
 *
 * @public
 */
export function isEconomicForumID(value: string): value is EconomicForumID {
	return (ECONOMIC_FORUM_IDS as readonly string[]).includes(value)
}

/**
 * Returns whether `value` is a trade-union grouping ID.
 *
 * @public
 */
export function isTradeUnionID(value: string): value is TradeUnionID {
	return (TRADE_UNION_IDS as readonly string[]).includes(value)
}

/**
 * Returns whether `value` is a political-organization grouping ID.
 *
 * @public
 */
export function isPoliticalOrgID(value: string): value is PoliticalOrgID {
	return (POLITICAL_ORG_IDS as readonly string[]).includes(value)
}

/**
 * Returns whether `value` is a geographic-continent grouping ID.
 *
 * @public
 */
export function isContinentID(value: string): value is ContinentID {
	return (CONTINENT_IDS as readonly string[]).includes(value)
}

/**
 * Returns the grouping's record: its name, kind, category, source and the reasons it is blocked, if any.
 */
export function getGrouping<ID extends GroupingID>(id: ID): GroupingRecord<ID> {
	return groupingRows().find((grouping) => grouping.id === id) as GroupingRecord<ID>
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Whether a membership interval covers `at`.
 *
 * A start or end stated at year or month precision is read as the first day of its year or month.
 * The end date is the first day outside the interval.
 */
function covers(row: MembershipRow, at: string): boolean {
	return (!row.start || row.start.date <= at) && (!row.end || at < row.end.date)
}

/**
 * Maps each country code to its active continent grouping IDs on `at`.
 */
function activeContinentsByCode(at: string): Map<string, ContinentID[]> {
	const continentIDs = new Set<string>(
		groupingRows()
			.filter((grouping) => grouping.kind === "continent" && !grouping.blockedBy.length)
			.map((grouping) => grouping.id)
	)

	const byCode = new Map<string, Set<ContinentID>>()

	for (const row of membershipRows()) {
		if (!continentIDs.has(row.grouping) || row.role !== "member" || !covers(row, at)) continue

		let continents = byCode.get(row.code)

		if (!continents) {
			continents = new Set<ContinentID>()
			byCode.set(row.code, continents)
		}

		continents.add(row.grouping as ContinentID)
	}

	const result = new Map<string, ContinentID[]>()

	for (const [code, continents] of byCode) {
		result.set(
			code,
			[...continents].toSorted((a, b) => a.localeCompare(b))
		)
	}

	return result
}

/**
 * Returns the members of `id` on the date `at` (`YYYY-MM-DD`), one entry per code, sorted by code.
 *
 * Associates, observers and suspended members are excluded.
 *
 * @throws {@linkcode BlockedGroupingError} When the grouping is blocked.
 */
export function groupingMembers(id: GroupingID, options: { at: string }): GroupingMember[] {
	if (!ISO_DATE.test(options.at)) throw new RangeError(`at must be YYYY-MM-DD, got ${options.at}`)

	const grouping = getGrouping(id)

	if (grouping.blockedBy.length) throw new BlockedGroupingError(id, grouping.blockedBy)

	const continentsByCode = grouping.kind === "continent" ? activeContinentsByCode(options.at) : null

	const members = new Map<
		string,
		{
			code: string
			codeStatus: MembershipRow["codeStatus"]
			startUnknown: boolean
			evidence: Set<string>
		}
	>()

	for (const row of membershipRows()) {
		if (row.grouping !== id || row.role !== "member" || !covers(row, options.at)) continue

		const earlier = members.get(row.code)
		const startUnknown = !row.start

		if (earlier) {
			earlier.startUnknown &&= startUnknown
			earlier.evidence.add(row.evidence)
		} else {
			members.set(row.code, {
				code: row.code,
				codeStatus: row.codeStatus,
				startUnknown,
				evidence: new Set([row.evidence]),
			})
		}
	}

	return [...members.values()]
		.toSorted((a, b) => a.code.localeCompare(b.code))
		.map((entry): GroupingMember => {
			const base: GroupingMember = {
				code: entry.code,
				codeStatus: entry.codeStatus,
				startUnknown: entry.startUnknown,
				evidence: [...entry.evidence].toSorted(),
			}

			if (continentsByCode) {
				const continents = continentsByCode.get(entry.code) ?? [id as ContinentID]

				base.transcontinental = continents.length > 1
				base.continents = continents
			}

			return base
		})
}

/**
 * Returns the IDs of the groupings `code` belonged to on the date `at`, leaving out blocked groupings.
 */
export function groupingsOf(code: string, options: { at: string }): GroupingID[] {
	if (!ISO_DATE.test(options.at)) throw new RangeError(`at must be YYYY-MM-DD, got ${options.at}`)

	const blocked = new Set(
		groupingRows()
			.filter((grouping) => grouping.blockedBy.length)
			.map((grouping) => grouping.id)
	)

	const ids = new Set<GroupingID>()

	for (const row of membershipRows()) {
		if (row.code === code && row.role === "member" && !blocked.has(row.grouping) && covers(row, options.at)) {
			ids.add(row.grouping)
		}
	}

	return GROUPING_IDS.filter((id) => ids.has(id))
}
