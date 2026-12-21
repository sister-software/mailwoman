// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Inference-atlas searchability verification for address-correction evaluation cases.
 *
 * Checks WOF `candidate.db` presence for cases that reference a WOF numeric record ID,
 * records installed local address-layer coverage, and leaves records without a verified
 * atlas probe as `unverified` rather than guessing `searchable` or `absent`.
 */

import { banDatabaseRoot } from "@mailwoman/ban/paths"
import { databaseRootPath, dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile, sortedGlob } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { addressPointDatabaseRoot, poiDatabaseRoot, wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"

import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
	extractWOFEntityID,
} from "#tools/eval-harness/correction/schema"

interface CandidateIntervalTable {
	spr_id: number
	pre: number
	post: number
}

interface CandidateDBSchema {
	candidate_interval: CandidateIntervalTable
}

interface AddressLayerIndexFile {
	countries?: Record<string, { version?: string; manifest?: string }>
}

/**
 * Summary of local inference-atlas layers inspected during searchability verification.
 */
export interface AtlasVerificationSummary {
	candidateDBPath: string | null
	candidateDBChecked: boolean
	wofIDsProbed: number
	wofIDsFound: number
	wofIDsMissing: number
	indexedAddressCountries: string[]
	flatAddressPointFiles: number
	banInstalled: boolean
	poiInstalled: boolean
	statusCounts: Record<AtlasSearchableStatus, number>
}

const SQLITE_IN_CHUNK = 500

function extractCaseWOFNumericID(item: CorrectionEvalCase): number | null {
	const candidates = [...item.acceptableRecordIDs, item.entityGroupID, ...item.linkedAliasGroupIDs]

	for (const candidate of candidates) {
		const wof = extractWOFEntityID(candidate)

		if (wof != null) {
			const numeric = Number(wof.slice("wof:".length))

			if (Number.isSafeInteger(numeric) && numeric > 0) return numeric
		}
	}

	return null
}

function queryPresentWOFIDs(dbPath: string, ids: readonly number[]): ReadonlySet<number> {
	const present = new Set<number>()

	if (!ids.length) return present

	using db = new DatabaseClient<CandidateDBSchema>(dbPath, { readOnly: true })

	for (let offset = 0; offset < ids.length; offset += SQLITE_IN_CHUNK) {
		const chunk = ids.slice(offset, offset + SQLITE_IN_CHUNK)
		const placeholders = chunk.map(() => "?").join(", ")
		const statement = db.prepare(`SELECT spr_id FROM candidate_interval WHERE spr_id IN (${placeholders})`)
		const rows = statement.all(...chunk) as Array<{ spr_id: number }>

		for (const row of rows) {
			present.add(Number(row.spr_id))
		}
	}

	return present
}

async function readLocalAtlasInventory(dataRoot: PathBuilderLike): Promise<{
	indexedAddressCountries: string[]
	flatAddressPointFiles: number
	banInstalled: boolean
	poiInstalled: boolean
}> {
	const addressesIndexPath = databaseRootPath(dataRoot)("addresses", "index.json")
	let indexedAddressCountries: string[] = []

	if (await pathExists(addressesIndexPath)) {
		const indexDoc = await readLocalJSONFile<AddressLayerIndexFile>(addressesIndexPath)

		indexedAddressCountries = Object.keys(indexDoc.countries ?? {}).toSorted()
	}

	const addressPointsDir = addressPointDatabaseRoot(dataRoot)

	const flatAddressPointFiles = (await pathExists(addressPointsDir))
		? (await sortedGlob(addressPointsDir, "*.db")).length
		: 0

	const banInstalled = await pathExists(banDatabaseRoot(dataRoot)("address-points-fr.db"))
	const poiInstalled = await pathExists(poiDatabaseRoot(dataRoot)("poi.db"))

	return {
		indexedAddressCountries,
		flatAddressPointFiles,
		banInstalled,
		poiInstalled,
	}
}

/**
 * Verifies inference-atlas searchability against the local WOF `candidate.db`.
 * Also records installed local address-layer coverage.
 */
export async function verifyAtlasSearchability(
	cases: readonly CorrectionEvalCase[],
	options: {
		dataRoot?: PathBuilderLike
		candidateDBPath?: PathBuilderLike | null
	} = {}
): Promise<{ cases: CorrectionEvalCase[]; summary: AtlasVerificationSummary }> {
	const dataRoot = options.dataRoot ?? dataRootPath()

	const resolvedCandidatePath =
		options.candidateDBPath === null
			? null
			: (options.candidateDBPath ?? wofDatabaseRoot(dataRoot)("candidate.db")).toString()

	const candidateDBChecked = resolvedCandidatePath != null && (await pathExists(resolvedCandidatePath))
	const inventory = await readLocalAtlasInventory(dataRoot)

	const wofIDByCase = new Map<string, number>()
	const uniqueWOFIDs = new Set<number>()

	for (const item of cases) {
		const wofID = extractCaseWOFNumericID(item)

		if (wofID != null) {
			wofIDByCase.set(item.caseID, wofID)
			uniqueWOFIDs.add(wofID)
		}
	}

	const presentWOFIDs = candidateDBChecked
		? queryPresentWOFIDs(resolvedCandidatePath, [...uniqueWOFIDs])
		: new Set<number>()

	const statusCounts: Record<AtlasSearchableStatus, number> = {
		searchable: 0,
		absent: 0,
		unverified: 0,
	}

	const verified = cases.map((item): CorrectionEvalCase => {
		if (item.category === CorrectionCategory.AbsentFromRegister) {
			statusCounts.absent += 1

			return {
				...item,
				atlas_searchable: AtlasSearchableStatus.Absent,
				atlasEvidence: item.atlasEvidence ?? "category:absent_from_register",
			}
		}

		const wofID = wofIDByCase.get(item.caseID)

		if (wofID != null && candidateDBChecked) {
			if (presentWOFIDs.has(wofID)) {
				statusCounts.searchable += 1

				const recordID = `wof:${wofID}`

				const acceptableRecordIDs = item.acceptableRecordIDs.includes(recordID)
					? item.acceptableRecordIDs
					: [...item.acceptableRecordIDs, recordID].toSorted()

				return {
					...item,
					acceptableRecordIDs,
					atlas_searchable: AtlasSearchableStatus.Searchable,
					atlasEvidence: `wof:candidate.db:spr_id=${wofID}`,
				}
			}

			statusCounts.absent += 1

			return {
				...item,
				atlas_searchable: AtlasSearchableStatus.Absent,
				atlasEvidence: `wof:candidate.db:missing:spr_id=${wofID}`,
			}
		}

		statusCounts[item.atlas_searchable] += 1

		return {
			...item,
			atlasEvidence: item.atlasEvidence ?? (wofID != null ? "candidate_db_unavailable" : "no_verified_atlas_record_id"),
		}
	})

	return {
		cases: verified,
		summary: {
			candidateDBPath: candidateDBChecked ? resolvedCandidatePath : null,
			candidateDBChecked,
			wofIDsProbed: candidateDBChecked ? uniqueWOFIDs.size : 0,
			wofIDsFound: candidateDBChecked ? presentWOFIDs.size : 0,
			wofIDsMissing: candidateDBChecked ? uniqueWOFIDs.size - presentWOFIDs.size : 0,
			...inventory,
			statusCounts,
		},
	}
}
