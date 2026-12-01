// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Converts reviewed prominent-parent audit rows into `set_parent` correction ledger
 *   entries while keeping `locality` ancestry on sub-locality records.
 */

import { isOverturePartID, OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { checkSetParentLocalityPreservation } from "@mailwoman/gazetteer/tools/pipeline/wof/corrections/operations"

/**
 * One verified prominent-audit parent row read from `verified-parent-high.jsonl`.
 */
export interface VerifiedParentRow {
	wof_id: number
	status: string
	reason: string
	proposed_wof_id: number | null
	defect?: { evidence?: string | null }
}

/**
 * One `spr` record row needed by the audit-to-ledger conversion checks.
 */
export interface AuditRecordRow {
	id: number
	parent_id: number | null
	name: string | null
	placetype: string | null
	country: string | null
	latitude: number
	longitude: number
	is_current: number
}

/**
 * Gazetteer reader for prominent-parent audit conversion.
 */
export interface ProminentParentLookup {
	recordOf(id: number): AuditRecordRow | undefined
	localityAncestorsOf(id: number): number[]
}

/**
 * Builds one confirmed, ready correction ledger entry.
 */
export function buildAuditCorrectionEntry(fields: {
	wof_id: number
	country: string
	record_name: string
	placetype: string | null
	region_slug: string
	op: string
	value: Record<string, unknown>
	source: { kind: string; id: string | number; quote: string }
	check_note: string
}) {
	return { ...fields, queries: [], status: "ready", checked: "confirmed" }
}

function count(counts: Record<string, number>, key: string): void {
	counts[key] = (counts[key] ?? 0) + 1
}

function localityIDsForRecord(record: AuditRecordRow, lookup: ProminentParentLookup, includeSelf: boolean): number[] {
	const ids = new Set<number>()

	if (includeSelf && record.placetype === "locality") {
		ids.add(record.id)
	}

	for (const ancestorID of lookup.localityAncestorsOf(record.id)) {
		if (ancestorID > 0 && ancestorID !== record.id) {
			ids.add(ancestorID)
		}
	}

	if (typeof record.parent_id === "number" && record.parent_id > 0 && record.parent_id !== record.id) {
		const parentRecord = lookup.recordOf(record.parent_id)

		if (parentRecord?.placetype === "locality") {
			ids.add(parentRecord.id)
		}

		for (const ancestorID of lookup.localityAncestorsOf(record.parent_id)) {
			if (ancestorID > 0 && ancestorID !== record.id) {
				ids.add(ancestorID)
			}
		}
	}

	return [...ids].toSorted((a, b) => a - b)
}

/**
 * Converts verified prominent-parent audit rows into `set_parent` ledger entries,
 * refusing any row that detaches a sub-locality record from its `locality`.
 */
export function buildProminentParentEntries(
	rows: Iterable<VerifiedParentRow>,
	lookup: ProminentParentLookup
): { entries: Array<ReturnType<typeof buildAuditCorrectionEntry>>; refused: Record<string, number> } {
	const entries: Array<ReturnType<typeof buildAuditCorrectionEntry>> = []
	const refused: Record<string, number> = {}
	const seenWOF = new Set<number>()

	for (const row of rows) {
		if (row.status !== "verified_ready" || typeof row.proposed_wof_id !== "number") {
			count(refused, `status_${row.status}`)

			continue
		}

		if (seenWOF.has(row.wof_id)) {
			count(refused, "duplicate_wof_id")

			continue
		}

		const record = lookup.recordOf(row.wof_id)
		const parent = lookup.recordOf(row.proposed_wof_id)

		if (!record || record.is_current !== 1 || isOverturePartID(record.id) || record.id >= OVERTURE_ID_BASE) {
			count(refused, "wof_record_absent_or_added_row")

			continue
		}

		if (!parent || parent.is_current !== 1 || isOverturePartID(parent.id) || parent.id >= OVERTURE_ID_BASE) {
			count(refused, "parent_record_absent_or_added_row")

			continue
		}

		if (!record.country || !/^[A-Za-z]{2}$/u.test(record.country) || parent.country !== record.country) {
			count(refused, "country_mismatch")

			continue
		}

		if (parent.id === record.id) {
			count(refused, "self_parent")

			continue
		}

		const localityViolation = checkSetParentLocalityPreservation({
			placetype: record.placetype,
			parentPlacetype: parent.placetype,
			currentLocalityIDs: localityIDsForRecord(record, lookup, false),
			resultingLocalityIDs: localityIDsForRecord(parent, lookup, true),
		})

		if (localityViolation) {
			count(refused, "parent_drops_locality")

			continue
		}

		seenWOF.add(record.id)

		const evidence = row.defect?.evidence?.trim() ? row.defect.evidence.trim() : row.reason

		entries.push(
			buildAuditCorrectionEntry({
				wof_id: record.id,
				country: record.country,
				record_name: record.name ?? "",
				placetype: record.placetype,
				region_slug: "prominent-parent",
				op: "set_parent",
				value: { parent_wof_id: parent.id, parent_name: parent.name ?? null },
				source: { kind: "gazetteer_row", id: `spr id=${parent.id} name=${parent.name ?? ""}`, quote: evidence },
				check_note: `Verified ${row.reason}: parent ${parent.id} (${parent.name ?? ""})`,
			})
		)
	}

	return { entries, refused }
}
