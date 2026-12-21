// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Worker-thread handler for the Stage 6A deterministic baseline and headroom audit.
 *
 * Each worker holds one warm {@linkcode GeocodeSession} and read-only SQLite handles
 * for reachability verification (`candidate.db` and installed address layers).
 */

import { workerUserData } from "@mailwoman/core/scripting/workers"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { candidateQueryKeyFold } from "@mailwoman/resolver-wof-sqlite/candidate/key-fold"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	normalizeHouseNumberForKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { DatabaseClient } from "@mailwoman/sqlite/client"

import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import { classifyHeadroomCase } from "#tools/eval-harness/correction/headroom"
import {
	type HeadroomCaseClassification,
	type HeadroomCaseTruth,
	observeGeocodeResult,
} from "#tools/eval-harness/correction/headroom/types"
import {
	CorrectionCategory,
	type CorrectionEvalCase,
	type ExpectedComponents,
} from "#tools/eval-harness/correction/schema"

/**
 * Static initialization parameters broadcast to every headroom worker thread.
 */
export interface HeadroomWorkerData {
	dataRoot: string
	candidateDBPath: string | null
	lookupDBPathBySubdivision: Record<string, string>
	comparePermissive: boolean
	coordinateToleranceM: number
}

/**
 * One evaluation work item dispatched to a headroom worker thread.
 */
export interface HeadroomWorkItem {
	evalCase: CorrectionEvalCase
	truth: HeadroomCaseTruth
}

const { dataRoot, candidateDBPath, lookupDBPathBySubdivision, comparePermissive, coordinateToleranceM } =
	workerUserData<HeadroomWorkerData>()

const session = await createGeocodeSession(
	createGeocodeSessionOptions({
		dataRoot,
		includeStandardized: true,
		resolverCache: true,
		onProgress: () => {},
	})
)

const candidateDB = candidateDBPath ? new DatabaseClient<CandidateDatabase>(candidateDBPath, { readOnly: true }) : null

const foldCandidateKey = candidateDB ? candidateQueryKeyFold(candidateDB) : (key: string) => key

const countryIDByCode = new Map<string, number>()

if (candidateDB) {
	const codeRows = candidateDB.prepare("SELECT id, code FROM country_codes").all() as Array<{
		id: number
		code: string
	}>

	for (const row of codeRows) {
		countryIDByCode.set(row.code.toUpperCase(), Number(row.id))
	}
}

const lookupDBCache = new Map<string, DatabaseClient<Record<string, never>>>()

function getLookupDB(subdivisionKey: string): DatabaseClient<Record<string, never>> | null {
	const path = lookupDBPathBySubdivision[subdivisionKey.toUpperCase()]

	if (!path) return null

	let handle = lookupDBCache.get(path)

	if (!handle) {
		handle = new DatabaseClient<Record<string, never>>(path, { readOnly: true })
		lookupDBCache.set(path, handle)
	}

	return handle
}

function firstExpected(components: ExpectedComponents | null, key: string): string | null {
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

function resolveLookupSubdivisionKey(country: string, region: string | null): string | null {
	const upperCC = country.toUpperCase()

	if (lookupDBPathBySubdivision[upperCC] != null) return upperCC

	if (upperCC === "US" && region) {
		const cleaned = region.trim().toUpperCase()

		if (/^[A-Z]{2}$/u.test(cleaned) && lookupDBPathBySubdivision[`US-${cleaned}`] != null) {
			return `US-${cleaned}`
		}
	}

	return null
}

const US_STATE_ABBR_BY_NAME: Record<string, string> = {
	alabama: "AL",
	alaska: "AK",
	arizona: "AZ",
	arkansas: "AR",
	california: "CA",
	colorado: "CO",
	connecticut: "CT",
	delaware: "DE",
	"district of columbia": "DC",
	florida: "FL",
	georgia: "GA",
	hawaii: "HI",
	idaho: "ID",
	illinois: "IL",
	indiana: "IN",
	iowa: "IA",
	kansas: "KS",
	kentucky: "KY",
	louisiana: "LA",
	maine: "ME",
	maryland: "MD",
	massachusetts: "MA",
	michigan: "MI",
	minnesota: "MN",
	mississippi: "MS",
	missouri: "MO",
	montana: "MT",
	nebraska: "NE",
	nevada: "NV",
	"new hampshire": "NH",
	"new jersey": "NJ",
	"new mexico": "NM",
	"new york": "NY",
	"north carolina": "NC",
	"north dakota": "ND",
	ohio: "OH",
	oklahoma: "OK",
	oregon: "OR",
	pennsylvania: "PA",
	"rhode island": "RI",
	"south carolina": "SC",
	"south dakota": "SD",
	tennessee: "TN",
	texas: "TX",
	utah: "UT",
	vermont: "VT",
	virginia: "VA",
	washington: "WA",
	"west virginia": "WV",
	wisconsin: "WI",
	wyoming: "WY",
}

function inferSubdivisionForCase(
	evalCase: CorrectionEvalCase,
	observedRegion: string | null,
	observedHierarchy: ReadonlyArray<{ tag: string; name: string; value: string }>
): string | null {
	const cc = evalCase.country.toUpperCase()

	if (lookupDBPathBySubdivision[cc] != null) return cc

	if (cc !== "US") return null

	const candidates = [
		firstExpected(evalCase.expectedComponents, "region"),
		observedRegion,
		...observedHierarchy.filter((h) => h.tag === "region").flatMap((h) => [h.value, h.name]),
	]

	for (const raw of candidates) {
		if (!raw) continue

		const direct = resolveLookupSubdivisionKey("US", raw)

		if (direct) return direct

		const abbr = US_STATE_ABBR_BY_NAME[raw.trim().toLowerCase()]

		if (abbr && lookupDBPathBySubdivision[`US-${abbr}`] != null) {
			return `US-${abbr}`
		}
	}

	return null
}

function probeNearbyCoordinateInAddressLayer(
	subdivisionKey: string,
	country: string,
	lat: number,
	lon: number,
	postcode: string | null
): boolean | null {
	const db = getLookupDB(subdivisionKey)

	if (!db) return null

	// ~220 m bounding box in latitude and longitude.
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

function probeExpectedStreetInAddressLayer(
	subdivisionKey: string,
	country: string,
	components: ExpectedComponents
): boolean | null {
	const db = getLookupDB(subdivisionKey)

	if (!db) return null

	const rawStreet = [
		firstExpected(components, "street_prefix"),
		firstExpected(components, "street_prefix_particle"),
		firstExpected(components, "street"),
		firstExpected(components, "street_suffix"),
	]
		.filter((part): part is string => part != null)
		.join(" ")

	const rawNumber = firstExpected(components, "house_number")

	if (!rawStreet || !rawNumber) return null

	const locale = streetLocaleForCountry(country)
	const streetKey = normalizeStreetForKeyLocale(rawStreet, locale)
	const numberKey = normalizeHouseNumberForKey(rawNumber, locale)

	if (!streetKey || !numberKey) return null

	const rawPostcode = firstExpected(components, "postcode")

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

	const rawLocality = firstExpected(components, "locality") ?? firstExpected(components, "dependent_locality")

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

function probeExpectedScopeInCandidateDB(item: CorrectionEvalCase): boolean | null {
	if (!candidateDB || item.expectedComponents == null) return null

	const country = item.country.toUpperCase()

	const expectedLocality =
		firstExpected(item.expectedComponents, "locality") ?? firstExpected(item.expectedComponents, "dependent_locality")

	const expectedPostcode = firstExpected(item.expectedComponents, "postcode")
	const expectedRegion = firstExpected(item.expectedComponents, "region")

	const probeName = (raw: string | null): boolean => {
		if (!raw) return false

		const rawKey = normalizeLocalityForKey(raw)

		if (!rawKey) return false

		const key = foldCandidateKey(rawKey)
		const countryID = country !== "ZZ" ? countryIDByCode.get(country) : undefined

		if (country !== "ZZ" && countryID == null) return false

		const row =
			countryID != null
				? candidateDB
						.prepare("SELECT 1 FROM candidate WHERE name_key = ? AND country_id = ? LIMIT 1")
						.get(key, countryID)
				: candidateDB.prepare("SELECT 1 FROM candidate WHERE name_key = ? LIMIT 1").get(key)

		return row != null
	}

	if (expectedLocality != null) return probeName(expectedLocality)

	if (expectedPostcode != null) return probeName(expectedPostcode)

	if (expectedRegion != null) return probeName(expectedRegion)

	return null
}

/**
 * Evaluates one correction dev case on the warm deterministic session.
 */
export async function handleItem(work: HeadroomWorkItem): Promise<HeadroomCaseClassification> {
	const { evalCase, truth } = work
	const enrichedTruth: HeadroomCaseTruth = { ...truth }

	const started = performance.now()

	const run = await session.geocode(evalCase.input, {
		includeStandardized: true,
		excludeOSMSources: true,
		allowOSMStandardization: false,
		...(enrichedTruth.defaultCountry ? { defaultCountry: enrichedTruth.defaultCountry } : {}),
	})

	const latencyMs = performance.now() - started
	const obs = observeGeocodeResult(run.result, latencyMs)

	// Enrich live atlas/address-layer reachability for coordinate-truth and missed street/scope rows.
	if (enrichedTruth.allowedAddressLayerInstalled) {
		const subdivisionKey = inferSubdivisionForCase(evalCase, obs.region, obs.hierarchy)

		if (subdivisionKey != null) {
			if (
				enrichedTruth.truthLat != null &&
				enrichedTruth.truthLon != null &&
				enrichedTruth.coordinateToleranceM != null
			) {
				enrichedTruth.nearbyAddressRecordFound = probeNearbyCoordinateInAddressLayer(
					subdivisionKey,
					evalCase.country,
					enrichedTruth.truthLat,
					enrichedTruth.truthLon,
					obs.postcode ?? firstExpected(evalCase.expectedComponents, "postcode")
				)
			} else if (
				evalCase.expectedComponents != null &&
				firstExpected(evalCase.expectedComponents, "street") != null &&
				firstExpected(evalCase.expectedComponents, "house_number") != null &&
				obs.resolution_tier !== "address_point"
			) {
				enrichedTruth.nearbyAddressRecordFound = probeExpectedStreetInAddressLayer(
					subdivisionKey,
					evalCase.country,
					evalCase.expectedComponents
				)
			}
		}
	}

	const initial = classifyHeadroomCase(evalCase, obs, enrichedTruth, {
		enforceNoShareAlike: true,
		coordinateToleranceM,
	})

	let finalClassification = initial

	// If a non-WOF component-scope query missed, check whether its expected locality/postcode exists in candidate.db.
	if (
		initial.groundTruthKind === "components_scope" &&
		initial.outcome === "missing_top_k_candidate" &&
		evalCase.expectedComponents != null
	) {
		enrichedTruth.expectedScopeInCandidateDB = probeExpectedScopeInCandidateDB(evalCase)

		if (enrichedTruth.expectedScopeInCandidateDB === false) {
			finalClassification = classifyHeadroomCase(evalCase, obs, enrichedTruth, {
				enforceNoShareAlike: true,
				coordinateToleranceM,
			})
		}
	}

	// Compare zero-ODbL against permissive (`excludeOSMSources: false`) when requested and relevant.
	if (
		comparePermissive &&
		(finalClassification.outcome !== "pass" ||
			evalCase.source === "messy-streets" ||
			evalCase.category !== CorrectionCategory.Clean)
	) {
		const permStarted = performance.now()

		const permRun = await session.geocode(evalCase.input, {
			includeStandardized: true,
			excludeOSMSources: false,
			allowOSMStandardization: false,
			...(enrichedTruth.defaultCountry ? { defaultCountry: enrichedTruth.defaultCountry } : {}),
		})

		const permObs = observeGeocodeResult(permRun.result, performance.now() - permStarted)

		const permClass = classifyHeadroomCase(evalCase, permObs, enrichedTruth, {
			enforceNoShareAlike: false,
			coordinateToleranceM,
		})

		finalClassification = {
			...finalClassification,
			permissive: {
				lat: permObs.lat,
				lon: permObs.lon,
				countryCode: permObs.countryCode,
				resolution_tier: permObs.resolution_tier,
				coordinateSource: permObs.coordinate_source?.source ?? null,
				topPlaceID: permClass.observedTopPlaceID,
				distanceM: permClass.distanceM,
				outcome: permClass.outcome,
			},
		}
	}

	return finalClassification
}
