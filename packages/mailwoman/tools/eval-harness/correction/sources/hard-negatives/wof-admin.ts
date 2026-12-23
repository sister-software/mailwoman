// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-ODbL WOF administrative hard-negative generator and disjointness verifier.
 *
 * Covers `Hangul`, `Arabic`, `Devanagari`, and `Cyrillic` over upstream `candidate.db`.
 * Generates absent native-script place names and disjoint locality/region conflicts.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { WOF_ID_CEILING } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import {
	AtlasSearchableStatus,
	canonicalCorrectionAddressKey,
	classifyAddressScript,
	CorrectionCategory,
	type CorrectionEvalCase,
	type ExpectedComponents,
	FieldChangeKind,
	foldCorrectionInputText,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"
import { HardNegativeArchetype } from "#tools/eval-harness/correction/sources/hard-negatives/tables"
import { isForeignScriptForCountry } from "#tools/eval-harness/correction/sources/repo"

const WOF_ADMIN_HARD_NEGATIVE_SCRIPTS = ["Hangul", "Arabic", "Devanagari", "Cyrillic"] as const

export type WOFAdminHardNegativeScript = (typeof WOF_ADMIN_HARD_NEGATIVE_SCRIPTS)[number]

/**
 * Result of generating zero-ODbL WOF administrative hard negatives from `candidate.db`.
 */
export interface WOFAdminHardNegativeResult {
	readonly cases: CorrectionEvalCase[]
	readonly countsByScript: Record<string, number>
	readonly countsByKind: {
		nonexistent_place: number
		conflicting_locality_region: number
	}
}

interface WOFAdminScriptSpec {
	readonly script: WOFAdminHardNegativeScript
	readonly keyRanges: ReadonlyArray<readonly [number, number]>
	readonly regionFirst: boolean
	readonly prefixes: readonly string[]
	readonly cores: readonly string[]
	readonly suffixes: readonly string[]
}

interface WOFPlaceCandidate {
	sprID: number
	countryID: number
	countryCode: string
	nameKey: string
	displayName: string
	regionID: number
}

/**
 * Maximum character length accepted for clean native-script WOF place names.
 */
const MAX_WOF_ADMIN_PLACE_NAME_CHARS = 60

/**
 * Maximum synthetic WOF place names probed per region before advancing.
 */
const MAX_SYNTHETIC_WOF_PLACE_ATTEMPTS = 8

const NOISE_PLACE_CHARS_RE = /["<>[\]{}|\\/@#$%^&*+=~`_0-9]/u

const WOF_ADMIN_SCRIPT_SPECS: readonly WOFAdminScriptSpec[] = [
	{
		script: "Hangul",
		keyRanges: [
			[0x11_00, 0x12_00],
			[0xac_00, 0xd7_b0],
		],
		regionFirst: true,
		prefixes: ["푸른", "맑은", "솔빛", "한빛", "새별", "은빛", "들꽃", "노을", "별빛", "산들", "물결", "하늘"],
		cores: ["마루", "나루", "오름", "숲길", "가람", "다온", "여울", "고을"],
		suffixes: ["동", "읍", "면", "리"],
	},
	{
		script: "Arabic",
		keyRanges: [[0x06_00, 0x07_00]],
		regionFirst: false,
		prefixes: ["وادي", "قرية", "تل", "روضة", "بستان", "سهل", "عين", "مرج", "ربوة", "واحة"],
		cores: ["النسيم", "الغمام", "الصنوبر", "المرجان", "الندى", "الزمرد", "الياسمين", "الريحان"],
		suffixes: ["الشرقية", "الغربية", "العليا", "السفلى", "الجديدة", "الشمالية"],
	},
	{
		script: "Devanagari",
		keyRanges: [[0x09_00, 0x09_80]],
		regionFirst: false,
		prefixes: ["नील", "स्वर्ण", "मेघ", "चंदन", "पल्लव", "किरण", "सरिता", "मलय", "अरुण", "कुसुम"],
		cores: ["वन", "गिरि", "कुंज", "सरोवर", "शिखर", "तरंग", "उद्यान", "प्रभात"],
		suffixes: ["नगर", "पुर", "ग्राम", "पल्ली", "गंज", "विहार"],
	},
	{
		script: "Cyrillic",
		keyRanges: [[0x04_00, 0x05_00]],
		regionFirst: false,
		prefixes: ["Светло", "Ясно", "Сосново", "Березо", "Злато", "Тихо", "Кедро", "Луго", "Речно", "Дубрав"],
		cores: ["гор", "дол", "бор", "пол", "реч", "вод", "лес", "озер"],
		suffixes: ["ск", "град", "поль", "вка", "цы", "во"],
	},
]

function buildSyntheticWOFPlaceName(spec: WOFAdminScriptSpec, index: number): string {
	const p = spec.prefixes[index % spec.prefixes.length]!
	const c = spec.cores[Math.floor(index / spec.prefixes.length) % spec.cores.length]!
	const s = spec.suffixes[Math.floor(index / (spec.prefixes.length * spec.cores.length)) % spec.suffixes.length]!

	if (spec.script === "Arabic") {
		return `${p} ${c} ${s}`
	}

	return `${p}${c}${s}`
}

function isCleanNativeWOFName(name: string, targetScript: string): boolean {
	const trimmed = name.trim()

	if (trimmed.length < 2 || trimmed.length > MAX_WOF_ADMIN_PLACE_NAME_CHARS) return false

	if (NOISE_PLACE_CHARS_RE.test(trimmed)) return false

	return classifyAddressScript(trimmed) === targetScript
}

function isPlaceNameAbsentInCandidateDB(candidateDB: DatabaseClient<Record<string, never>>, name: string): boolean {
	const variants = new Set<string>([
		name.trim(),
		name.trim().normalize("NFC"),
		name.trim().normalize("NFD"),
		foldKeyText(name),
		normalizeLocalityForKey(name),
		normalizeLocalityForKey(name).normalize("NFD"),
	])

	for (const key of variants) {
		if (!key.length) continue

		const hit = candidateDB.prepare("SELECT 1 FROM candidate WHERE name_key = ? LIMIT 1").get(key)

		if (hit != null) return false
	}

	return true
}

function isLocalityRegionDisjointInWOF(
	candidateDB: DatabaseClient<Record<string, never>>,
	localityNameKey: string,
	countryID: number,
	targetRegionSprID: number
): boolean {
	const matchingLocs = candidateDB
		.prepare(
			"SELECT spr_id, region_id FROM candidate " +
				"WHERE country_id = ? AND name_key = ? AND spr_id > 0 AND spr_id < ? LIMIT 50"
		)
		.all(countryID, localityNameKey, WOF_ID_CEILING) as Array<{ spr_id: number; region_id: number }>

	for (const row of matchingLocs) {
		const sprID = Number(row.spr_id)

		if (sprID === targetRegionSprID || Number(row.region_id) === targetRegionSprID) {
			return false
		}

		const ancestorHit = candidateDB
			.prepare("SELECT 1 FROM candidate_ancestor WHERE spr_id = ? AND parent_spr_id = ? LIMIT 1")
			.get(sprID, targetRegionSprID)

		if (ancestorHit != null) return false
	}

	return true
}

/**
 * Verifies that a postcode and locality do not share a WOF containment relationship in `candidate.db`.
 */
export function verifyPostcodeLocalityDisjointInWOF(
	candidateDB: DatabaseClient<Record<string, never>> | null,
	countryIDByCode: ReadonlyMap<string, number>,
	country: string,
	postcode: string,
	locality: string
): boolean {
	if (candidateDB == null) return true

	const countryID = countryIDByCode.get(country.toUpperCase())

	if (countryID == null) return true

	const postcodeKeys = [
		addressPostcodeKey(country, postcode),
		foldKeyText(postcode).replaceAll(" ", ""),
		postcode.trim().toLowerCase(),
	].filter((key): key is string => Boolean(key && key.length > 0))

	const localityKey = normalizeLocalityForKey(locality) || foldKeyText(locality)

	if (!postcodeKeys.length || !localityKey.length) return true

	const localityRows = candidateDB
		.prepare(
			"SELECT c.spr_id FROM candidate c " +
				"JOIN placetype_codes pc ON pc.id = c.placetype_id " +
				"WHERE c.country_id = ? AND c.name_key = ? " +
				"AND c.spr_id > 0 AND c.spr_id < ? " +
				"AND pc.placetype IN ('locality', 'localadmin', 'borough', 'neighbourhood') LIMIT 25"
		)
		.all(countryID, localityKey, WOF_ID_CEILING) as Array<{ spr_id: number }>

	if (!localityRows.length) return true

	const localityIDs = new Set(localityRows.map((row) => Number(row.spr_id)))

	for (const pcKey of new Set(postcodeKeys)) {
		const pcRows = candidateDB
			.prepare(
				"SELECT c.spr_id FROM candidate c " +
					"JOIN placetype_codes pc ON pc.id = c.placetype_id " +
					"WHERE c.country_id = ? AND c.name_key = ? " +
					"AND c.spr_id > 0 AND c.spr_id < ? " +
					"AND pc.placetype = 'postalcode' LIMIT 25"
			)
			.all(countryID, pcKey, WOF_ID_CEILING) as Array<{ spr_id: number }>

		for (const pcRow of pcRows) {
			const pcSprID = Number(pcRow.spr_id)

			if (localityIDs.has(pcSprID)) return false

			const ancestors = candidateDB
				.prepare("SELECT parent_spr_id FROM candidate_ancestor WHERE spr_id = ?")
				.all(pcSprID) as Array<{ parent_spr_id: number }>

			for (const anc of ancestors) {
				if (localityIDs.has(Number(anc.parent_spr_id))) return false
			}

			for (const locID of localityIDs) {
				const reverse = candidateDB
					.prepare("SELECT 1 FROM candidate_ancestor WHERE spr_id = ? AND parent_spr_id = ? LIMIT 1")
					.get(locID, pcSprID)

				if (reverse != null) return false
			}
		}
	}

	return true
}

function queryPlacesForSpec(
	candidateDB: DatabaseClient<Record<string, never>>,
	spec: WOFAdminScriptSpec,
	placetype: "region" | "locality",
	limit: number,
	seed: string
): WOFPlaceCandidate[] {
	const byID = new Map<number, WOFPlaceCandidate>()

	for (const [startCode, endCode] of spec.keyRanges) {
		const startChar = String.fromCodePoint(startCode)
		const endChar = String.fromCodePoint(endCode)

		const rows = candidateDB
			.prepare(
				"SELECT c.spr_id, c.country_id, c.region_id, c.name_key, c.name, cc.code AS country_code " +
					"FROM candidate c " +
					"JOIN country_codes cc ON cc.id = c.country_id " +
					"JOIN placetype_codes pc ON pc.id = c.placetype_id " +
					"WHERE c.name_key >= ? AND c.name_key < ? " +
					"AND c.spr_id > 0 AND c.spr_id < ? " +
					"AND pc.placetype = ? " +
					"AND (c.name_kind IN ('preferred', 'variant') OR c.name_kind IS NULL) " +
					"LIMIT ?"
			)
			.all(startChar, endChar, WOF_ID_CEILING, placetype, limit) as Array<{
			spr_id: number
			country_id: number
			region_id: number
			name_key: string
			name: string | null
			country_code: string
		}>

		for (const row of rows) {
			const sprID = Number(row.spr_id)

			if (byID.has(sprID)) continue

			const countryCode = String(row.country_code ?? "")
				.trim()
				.toUpperCase()

			if (!/^[A-Z]{2}$/u.test(countryCode) || countryCode === "ZZ") continue

			if (isForeignScriptForCountry(countryCode, spec.script)) continue

			const rawName = typeof row.name === "string" ? row.name.trim() : ""

			const nfcKey = String(row.name_key ?? "")
				.normalize("NFC")
				.trim()

			const displayName = isCleanNativeWOFName(rawName, spec.script)
				? rawName
				: isCleanNativeWOFName(nfcKey, spec.script)
					? nfcKey
					: null

			if (displayName == null) continue

			byID.set(sprID, {
				sprID,
				countryID: Number(row.country_id),
				countryCode,
				nameKey: String(row.name_key ?? ""),
				displayName,
				regionID: Number(row.region_id),
			})
		}
	}

	return [...byID.values()]
		.map((entry) => ({
			entry,
			order: sha256Hex(`${seed}|${spec.script}|${placetype}|${entry.sprID}`),
		}))
		.toSorted((left, right) => left.order.localeCompare(right.order))
		.map((item) => item.entry)
}

/**
 * Generates zero-ODbL WOF administrative hard negatives for non-register scripts from `candidate.db`.
 *
 * Emits non-existent native-script place names verified absent from `candidate.db`
 * and real locality/region conflicts verified disjoint in `candidate_ancestor`.
 */
export async function loadWOFAdminHardNegatives(
	options: {
		dataRoot?: PathBuilderLike
		candidateDBPath?: PathBuilderLike
		targetPerScript?: number
		scripts?: readonly WOFAdminHardNegativeScript[]
		seed?: string
		excludeFoldedTexts?: ReadonlySet<string>
		excludeAddressKeys?: ReadonlySet<string>
	} = {}
): Promise<WOFAdminHardNegativeResult> {
	const dataRoot = PathBuilder.from(options.dataRoot ?? dataRootPath())
	const candidateDBPath = PathBuilder.from(options.candidateDBPath ?? wofDatabaseRoot(dataRoot)("candidate.db"))
	const targetPerScript = options.targetPerScript ?? 120
	const allowedScripts = new Set<string>(options.scripts ?? WOF_ADMIN_HARD_NEGATIVE_SCRIPTS)
	const seed = options.seed ?? "correction-wof-admin-hard-negatives-v21-2026-12-23"

	const countsByScript: Record<string, number> = {}

	const countsByKind = {
		nonexistent_place: 0,
		conflicting_locality_region: 0,
	}

	if (!(await pathExists(candidateDBPath)) || targetPerScript <= 0) {
		return { cases: [], countsByScript, countsByKind }
	}

	using candidateDB = new DatabaseClient<Record<string, never>>(candidateDBPath, { readOnly: true })

	const cases: CorrectionEvalCase[] = []
	const seenFolded = new Set<string>(options.excludeFoldedTexts)
	const seenAddressKeys = new Set<string>(options.excludeAddressKeys)

	const pushWOFAdminCase = (params: {
		spec: WOFAdminScriptSpec
		kind: "nonexistent_place" | "conflicting_locality_region"
		archetype: HardNegativeArchetype
		country: string
		locality: string
		region: string
		evidence: string
	}): boolean => {
		const input = params.spec.regionFirst
			? `${params.region} ${params.locality}`
			: `${params.locality}, ${params.region}`

		if (classifyAddressScript(input) !== params.spec.script) return false

		const folded = foldCorrectionInputText(input)

		if (!folded.length || seenFolded.has(folded)) return false

		const expectedComponents: ExpectedComponents = {
			locality: params.locality,
			region: params.region,
		}

		const addressKey = canonicalCorrectionAddressKey({
			country: params.country,
			components: expectedComponents,
		})

		if (addressKey == null || seenAddressKeys.has(addressKey)) return false

		seenFolded.add(folded)
		seenAddressKeys.add(addressKey)

		const digest = sha256Hex(`${params.kind}|${params.spec.script}|${params.country}|${addressKey}`).slice(0, 12)
		const caseID = `verified-absent:wof-admin:${params.kind}:${params.spec.script.toLowerCase()}:${digest}`

		cases.push({
			caseID,
			source: "verified-absent-from-register",
			input,
			country: params.country,
			script: params.spec.script,
			category: CorrectionCategory.AbsentFromRegister,
			entityGroupID: `absent:wof-admin:${params.kind}:${params.spec.script.toLowerCase()}:${digest}`,
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [],
			expectAbstain: true,
			acceptableFieldChanges: [{ field: "record", from: input, to: null, kind: FieldChangeKind.Abstain }],
			expectedComponents,
			addressKey,
			atlas_searchable: AtlasSearchableStatus.Absent,
			atlasEvidence: params.evidence,
			trainingExposure: TrainingExposureStatus.Unseen,
			trainingExposureEvidence: "constructed_wof_admin_hard_negative_v21",
			pinnedSplit: null,
			notes: `archetype=${params.archetype}; wof_admin=${params.kind}; script=${params.spec.script}`,
		})

		countsByScript[params.spec.script] = (countsByScript[params.spec.script] ?? 0) + 1
		countsByKind[params.kind] += 1

		return true
	}

	for (const spec of WOF_ADMIN_SCRIPT_SPECS) {
		if (!allowedScripts.has(spec.script)) continue

		countsByScript[spec.script] = 0

		const halfQuota = Math.ceil(targetPerScript / 2)
		const rawLimit = Math.max(targetPerScript * 6, 400)
		const regions = queryPlacesForSpec(candidateDB, spec, "region", rawLimit, seed)
		const localities = queryPlacesForSpec(candidateDB, spec, "locality", rawLimit, seed)

		if (!regions.length) continue

		// Non-existent native-script place names verified absent from candidate.db.
		let synthIndex = 0
		let emittedNonexistent = 0

		for (let i = 0; i < Math.max(regions.length, halfQuota * 2) && emittedNonexistent < halfQuota; i++) {
			const region = regions[i % regions.length]!

			for (let attempt = 0; attempt < MAX_SYNTHETIC_WOF_PLACE_ATTEMPTS; attempt++) {
				const syntheticPlace = buildSyntheticWOFPlaceName(spec, synthIndex++)

				if (!isPlaceNameAbsentInCandidateDB(candidateDB, syntheticPlace)) continue

				if (
					pushWOFAdminCase({
						spec,
						kind: "nonexistent_place",
						archetype: HardNegativeArchetype.AbsentStreetInPostcode,
						country: region.countryCode,
						locality: syntheticPlace,
						region: region.displayName,
						evidence: `verified_absent:wof:candidate.db:nonexistent_place:region=${region.sprID}`,
					})
				) {
					emittedNonexistent += 1
				}

				break
			}
		}

		// Real locality paired with a non-ancestor same-country region verified disjoint in candidate_ancestor.
		const regionsByCountry = new Map<number, WOFPlaceCandidate[]>()

		for (const region of regions) {
			const bucket = regionsByCountry.get(region.countryID)

			if (bucket != null) {
				bucket.push(region)
			} else {
				regionsByCountry.set(region.countryID, [region])
			}
		}

		let emittedConflicts = 0

		for (let i = 0; i < localities.length && emittedConflicts < targetPerScript - emittedNonexistent; i++) {
			const locality = localities[i]!
			const countryRegions = regionsByCountry.get(locality.countryID)

			if (!countryRegions || countryRegions.length < 2) continue

			for (let offset = 0; offset < Math.min(countryRegions.length, 10); offset++) {
				const candidateRegion = countryRegions[(i * 5 + offset * 3) % countryRegions.length]!

				if (candidateRegion.displayName === locality.displayName) continue

				if (!isLocalityRegionDisjointInWOF(candidateDB, locality.nameKey, locality.countryID, candidateRegion.sprID)) {
					continue
				}

				if (
					pushWOFAdminCase({
						spec,
						kind: "conflicting_locality_region",
						archetype: HardNegativeArchetype.ConflictingPostcodeCity,
						country: locality.countryCode,
						locality: locality.displayName,
						region: candidateRegion.displayName,
						evidence: `verified_absent:wof:candidate.db:conflicting_locality_region:loc=${locality.sprID}:reg=${candidateRegion.sprID}`,
					})
				) {
					emittedConflicts += 1
				}

				break
			}
		}
	}

	cases.sort((left, right) => left.caseID.localeCompare(right.caseID))

	return { cases, countsByScript, countsByKind }
}
