// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic generator of verifiable hard-negative addresses strictly backed by
 * installed zero-ODbL keyed address layers and upstream Who's On First `candidate.db`.
 *
 * Produces all five evaluation archetypes across installed countries and scripts:
 * 1. Non-existent house numbers on real streets (`absent_house_number`).
 * 2. Plausible non-existent street or place names in real scopes (`absent_street_in_postcode`).
 * 3. Cross-city mismatched street and locality/postcode pairs (`cross_city_mismatch`).
 * 4. Omitted thoroughfare classes over scopes with competing street types (`omitted_thoroughfare_class`).
 * 5. Same-country locality and postcode or region conflicts (`conflicting_postcode_city`).
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { databaseRootPath, dataRootPath } from "@mailwoman/core/data-root"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { mulberry32 } from "@mailwoman/core/math/random"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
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
import {
	type AddressLayerDBHandle,
	discoverAddressLayerHandles,
	findCompetingThoroughfareScopes,
	findMaxNumericHouseNumber,
	sampleSeedStreets,
	type SeedStreetRecord,
	verifyHouseNumberAbsent,
	verifyPostcodeLocalityDisjointInLookup,
	verifyStreetAbsentInScope,
} from "#tools/eval-harness/correction/sources/hard-negatives/address-layer"
import {
	buildSyntheticStreetName,
	displayBareStreetCore,
	HardNegativeArchetype,
	renderHardNegativeAddress,
} from "#tools/eval-harness/correction/sources/hard-negatives/tables"
import {
	loadWOFAdminHardNegatives,
	verifyPostcodeLocalityDisjointInWOF,
} from "#tools/eval-harness/correction/sources/hard-negatives/wof-admin"
import type { LoadedSourceSummary } from "#tools/eval-harness/correction/sources/repo"

/**
 * Default total number of independent hard-negative cases generated for correction splits.
 *
 * At 25% confirmation split share, 2,600 clusters place ~650 verifiable hard negatives in `confirm.jsonl`.
 */
export const DEFAULT_HARD_NEGATIVE_TARGET_COUNT = 2600

interface PushHardNegativeParams {
	archetype: HardNegativeArchetype
	country: string
	regionKey: string
	houseNumber: string
	street: string
	locality: string
	region: string | null
	postcode: string
	evidence: string
	category?: CorrectionCategory
	expectAbstain?: boolean
	atlasSearchable?: AtlasSearchableStatus
	notesSuffix?: string
}

interface GeneratorSharedContext {
	readonly regionKeys: readonly string[]
	readonly handleByRegion: ReadonlyMap<string, AddressLayerDBHandle>
	readonly seedsByHandle: ReadonlyMap<string, readonly SeedStreetRecord[]>
	readonly seedsByCountry: ReadonlyMap<string, readonly SeedStreetRecord[]>
	readonly localitiesByCountryPostcode: ReadonlyMap<string, ReadonlySet<string>>
	readonly countsByArchetype: Record<HardNegativeArchetype, number>
	readonly perArchetypeQuota: number
	readonly rand: () => number
	readonly candidateDB: DatabaseClient<Record<string, never>> | null
	readonly countryIDByCode: ReadonlyMap<string, number>
	readonly pushHardNegative: (params: PushHardNegativeParams) => boolean
}

/**
 * Maximum candidate house numbers probed per street before moving on.
 */
const MAX_ABSENT_HOUSE_NUMBER_ATTEMPTS = 5

/**
 * Maximum synthetic street names probed per postcode before moving on.
 */
const MAX_SYNTHETIC_STREET_ATTEMPTS = 6

function seedToUint32(seed: string): number {
	return Number.parseInt(sha256Hex(seed).slice(0, 8), 16) >>> 0
}

function generateAbsentHouseNumberCases(ctx: GeneratorSharedContext): void {
	for (const regionKey of ctx.regionKeys) {
		if (ctx.countsByArchetype.absent_house_number >= ctx.perArchetypeQuota) break

		const handle = ctx.handleByRegion.get(regionKey)!
		const seeds = ctx.seedsByHandle.get(regionKey)!
		const regionCap = Math.ceil(ctx.perArchetypeQuota / ctx.regionKeys.length) + 15
		let producedInRegion = 0

		using lookupDB = new DatabaseClient<Record<string, never>>(handle.lookupPath, { readOnly: true })

		for (const item of seeds) {
			if (ctx.countsByArchetype.absent_house_number >= ctx.perArchetypeQuota || producedInRegion >= regionCap) break

			const maxNum = findMaxNumericHouseNumber(lookupDB, item.postcodeScope, item.streetKey)
			const baseNum = Math.max(maxNum + 5400, 14_800)

			for (let attempt = 0; attempt < MAX_ABSENT_HOUSE_NUMBER_ATTEMPTS; attempt++) {
				const candidateNum = String(baseNum + Math.floor(ctx.rand() * 3900) + attempt * 137)

				if (verifyHouseNumberAbsent(lookupDB, item.postcodeScope, item.localityScope, item.streetKey, candidateNum)) {
					if (
						ctx.pushHardNegative({
							archetype: HardNegativeArchetype.AbsentHouseNumber,
							country: item.country,
							regionKey,
							houseNumber: candidateNum,
							street: item.streetRaw,
							locality: item.locality,
							region: item.subdivision,
							postcode: item.postcode,
							evidence: `verified_absent:addresses:${regionKey}:key_postcode+key_locality+key_region`,
						})
					) {
						producedInRegion += 1
					}

					break
				}
			}
		}
	}
}

function generateAbsentStreetCases(ctx: GeneratorSharedContext): void {
	let synthStreetIndex = 0

	const isKnownWOFPlace = (streetKey: string): boolean => {
		if (ctx.candidateDB == null) return false

		const hit = ctx.candidateDB.prepare("SELECT 1 FROM candidate WHERE name_key = ? LIMIT 1").get(streetKey)

		return hit != null
	}

	for (const regionKey of ctx.regionKeys) {
		if (ctx.countsByArchetype.absent_street_in_postcode >= ctx.perArchetypeQuota) break

		const handle = ctx.handleByRegion.get(regionKey)!
		const seeds = ctx.seedsByHandle.get(regionKey)!
		const regionCap = Math.ceil(ctx.perArchetypeQuota / ctx.regionKeys.length) + 15
		let producedInRegion = 0

		using lookupDB = new DatabaseClient<Record<string, never>>(handle.lookupPath, { readOnly: true })

		for (const item of seeds) {
			if (ctx.countsByArchetype.absent_street_in_postcode >= ctx.perArchetypeQuota || producedInRegion >= regionCap) {
				break
			}

			for (let attempt = 0; attempt < MAX_SYNTHETIC_STREET_ATTEMPTS; attempt++) {
				const syntheticStreet = buildSyntheticStreetName(item.country, synthStreetIndex++)
				const synthKey = foldKeyText(syntheticStreet)

				if (isKnownWOFPlace(synthKey)) continue

				if (verifyStreetAbsentInScope(lookupDB, item.postcodeScope, item.localityScope, synthKey)) {
					const houseNumber = String(110 + Math.floor(ctx.rand() * 880))

					if (
						ctx.pushHardNegative({
							archetype: HardNegativeArchetype.AbsentStreetInPostcode,
							country: item.country,
							regionKey,
							houseNumber,
							street: syntheticStreet,
							locality: item.locality,
							region: item.subdivision,
							postcode: item.postcode,
							evidence: `verified_absent:addresses:${regionKey}:street_postcode+street_locality+candidate_db`,
						})
					) {
						producedInRegion += 1
					}

					break
				}
			}
		}
	}
}

function generateCrossCityMismatchCases(ctx: GeneratorSharedContext): void {
	for (const regionKey of ctx.regionKeys) {
		if (ctx.countsByArchetype.cross_city_mismatch >= ctx.perArchetypeQuota) break

		const handle = ctx.handleByRegion.get(regionKey)!
		const targetSeeds = ctx.seedsByHandle.get(regionKey)!
		const sameCountryPool = ctx.seedsByCountry.get(handle.country) ?? []

		const donorPool = sameCountryPool.filter(
			(donor) => donor.regionKey !== regionKey || donor.postcodeScope !== targetSeeds[0]?.postcodeScope
		)

		if (!donorPool.length) continue

		const regionCap = Math.ceil(ctx.perArchetypeQuota / ctx.regionKeys.length) + 15
		let producedInRegion = 0

		using lookupDB = new DatabaseClient<Record<string, never>>(handle.lookupPath, { readOnly: true })

		for (let i = 0; i < targetSeeds.length; i++) {
			if (ctx.countsByArchetype.cross_city_mismatch >= ctx.perArchetypeQuota || producedInRegion >= regionCap) break

			const target = targetSeeds[i]!

			for (let offset = 0; offset < Math.min(8, donorPool.length); offset++) {
				const donor = donorPool[(i * 7 + offset * 13) % donorPool.length]!

				if (
					donor.postcodeScope === target.postcodeScope ||
					donor.localityScope === target.localityScope ||
					donor.streetKey === target.streetKey
				) {
					continue
				}

				if (donor.regionKey === target.regionKey && donor.postcode.slice(0, 2) === target.postcode.slice(0, 2)) {
					continue
				}

				if (verifyStreetAbsentInScope(lookupDB, target.postcodeScope, target.localityScope, donor.streetKey)) {
					if (
						ctx.pushHardNegative({
							archetype: HardNegativeArchetype.CrossCityMismatch,
							country: target.country,
							regionKey,
							houseNumber: donor.sampleNumber,
							street: donor.streetRaw,
							locality: target.locality,
							region: target.subdivision,
							postcode: target.postcode,
							evidence: `verified_absent:addresses:${regionKey}:cross_city_from_${donor.regionKey}_${donor.postcodeScope}`,
						})
					) {
						producedInRegion += 1
					}

					break
				}
			}
		}
	}
}

function generateOmittedThoroughfareCases(ctx: GeneratorSharedContext): void {
	for (const regionKey of ctx.regionKeys) {
		if (ctx.countsByArchetype.omitted_thoroughfare_class >= ctx.perArchetypeQuota) break

		const handle = ctx.handleByRegion.get(regionKey)!
		const seeds = ctx.seedsByHandle.get(regionKey)!
		const regionCap = Math.ceil(ctx.perArchetypeQuota / ctx.regionKeys.length) + 15
		let producedInRegion = 0

		using lookupDB = new DatabaseClient<Record<string, never>>(handle.lookupPath, { readOnly: true })

		const competing = findCompetingThoroughfareScopes(lookupDB, handle.country, seeds, regionCap * 2)

		for (const item of competing) {
			if (ctx.countsByArchetype.omitted_thoroughfare_class >= ctx.perArchetypeQuota || producedInRegion >= regionCap) {
				break
			}

			const bareCore = displayBareStreetCore(item.core, handle.country)

			if (!bareCore.length) continue

			if (
				ctx.pushHardNegative({
					archetype: HardNegativeArchetype.OmittedThoroughfareClass,
					country: handle.country,
					regionKey,
					houseNumber: item.sampleNumber,
					street: bareCore,
					locality: item.seed.locality,
					region: item.seed.subdivision,
					postcode: item.seed.postcode,
					category: CorrectionCategory.Ambiguous,
					expectAbstain: false,
					atlasSearchable: AtlasSearchableStatus.Searchable,
					evidence: `omitted_thoroughfare_class:addresses:${regionKey}:${item.scopeKind}=${item.scope}:classes=${item.classes.join("+")}`,
					notesSuffix: `scope=${item.scopeKind}; competing_classes=${item.classes.join(",")}`,
				})
			) {
				producedInRegion += 1
			}
		}
	}
}

function generateConflictingPostcodeCityCases(ctx: GeneratorSharedContext): void {
	for (const regionKey of ctx.regionKeys) {
		if (ctx.countsByArchetype.conflicting_postcode_city >= ctx.perArchetypeQuota) break

		const handle = ctx.handleByRegion.get(regionKey)!
		const targetSeeds = ctx.seedsByHandle.get(regionKey)!
		const sameCountryPool = ctx.seedsByCountry.get(handle.country) ?? []

		if (sameCountryPool.length < 2) continue

		const regionCap = Math.ceil(ctx.perArchetypeQuota / ctx.regionKeys.length) + 15
		let producedInRegion = 0

		using lookupDB = new DatabaseClient<Record<string, never>>(handle.lookupPath, { readOnly: true })

		const seenLocalities = new Set<string>()

		for (let i = 0; i < targetSeeds.length; i++) {
			if (ctx.countsByArchetype.conflicting_postcode_city >= ctx.perArchetypeQuota || producedInRegion >= regionCap) {
				break
			}

			const target = targetSeeds[i]!

			if (seenLocalities.has(target.localityScope)) continue

			for (let offset = 0; offset < Math.min(12, sameCountryPool.length); offset++) {
				const donor = sameCountryPool[(i * 11 + offset * 5 + 1) % sameCountryPool.length]!

				if (donor.postcodeScope === target.postcodeScope || donor.localityScope === target.localityScope) {
					continue
				}

				if (ctx.localitiesByCountryPostcode.get(`${donor.country}|${donor.postcodeScope}`)?.has(target.localityScope)) {
					continue
				}

				if (!verifyPostcodeLocalityDisjointInLookup(lookupDB, donor.postcodeScope, target.localityScope)) {
					continue
				}

				if (
					!verifyPostcodeLocalityDisjointInWOF(
						ctx.candidateDB,
						ctx.countryIDByCode,
						target.country,
						donor.postcode,
						target.locality
					)
				) {
					continue
				}

				if (
					ctx.pushHardNegative({
						archetype: HardNegativeArchetype.ConflictingPostcodeCity,
						country: target.country,
						regionKey,
						houseNumber: "",
						street: "",
						locality: target.locality,
						region: target.subdivision,
						postcode: donor.postcode,
						category: CorrectionCategory.AbsentFromRegister,
						expectAbstain: true,
						atlasSearchable: AtlasSearchableStatus.Absent,
						evidence: `verified_absent:addresses:${regionKey}:conflicting_postcode_${donor.postcodeScope}_locality_${target.localityScope}`,
						notesSuffix: `donor_region=${donor.regionKey}; donor_locality=${donor.locality}`,
					})
				) {
					seenLocalities.add(target.localityScope)
					producedInRegion += 1
				}

				break
			}
		}
	}
}

/**
 * Generates deterministic, live-verified hard-negative evaluation cases across all five archetypes.
 *
 * Includes non-register WOF administrative hard negatives when `candidate.db` is available.
 */
export async function loadVerifiedAbsentHardNegatives(
	options: {
		dataRoot?: PathBuilderLike
		targetCount?: number
		seed?: string
		excludeFoldedTexts?: ReadonlySet<string>
		excludeAddressKeys?: ReadonlySet<string>
		includeWOFAdminHardNegatives?: boolean
		wofAdminTargetPerScript?: number
	} = {}
): Promise<{
	cases: CorrectionEvalCase[]
	summary: LoadedSourceSummary
	countsByArchetype: Record<HardNegativeArchetype, number>
	wofAdminCountsByScript: Record<string, number>
}> {
	const dataRoot = PathBuilder.from(options.dataRoot ?? dataRootPath())
	const targetCount = options.targetCount ?? DEFAULT_HARD_NEGATIVE_TARGET_COUNT
	const seed = options.seed ?? "correction-hard-negatives-v2-2026-12-22"

	const countsByArchetype: Record<HardNegativeArchetype, number> = {
		absent_house_number: 0,
		absent_street_in_postcode: 0,
		cross_city_mismatch: 0,
		omitted_thoroughfare_class: 0,
		conflicting_postcode_city: 0,
	}

	const indexPath = databaseRootPath(dataRoot)("addresses", "index.json")
	const handles = await discoverAddressLayerHandles(dataRoot)
	const candidateDBPath = wofDatabaseRoot(dataRoot)("candidate.db")
	const hasCandidateDB = await pathExists(candidateDBPath)
	const shouldRunWOFAdmin = options.includeWOFAdminHardNegatives !== false && hasCandidateDB

	if (!handles.length && !shouldRunWOFAdmin) {
		return {
			cases: [],
			summary: {
				source: "verified-absent-from-register",
				path: indexPath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			},
			countsByArchetype,
			wofAdminCountsByScript: {},
		}
	}

	using candidateDB = hasCandidateDB
		? new DatabaseClient<Record<string, never>>(candidateDBPath, { readOnly: true })
		: null

	const countryIDByCode = new Map<string, number>()

	if (candidateDB != null) {
		const codeRows = candidateDB.prepare("SELECT id, code FROM country_codes").all() as Array<{
			id: number
			code: string
		}>

		for (const row of codeRows) {
			countryIDByCode.set(String(row.code ?? "").toUpperCase(), Number(row.id))
		}
	}

	const perHandleSeeds = handles.length ? Math.max(80, Math.ceil((targetCount * 1.4) / handles.length)) : 0
	const seedsByHandle = new Map<string, SeedStreetRecord[]>()
	const seedsByCountry = new Map<string, SeedStreetRecord[]>()
	const localitiesByCountryPostcode = new Map<string, Set<string>>()

	for (const handle of handles) {
		const sampled = sampleSeedStreets(handle, perHandleSeeds)

		if (!sampled.length) continue

		seedsByHandle.set(handle.regionKey, sampled)

		for (const item of sampled) {
			const countryList = seedsByCountry.get(item.country)

			if (countryList != null) {
				countryList.push(item)
			} else {
				seedsByCountry.set(item.country, [item])
			}

			const pcKey = `${item.country}|${item.postcodeScope}`
			const locSet = localitiesByCountryPostcode.get(pcKey)

			if (locSet != null) {
				locSet.add(item.localityScope)
			} else {
				localitiesByCountryPostcode.set(pcKey, new Set([item.localityScope]))
			}
		}
	}

	const cases: CorrectionEvalCase[] = []
	const seenFolded = new Set<string>(options.excludeFoldedTexts)
	const seenAddressKeys = new Set<string>(options.excludeAddressKeys)
	const seenStreetClusters = new Set<string>()

	const pushHardNegative = (params: PushHardNegativeParams): boolean => {
		const input = renderHardNegativeAddress({
			country: params.country,
			houseNumber: params.houseNumber,
			street: params.street,
			locality: params.locality,
			region: params.region,
			postcode: params.postcode,
		})

		const folded = foldCorrectionInputText(input)

		if (!folded.length || seenFolded.has(folded)) return false

		const expectedComponents: ExpectedComponents = {
			...(params.houseNumber.length ? { house_number: params.houseNumber } : {}),
			...(params.street.length ? { street: params.street } : {}),
			locality: params.locality,
			...(params.region ? { region: params.region } : {}),
			postcode: params.postcode,
		}

		const addressKey = canonicalCorrectionAddressKey({
			country: params.country,
			components: expectedComponents,
		})

		if (addressKey == null || seenAddressKeys.has(addressKey)) return false

		const clusterSubject = params.street.length ? foldKeyText(params.street) : foldKeyText(params.locality)

		const streetClusterKey = `absent-street:${params.archetype}:${params.country.toLowerCase()}:${foldKeyText(params.postcode)}:${clusterSubject}`

		if (seenStreetClusters.has(streetClusterKey)) return false

		seenFolded.add(folded)
		seenAddressKeys.add(addressKey)
		seenStreetClusters.add(streetClusterKey)

		const category = params.category ?? CorrectionCategory.AbsentFromRegister
		const expectAbstain = params.expectAbstain ?? true
		const atlasSearchable = params.atlasSearchable ?? AtlasSearchableStatus.Absent
		const digest = sha256Hex(`${params.archetype}|${params.country}|${addressKey}`).slice(0, 12)
		const caseID = `verified-absent:${params.archetype}:${params.country.toLowerCase()}:${digest}`

		cases.push({
			caseID,
			source: "verified-absent-from-register",
			input,
			country: params.country,
			script: classifyAddressScript(input),
			category,
			entityGroupID: `absent:${params.archetype}:${params.country.toLowerCase()}:${digest}`,
			linkedAliasGroupIDs: [streetClusterKey],
			acceptableRecordIDs: [],
			expectAbstain,
			acceptableFieldChanges: expectAbstain
				? [{ field: "record", from: input, to: null, kind: FieldChangeKind.Abstain }]
				: [],
			expectedComponents,
			addressKey,
			atlas_searchable: atlasSearchable,
			atlasEvidence: params.evidence,
			trainingExposure: TrainingExposureStatus.Unseen,
			trainingExposureEvidence: "constructed_absent_from_register_v21",
			pinnedSplit: null,
			notes: `archetype=${params.archetype}; region=${params.regionKey}${params.notesSuffix ? `; ${params.notesSuffix}` : ""}`,
		})

		countsByArchetype[params.archetype] += 1

		return true
	}

	const ctx: GeneratorSharedContext = {
		regionKeys: [...seedsByHandle.keys()].toSorted(),
		handleByRegion: new Map(handles.map((handle) => [handle.regionKey, handle] as const)),
		seedsByHandle,
		seedsByCountry,
		localitiesByCountryPostcode,
		countsByArchetype,
		perArchetypeQuota: Math.ceil(targetCount / 5),
		rand: mulberry32(seedToUint32(seed)),
		candidateDB,
		countryIDByCode,
		pushHardNegative,
	}

	generateAbsentHouseNumberCases(ctx)
	generateAbsentStreetCases(ctx)
	generateCrossCityMismatchCases(ctx)
	generateOmittedThoroughfareCases(ctx)
	generateConflictingPostcodeCityCases(ctx)

	let wofAdminCountsByScript: Record<string, number> = {}

	if (shouldRunWOFAdmin) {
		const wofTargetPerScript = options.wofAdminTargetPerScript ?? Math.max(20, Math.ceil(targetCount / 16))

		const wofAdmin = await loadWOFAdminHardNegatives({
			dataRoot,
			candidateDBPath,
			targetPerScript: wofTargetPerScript,
			seed: `${seed}:wof-admin`,
			excludeFoldedTexts: seenFolded,
			excludeAddressKeys: seenAddressKeys,
		})

		cases.push(...wofAdmin.cases)
		countsByArchetype.absent_street_in_postcode += wofAdmin.countsByKind.nonexistent_place
		countsByArchetype.conflicting_postcode_city += wofAdmin.countsByKind.conflicting_locality_region
		wofAdminCountsByScript = wofAdmin.countsByScript
	}

	cases.sort((left, right) => left.caseID.localeCompare(right.caseID))

	return {
		cases,
		summary: {
			source: "verified-absent-from-register",
			path: indexPath.toString(),
			loaded: true,
			rowsLoaded: cases.length,
			reason: null,
		},
		countsByArchetype,
		wofAdminCountsByScript,
	}
}
