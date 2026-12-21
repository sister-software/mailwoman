// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Read-only sidecar ground-truth loader for Stage 6A headroom audits.
 *
 * Joins `messy-streets` gold coordinates, `gauntlet/regression.db` expectations,
 * live WOF `candidate.db` presence, and installed keyed address-layer manifests.
 */

import { databaseRootPath, dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { CANDIDATE_KEY_FOLD_TABLE } from "@mailwoman/resolver-wof-sqlite/candidate/key-fold/apply"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import {
	DEFAULT_COORDINATE_TOLERANCE_M,
	type HeadroomCaseTruth,
	type LiveWOFRecordInfo,
	ONE_KM_THRESHOLD_M,
} from "#tools/eval-harness/correction/headroom/types"
import { type CorrectionEvalCase, parseWOFRecordKey } from "#tools/eval-harness/correction/schema"
import type { GauntletDatabase } from "#tools/eval-harness/gauntlet/schema"
import { MESSY_STREETS_COMMIT, readMessyStreetsGoldRows } from "#tools/eval-harness/messy-streets/dataset"

const SQLITE_IN_BATCH_SIZE = 500

interface AddressLayerIndexDoc {
	updatedAt?: string
	countries?: Record<string, { version?: string; manifest?: string }>
}

interface AddressLayerManifestDoc {
	country?: string
	version?: string
	regions?: Array<{
		region?: string
		subdivision?: string | null
		lookup?: { path?: string }
	}>
}

/**
 * Loaded read-only sidecars shared across one Stage 6A audit run.
 */
export interface LoadedHeadroomSidecars {
	truthByCaseID: Map<string, HeadroomCaseTruth>
	installedAddressCountries: Set<string>
	lookupDBPathBySubdivision: Record<string, string>
	candidateDBPath: string | null
	candidateDBVersion: string | null
	candidateDBKeyFolds: string[]
	addressIndexUpdatedAt: string | null
	addressIndexCountries: Record<string, { version: string | null; manifest: string | null }>
}

function extractPrimaryWOFNumericID(item: CorrectionEvalCase): number | null {
	for (const candidate of [...item.acceptableRecordIDs, item.entityGroupID, ...item.linkedAliasGroupIDs]) {
		const wof = parseWOFRecordKey(candidate)

		if (wof == null) {
			continue
		}

		const numeric = Number(wof.slice("wof:".length))

		if (Number.isSafeInteger(numeric) && numeric > 0) {
			return numeric
		}
	}

	return null
}

function queryLiveWOFRecords(dbPath: string, ids: readonly number[]): Map<number, LiveWOFRecordInfo> {
	const results = new Map<number, LiveWOFRecordInfo>()

	if (!ids.length) {
		return results
	}

	using db = new DatabaseClient<Record<string, never>>(dbPath, { readOnly: true })

	for (let offset = 0; offset < ids.length; offset += SQLITE_IN_BATCH_SIZE) {
		const chunk = ids.slice(offset, offset + SQLITE_IN_BATCH_SIZE)
		const placeholders = chunk.map(() => "?").join(", ")

		const intervalRows = db
			.prepare(`SELECT spr_id FROM candidate_interval WHERE spr_id IN (${placeholders})`)
			.all(...chunk) as Array<{ spr_id: number }>

		const presentSet = new Set(intervalRows.map((row) => Number(row.spr_id)))

		for (const id of chunk) {
			results.set(id, {
				wofID: id,
				present: presentSet.has(id),
				country: null,
				placetype: null,
				name: null,
				lat: null,
				lon: null,
			})
		}
	}

	return results
}

function readCandidateMetadata(dbPath: string): { version: string | null; keyFolds: string[] } {
	using db = new DatabaseClient<Record<string, never>>(dbPath, { readOnly: true })

	let version: string | null = null
	let keyFolds: string[] = []

	try {
		const row = db.prepare("SELECT version FROM layer_manifest LIMIT 1").get() as { version?: string } | undefined

		if (typeof row?.version === "string") {
			version = row.version
		}
	} catch {}

	try {
		const rows = db.prepare(`SELECT fold FROM ${CANDIDATE_KEY_FOLD_TABLE} ORDER BY fold`).all() as Array<{
			fold: string
		}>

		keyFolds = rows.map((row) => row.fold)
	} catch {}

	return { version, keyFolds }
}

async function registerManifestRegions(
	dbRoot: PathBuilder,
	upperCC: string,
	manifestRelPath: string,
	lookupDBPathBySubdivision: Record<string, string>
): Promise<void> {
	const manifestPath = dbRoot(manifestRelPath)

	if (!(await pathExists(manifestPath))) {
		return
	}

	const manifestDoc = await readLocalJSONFile<AddressLayerManifestDoc>(manifestPath)

	for (const region of manifestDoc.regions ?? []) {
		if (!region.lookup?.path) {
			continue
		}

		const key = (region.subdivision ?? manifestDoc.country ?? upperCC).toUpperCase()

		lookupDBPathBySubdivision[key] = dbRoot(region.lookup.path).toString()
	}
}

async function loadAddressLayerIndex(dataRoot: PathBuilder): Promise<{
	installedAddressCountries: Set<string>
	lookupDBPathBySubdivision: Record<string, string>
	addressIndexUpdatedAt: string | null
	addressIndexCountries: Record<string, { version: string | null; manifest: string | null }>
}> {
	const dbRoot = databaseRootPath(dataRoot)
	const addressIndexPath = dbRoot("addresses", "index.json")
	const installedAddressCountries = new Set<string>()
	const lookupDBPathBySubdivision: Record<string, string> = {}
	let addressIndexUpdatedAt: string | null = null
	const addressIndexCountries: Record<string, { version: string | null; manifest: string | null }> = {}

	if (!(await pathExists(addressIndexPath))) {
		return {
			installedAddressCountries,
			lookupDBPathBySubdivision,
			addressIndexUpdatedAt,
			addressIndexCountries,
		}
	}

	const indexDoc = await readLocalJSONFile<AddressLayerIndexDoc>(addressIndexPath)

	addressIndexUpdatedAt = indexDoc.updatedAt ?? null

	for (const [cc, entry] of Object.entries(indexDoc.countries ?? {})) {
		const upperCC = cc.toUpperCase()

		installedAddressCountries.add(upperCC)

		addressIndexCountries[upperCC] = {
			version: entry.version ?? null,
			manifest: entry.manifest ?? null,
		}

		if (entry.manifest) {
			await registerManifestRegions(dbRoot, upperCC, entry.manifest, lookupDBPathBySubdivision)
		}
	}

	return {
		installedAddressCountries,
		lookupDBPathBySubdivision,
		addressIndexUpdatedAt,
		addressIndexCountries,
	}
}

async function loadMessyCoords(
	dataRoot: PathBuilder,
	cases: readonly CorrectionEvalCase[]
): Promise<Map<string, { lat: number; lon: number; geohash10: string | null }>> {
	const coords = new Map<string, { lat: number; lon: number; geohash10: string | null }>()
	const messyGoldPath = dataRoot("eval", "messy-streets", MESSY_STREETS_COMMIT, "gold.jsonl")

	if (!cases.some((item) => item.source === "messy-streets") || !(await pathExists(messyGoldPath))) {
		return coords
	}

	const goldRows = await readMessyStreetsGoldRows(messyGoldPath)

	for (const row of goldRows) {
		const key = `messy-streets:${row.id}`

		if (!coords.has(key) && row.truthLat != null && row.truthLon != null) {
			coords.set(key, {
				lat: row.truthLat,
				lon: row.truthLon,
				geohash10: row.truthGeohash10,
			})
		}
	}

	return coords
}

interface GauntletSidecarRow {
	lat: number | null
	lon: number | null
	toleranceM: number | null
	expectTier: string | null
	expectPlaceName: string | null
	defaultCountry: string | null
}

async function loadGauntletMeta(
	dataRoot: PathBuilder,
	cases: readonly CorrectionEvalCase[]
): Promise<Map<string, GauntletSidecarRow>> {
	const meta = new Map<string, GauntletSidecarRow>()
	const gauntletDBPath = dataRoot("gauntlet", "regression.db")

	if (!cases.some((item) => item.source === "gauntlet-regression") || !(await pathExists(gauntletDBPath))) {
		return meta
	}

	using db = new DatabaseClient<GauntletDatabase>(gauntletDBPath, { readOnly: true })

	const rows = await db
		.selectFrom("gauntlet_case")
		.select([
			"id",
			"expect_lat",
			"expect_lon",
			"expect_tolerance_m",
			"expect_tier",
			"expect_place_name",
			"default_country",
		])
		.execute()

	for (const row of rows) {
		meta.set(`gauntlet:${row.id}`, {
			lat: row.expect_lat,
			lon: row.expect_lon,
			toleranceM: row.expect_tolerance_m,
			expectTier: row.expect_tier,
			expectPlaceName: row.expect_place_name,
			defaultCountry: row.default_country,
		})
	}

	return meta
}

/**
 * Loads read-only sidecar ground truth for the given evaluation cases.
 *
 * Reads `messy-streets`, `gauntlet/regression.db`, `candidate.db`, and the address index.
 */
export async function loadHeadroomTruthSidecars(
	cases: readonly CorrectionEvalCase[],
	options: {
		dataRoot?: PathBuilderLike
		coordinateToleranceM?: number
	} = {}
): Promise<LoadedHeadroomSidecars> {
	const dataRoot = PathBuilder.from(options.dataRoot ?? dataRootPath())
	const defaultToleranceM = options.coordinateToleranceM ?? DEFAULT_COORDINATE_TOLERANCE_M

	const candidatePath = wofDatabaseRoot(dataRoot)("candidate.db")
	const hasCandidateDB = await pathExists(candidatePath)

	const candidateMeta = hasCandidateDB
		? readCandidateMetadata(candidatePath.toString())
		: { version: null, keyFolds: [] }

	const [addressIndex, messyCoords, gauntletMeta] = await Promise.all([
		loadAddressLayerIndex(dataRoot),
		loadMessyCoords(dataRoot, cases),
		loadGauntletMeta(dataRoot, cases),
	])

	const wofIDByCase = new Map<string, number>()
	const uniqueWOFIDs = new Set<number>()

	for (const item of cases) {
		if (!item.acceptableRecordIDs.length) {
			continue
		}

		const wofID = extractPrimaryWOFNumericID(item)

		if (wofID != null) {
			wofIDByCase.set(item.caseID, wofID)
			uniqueWOFIDs.add(wofID)
		}
	}

	const liveWOF = hasCandidateDB
		? queryLiveWOFRecords(candidatePath.toString(), [...uniqueWOFIDs])
		: new Map<number, LiveWOFRecordInfo>()

	const truthByCaseID = new Map<string, HeadroomCaseTruth>()

	for (const item of cases) {
		const wofID = wofIDByCase.get(item.caseID)
		const wofRecord = wofID != null ? (liveWOF.get(wofID) ?? null) : null
		const messy = messyCoords.get(item.caseID) ?? null
		const gauntlet = gauntletMeta.get(item.caseID) ?? null

		const truthLat = messy?.lat ?? gauntlet?.lat ?? wofRecord?.lat ?? null
		const truthLon = messy?.lon ?? gauntlet?.lon ?? wofRecord?.lon ?? null

		const coordinateToleranceM =
			messy != null
				? defaultToleranceM
				: gauntlet?.lat != null && gauntlet.lon != null
					? (gauntlet.toleranceM ?? ONE_KM_THRESHOLD_M)
					: null

		truthByCaseID.set(item.caseID, {
			wofRecord,
			truthLat,
			truthLon,
			truthGeohash10: messy?.geohash10 ?? null,
			coordinateToleranceM,
			expectTier: gauntlet?.expectTier ?? null,
			expectPlaceName: gauntlet?.expectPlaceName ?? null,
			defaultCountry: gauntlet?.defaultCountry ?? null,
			allowedAddressLayerInstalled: addressIndex.installedAddressCountries.has(item.country.toUpperCase()),
			nearbyAddressRecordFound: null,
			expectedScopeInCandidateDB: null,
		})
	}

	return {
		truthByCaseID,
		installedAddressCountries: addressIndex.installedAddressCountries,
		lookupDBPathBySubdivision: addressIndex.lookupDBPathBySubdivision,
		candidateDBPath: hasCandidateDB ? candidatePath.toString() : null,
		candidateDBVersion: candidateMeta.version,
		candidateDBKeyFolds: candidateMeta.keyFolds,
		addressIndexUpdatedAt: addressIndex.addressIndexUpdatedAt,
		addressIndexCountries: addressIndex.addressIndexCountries,
	}
}
