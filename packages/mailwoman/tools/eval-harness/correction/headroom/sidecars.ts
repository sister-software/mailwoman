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
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { CANDIDATE_KEY_FOLD_TABLE } from "@mailwoman/resolver-wof-sqlite/candidate/key-fold/apply"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	normalizeHouseNumberForKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import {
	DEFAULT_COORDINATE_TOLERANCE_M,
	type HeadroomCaseTruth,
	type LiveWOFRecordInfo,
	ONE_KM_THRESHOLD_M,
} from "#tools/eval-harness/correction/headroom/types"
import {
	type CorrectionEvalCase,
	type ExpectedComponents,
	parseWOFRecordKey,
} from "#tools/eval-harness/correction/schema"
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
	locale: string | null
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
			"locale",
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
			locale: row.locale,
		})
	}

	return meta
}

function firstExpectedComponent(components: ExpectedComponents | null, key: string): string | null {
	if (components == null) return null

	const raw = components[key]

	if (raw == null) return null

	if (Array.isArray(raw)) {
		const joined = raw.join(" ").trim()

		return joined.length ? joined : null
	}

	const trimmed = raw.trim()

	return trimmed.length ? trimmed : null
}

/**
 * Reusable read-only SQLite prober checking whether an installed address layer holds a
 * coordinate record within 220 m or an expected street record for an evaluation case.
 */
export interface AddressLayerReachabilityProber extends Disposable {
	probeCase(
		item: CorrectionEvalCase,
		truth: HeadroomCaseTruth,
		context?: {
			treeSubdivision?: string | null
			observedRegion?: string | null
			observedPostcode?: string | null
			observedHierarchy?: ReadonlyArray<{ tag: string; name: string; value: string }>
		}
	): boolean | null
}

/**
 * Opens installed `lookup.db` handles lazily to evaluate real `nearbyAddressRecordFound` status.
 */
export function createAddressLayerReachabilityProber(
	lookupDBPathBySubdivision: Readonly<Record<string, string>>
): AddressLayerReachabilityProber {
	const dbCache = new Map<string, DatabaseClient<Record<string, never>>>()

	const getDB = (subdivisionKey: string): DatabaseClient<Record<string, never>> | null => {
		const path = lookupDBPathBySubdivision[subdivisionKey.toUpperCase()]

		if (!path) return null

		let handle = dbCache.get(path)

		if (!handle) {
			handle = new DatabaseClient<Record<string, never>>(path, { readOnly: true })
			dbCache.set(path, handle)
		}

		return handle
	}

	const inferSubdivision = (
		item: CorrectionEvalCase,
		context?: {
			treeSubdivision?: string | null
			observedRegion?: string | null
			observedHierarchy?: ReadonlyArray<{ tag: string; name: string; value: string }>
		}
	): string | null => {
		const cc = item.country.toUpperCase()

		if (lookupDBPathBySubdivision[cc] != null) return cc

		if (context?.treeSubdivision != null) {
			const upperSub = context.treeSubdivision.toUpperCase()

			if (lookupDBPathBySubdivision[upperSub] != null) return upperSub
		}

		const regionCandidates = [
			firstExpectedComponent(item.expectedComponents, "region"),
			context?.observedRegion ?? null,
			...(context?.observedHierarchy?.filter((entry) => entry.tag === "region").flatMap((h) => [h.value, h.name]) ??
				[]),
		]

		for (const raw of regionCandidates) {
			if (!raw) continue

			const prefixed = `${cc}-${raw.trim().toUpperCase()}`

			if (lookupDBPathBySubdivision[prefixed] != null) return prefixed
		}

		return null
	}

	const probeNearbyCoordinate = (
		subdivisionKey: string,
		country: string,
		lat: number,
		lon: number,
		postcode: string | null
	): boolean | null => {
		const db = getDB(subdivisionKey)

		if (!db) return null

		const latDelta = 0.002
		const lonDelta = 0.002 / Math.max(0.2, Math.cos((lat * Math.PI) / 180))

		if (postcode) {
			const pcKey = addressPostcodeKey(country, postcode)

			if (pcKey) {
				const hit = db
					.prepare("SELECT 1 FROM key_postcode WHERE scope = ? AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT 1")
					.get(pcKey, lat - latDelta, lat + latDelta, lon - lonDelta, lon + lonDelta)

				if (hit != null) return true
			}
		}

		const streetHit = db
			.prepare("SELECT 1 FROM street_postcode WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT 1")
			.get(lat - latDelta, lat + latDelta, lon - lonDelta, lon + lonDelta)

		return streetHit != null
	}

	const probeExpectedStreet = (
		subdivisionKey: string,
		country: string,
		components: ExpectedComponents
	): boolean | null => {
		const db = getDB(subdivisionKey)

		if (!db) return null

		const rawStreet = [
			firstExpectedComponent(components, "street_prefix"),
			firstExpectedComponent(components, "street_prefix_particle"),
			firstExpectedComponent(components, "street"),
			firstExpectedComponent(components, "street_suffix"),
		]
			.filter((part): part is string => part != null)
			.join(" ")

		const rawNumber = firstExpectedComponent(components, "house_number")

		if (!rawStreet || !rawNumber) return null

		const locale = streetLocaleForCountry(country)
		const streetKey = normalizeStreetForKeyLocale(rawStreet, locale)
		const numberKey = normalizeHouseNumberForKey(rawNumber, locale)

		if (!streetKey || !numberKey) return null

		const rawPostcode = firstExpectedComponent(components, "postcode")

		if (rawPostcode) {
			const pcKey = addressPostcodeKey(country, rawPostcode)

			if (pcKey) {
				const exact = db
					.prepare("SELECT 1 FROM key_postcode WHERE scope = ? AND street = ? AND number = ? LIMIT 1")
					.get(pcKey, streetKey, numberKey)

				if (exact != null) return true

				const streetOnly = db
					.prepare("SELECT 1 FROM street_postcode WHERE scope = ? AND street = ? LIMIT 1")
					.get(pcKey, streetKey)

				if (streetOnly != null) return true
			}
		}

		const rawLocality =
			firstExpectedComponent(components, "locality") ?? firstExpectedComponent(components, "dependent_locality")

		if (rawLocality) {
			const locKey = normalizeLocalityForKey(rawLocality)

			if (locKey) {
				const exact = db
					.prepare("SELECT 1 FROM key_locality WHERE scope = ? AND street = ? AND number = ? LIMIT 1")
					.get(locKey, streetKey, numberKey)

				if (exact != null) return true

				const streetOnly = db
					.prepare("SELECT 1 FROM street_locality WHERE scope = ? AND street = ? LIMIT 1")
					.get(locKey, streetKey)

				if (streetOnly != null) return true
			}
		}

		const regionExact = db
			.prepare("SELECT 1 FROM key_region WHERE street = ? AND number = ? LIMIT 1")
			.get(streetKey, numberKey)

		return regionExact != null
	}

	return {
		probeCase(item, truth, context) {
			if (!truth.allowedAddressLayerInstalled) return false

			const subdivisionKey = inferSubdivision(item, context)

			if (subdivisionKey == null) return null

			if (truth.truthLat != null && truth.truthLon != null && truth.coordinateToleranceM != null) {
				return probeNearbyCoordinate(
					subdivisionKey,
					item.country,
					truth.truthLat,
					truth.truthLon,
					context?.observedPostcode ?? firstExpectedComponent(item.expectedComponents, "postcode")
				)
			}

			if (
				item.expectedComponents != null &&
				firstExpectedComponent(item.expectedComponents, "street") != null &&
				firstExpectedComponent(item.expectedComponents, "house_number") != null
			) {
				return probeExpectedStreet(subdivisionKey, item.country, item.expectedComponents)
			}

			return null
		},
		[Symbol.dispose]() {
			for (const handle of dbCache.values()) {
				handle[Symbol.dispose]()
			}

			dbCache.clear()
		},
	}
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
	using reachabilityProber = createAddressLayerReachabilityProber(addressIndex.lookupDBPathBySubdivision)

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

		const allowedAddressLayerInstalled = addressIndex.installedAddressCountries.has(item.country.toUpperCase())

		const baseTruth: HeadroomCaseTruth = {
			wofRecord,
			truthLat,
			truthLon,
			truthGeohash10: messy?.geohash10 ?? null,
			coordinateToleranceM,
			expectTier: gauntlet?.expectTier ?? null,
			expectPlaceName: gauntlet?.expectPlaceName ?? null,
			defaultCountry: gauntlet?.defaultCountry ?? null,
			locale: gauntlet?.locale ?? null,
			allowedAddressLayerInstalled,
			nearbyAddressRecordFound: null,
			expectedScopeInCandidateDB: null,
		}

		baseTruth.nearbyAddressRecordFound = reachabilityProber.probeCase(item, baseTruth)

		truthByCaseID.set(item.caseID, baseTruth)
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
