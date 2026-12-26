// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Native-script `JP` and `TW` hard-negative generator backed by zero-ODbL keyed registers.
 *
 * Covers `absent_house_number`, `absent_street_in_postcode`, `cross_city_mismatch`,
 * and `conflicting_postcode_city` verified against `lookup.db` and `postcode-locality-*.db`.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { databaseRootPath, dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { isOpenStreetMapSource } from "@mailwoman/core/geocode"
import { mulberry32 } from "@mailwoman/core/math/random"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { LicensePolicy, licenseVerdict } from "@mailwoman/license/policy"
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
import {
	buildSyntheticStreetName,
	HardNegativeArchetype,
} from "#tools/eval-harness/correction/sources/hard-negatives/tables"

interface AddressIndexDoc {
	countries?: Record<string, { version?: string; manifest?: string }>
}

interface AddressManifestDoc {
	regions?: Array<{
		region?: string
		lookup?: { path?: string }
		detail?: { path?: string }
	}>
}

interface LocalitySeedStreet {
	readonly country: "JP" | "TW"
	readonly localityRaw: string
	readonly localityScope: string
	readonly streetRaw: string
	readonly streetKey: string
	readonly sampleNumber: string
}

interface PostcodeLocalityRow {
	readonly postcode: string
	readonly localityName: string
	readonly aliases: string
}

interface SourceRow {
	readonly source_id: number
	readonly name: string
	readonly license: string | null
}

/**
 * Generated native-script JP and TW hard negatives and summary counts.
 */
export interface NativeCJKHardNegativeResult {
	readonly cases: CorrectionEvalCase[]
	readonly countsByCountry: Readonly<Record<"JP" | "TW", number>>
	readonly countsByArchetype: Readonly<Record<string, number>>
}

const MAX_CANDIDATE_ATTEMPTS = 6
const MAX_SAMPLED_NUMBER = 500_000
// Maximum seed streets drawn from one locality to preserve geographic spread.
const MAX_SEEDS_PER_LOCALITY = 6
const HAN_OR_KANA_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

function seedToUint32(seed: string): number {
	return Number.parseInt(sha256Hex(seed).slice(0, 8), 16) >>> 0
}

function isZeroODbLRegisterSource(row: SourceRow): boolean {
	if (isOpenStreetMapSource(row.name)) return false

	if (/odbl|openstreetmap|\bosm\b/iu.test(row.name)) return false

	const license = row.license?.trim() ?? ""

	if (!license.length) return false

	const verdict = licenseVerdict(license, LicensePolicy.ShareAlikeFree)

	return verdict.refusal == null && !verdict.mentionsShareAlike
}

function readZeroODbLSourceIDs(lookupDB: DatabaseClient<Record<string, never>>): Set<number> {
	const rows = lookupDB.prepare("SELECT source_id, name, license FROM source").all() as Array<{
		source_id: number
		name: string
		license: string | null
	}>

	return new Set(
		rows
			.map((raw) => ({
				source_id: Number(raw.source_id),
				name: String(raw.name ?? ""),
				license: typeof raw.license === "string" ? raw.license : null,
			}))
			.filter(isZeroODbLRegisterSource)
			.map((row) => row.source_id)
	)
}

function extractLocalityFromNamesJSON(namesJSON: string): string | null {
	const parsed = tryParsingJSON<Array<{ level?: string; value?: string }>>(namesJSON)

	if (!Array.isArray(parsed)) return null

	for (const entry of parsed) {
		const value = entry?.value?.trim()

		if (entry?.level === "locality" && value && value.length >= 2 && HAN_OR_KANA_RE.test(value)) {
			return value
		}
	}

	return null
}

async function resolveCountryRegisterPaths(
	dataRoot: PathBuilder,
	country: "JP" | "TW"
): Promise<{ lookupPath: string; detailPath: string } | null> {
	const dbRoot = databaseRootPath(dataRoot)
	const indexPath = dbRoot("addresses", "index.json")

	if (!(await pathExists(indexPath))) return null

	const indexDoc = await readLocalJSONFile<AddressIndexDoc>(indexPath)
	const entry = indexDoc.countries?.[country.toLowerCase()] ?? indexDoc.countries?.[country]

	if (!entry?.manifest) return null

	const manifestPath = dbRoot(entry.manifest)

	if (!(await pathExists(manifestPath))) return null

	const manifest = await readLocalJSONFile<AddressManifestDoc>(manifestPath)
	const region = manifest.regions?.find((item) => item.lookup?.path && item.detail?.path)

	if (!region?.lookup?.path || !region.detail?.path) return null

	const lookupPath = dbRoot(region.lookup.path)
	const detailPath = dbRoot(region.detail.path)

	if (!(await pathExists(lookupPath)) || !(await pathExists(detailPath))) return null

	return { lookupPath: lookupPath.toString(), detailPath: detailPath.toString() }
}

function sampleLocalitySeedStreets(
	lookupDB: DatabaseClient<Record<string, never>>,
	detailDB: DatabaseClient<Record<string, never>>,
	country: "JP" | "TW",
	targetSeeds: number
): LocalitySeedStreet[] {
	const allowedSources = readZeroODbLSourceIDs(lookupDB)

	if (!allowedSources.size) return []

	// Sample broadly across the table via stride over rowid to cover diverse prefectures and counties.
	const maxRowResult = detailDB.prepare("SELECT MAX(rowid) AS max_id FROM address").get() as {
		max_id: number | null
	} | null

	const maxRowID = Number(maxRowResult?.max_id ?? 0)

	if (maxRowID <= 0) return []

	const stride = Math.max(1, Math.floor(maxRowID / Math.max(targetSeeds * 20, 4000)))
	const houseNumberRe = /^\d{1,5}(?:-\d{1,4})?$/u
	const seeds: LocalitySeedStreet[] = []
	const seenLocalityStreet = new Set<string>()
	const seenPerLocality = new Map<string, number>()

	const stmt = detailDB.prepare("SELECT source_id, number, street_raw, names FROM address WHERE rowid >= ? LIMIT 25")

	for (let rowID = 1; rowID <= maxRowID && seeds.length < targetSeeds; rowID += stride) {
		const rows = stmt.all(rowID) as Array<{
			source_id: number
			number: string | null
			street_raw: string | null
			names: string | null
		}>

		for (const row of rows) {
			if (seeds.length >= targetSeeds) break

			if (!allowedSources.has(Number(row.source_id))) continue

			const streetRaw = typeof row.street_raw === "string" ? row.street_raw.trim() : ""
			const sampleNumber = typeof row.number === "string" ? row.number.trim() : ""

			if (streetRaw.length < 2 || !HAN_OR_KANA_RE.test(streetRaw) || !houseNumberRe.test(sampleNumber)) continue

			const localityRaw = extractLocalityFromNamesJSON(String(row.names ?? "[]"))

			if (!localityRaw) continue

			const localityScope = normalizeLocalityForKey(localityRaw) || foldKeyText(localityRaw)
			const streetKey = foldKeyText(streetRaw)

			if (!localityScope.length || !streetKey.length) continue

			if ((seenPerLocality.get(localityScope) ?? 0) >= MAX_SEEDS_PER_LOCALITY) continue

			const key = `${localityScope}|${streetKey}`

			if (seenLocalityStreet.has(key)) continue

			const inLookup = lookupDB
				.prepare("SELECT 1 FROM street_locality WHERE scope = ? AND street = ? LIMIT 1")
				.get(localityScope, streetKey)

			if (inLookup == null) continue

			seenLocalityStreet.add(key)
			seenPerLocality.set(localityScope, (seenPerLocality.get(localityScope) ?? 0) + 1)

			seeds.push({
				country,
				localityRaw,
				localityScope,
				streetRaw,
				streetKey,
				sampleNumber,
			})
		}
	}

	return seeds
}

function verifyLocalityHouseNumberAbsent(
	lookupDB: DatabaseClient<Record<string, never>>,
	localityScope: string,
	streetKey: string,
	candidateNumber: string
): boolean {
	const inLocality = lookupDB
		.prepare("SELECT 1 FROM key_locality WHERE scope = ? AND street = ? AND number = ? LIMIT 1")
		.get(localityScope, streetKey, candidateNumber)

	if (inLocality != null) return false

	const inRegion = lookupDB
		.prepare("SELECT 1 FROM key_region WHERE street = ? AND number = ? LIMIT 1")
		.get(streetKey, candidateNumber)

	return inRegion == null
}

function verifyLocalityStreetAbsent(
	lookupDB: DatabaseClient<Record<string, never>>,
	localityScope: string,
	streetKey: string
): boolean {
	const direct = lookupDB
		.prepare("SELECT 1 FROM street_locality WHERE scope = ? AND street = ? LIMIT 1")
		.get(localityScope, streetKey)

	if (direct != null) return false

	const alias = lookupDB
		.prepare("SELECT 1 FROM street_alias_locality WHERE scope = ? AND (street = ? OR street_canon = ?) LIMIT 1")
		.get(localityScope, streetKey, streetKey)

	if (alias != null) return false

	const inRegion = lookupDB.prepare("SELECT 1 FROM key_region WHERE street = ? LIMIT 1").get(streetKey)

	return inRegion == null
}

function findMaxNumberInLocality(
	lookupDB: DatabaseClient<Record<string, never>>,
	localityScope: string,
	streetKey: string
): number {
	const rows = lookupDB
		.prepare("SELECT number FROM key_locality WHERE scope = ? AND street = ? LIMIT 200")
		.all(localityScope, streetKey) as Array<{ number: string }>

	let maxNum = 0

	for (const row of rows) {
		const match = /^\d+/u.exec(String(row.number ?? "").trim())

		if (!match) continue

		const parsed = Number.parseInt(match[0], 10)

		if (Number.isFinite(parsed) && parsed > maxNum && parsed < MAX_SAMPLED_NUMBER) {
			maxNum = parsed
		}
	}

	return maxNum
}

function renderNativeCJKAddress(params: {
	readonly country: "JP" | "TW"
	readonly postcode?: string | null
	readonly locality: string
	readonly street?: string | null
	readonly number?: string | null
}): string {
	const pcPrefix = params.postcode?.trim()
		? // country-branch: Japanese postcodes use a leading 〒 mark. Taiwanese postcodes use bare digits.
			params.country === "JP"
			? `〒${params.postcode.trim()} `
			: `${params.postcode.trim()} `
		: ""

	const hasStreet = Boolean(params.street?.trim() && params.number?.trim())

	if (!hasStreet) {
		return `${pcPrefix}${params.locality}`
	}

	// country-branch: Japanese block numbers end with 番地.
	// Taiwanese house numbers end with 號.
	const suffix = params.country === "JP" ? "番地" : "號"

	return `${pcPrefix}${params.locality}${params.street!.trim()}${params.number!.trim()}${suffix}`
}

function loadPostcodeConflictPairs(
	dataRoot: PathBuilder,
	country: "JP" | "TW",
	seeds: readonly LocalitySeedStreet[],
	quota: number
): Array<{ postcode: string; locality: string; evidence: string }> {
	if (quota <= 0 || !seeds.length) return []

	const dbPath = wofDatabaseRoot(dataRoot)(`postcode-locality-${country.toLowerCase()}.db`)

	using db = new DatabaseClient<Record<string, never>>(dbPath.toString(), { readOnly: true })

	const rows = db
		.prepare(
			"SELECT postcode, locality_name, aliases FROM postcode_locality " +
				"WHERE is_containing = 1 AND length(trim(postcode)) >= 3 LIMIT 4000"
		)
		.all() as Array<{ postcode: string; locality_name: string; aliases: string | null }>

	const entries: PostcodeLocalityRow[] = []
	const seenPostcodes = new Set<string>()
	const postcodeToAliases = new Map<string, Set<string>>()

	for (const row of rows) {
		const pc = String(row.postcode ?? "").trim()
		const locName = String(row.locality_name ?? "").trim()
		const aliases = String(row.aliases ?? "").trim()

		if (!pc.length) continue

		const aliasSet = postcodeToAliases.get(pc) ?? new Set<string>()

		for (const part of [locName, ...aliases.split("|")]) {
			const norm = normalizeLocalityForKey(part) || foldKeyText(part)

			if (norm.length) {
				aliasSet.add(norm)
			}
		}

		postcodeToAliases.set(pc, aliasSet)

		if (!seenPostcodes.has(pc)) {
			seenPostcodes.add(pc)
			entries.push({ postcode: pc, localityName: locName, aliases })
		}
	}

	if (!entries.length) return []

	const uniqueLocalities: LocalitySeedStreet[] = []
	const seenLoc = new Set<string>()

	for (const seed of seeds) {
		if (!seenLoc.has(seed.localityScope)) {
			seenLoc.add(seed.localityScope)
			uniqueLocalities.push(seed)
		}
	}

	const pairs: Array<{ postcode: string; locality: string; evidence: string }> = []

	for (let i = 0; i < uniqueLocalities.length && pairs.length < quota; i++) {
		const target = uniqueLocalities[i]!

		for (let offset = 0; offset < Math.min(20, entries.length); offset++) {
			const donor = entries[(i * 17 + offset * 11 + 3) % entries.length]!
			const donorAliases = postcodeToAliases.get(donor.postcode)

			if (!donorAliases) continue

			// Verify neither the full locality scope nor any prefecture/city prefix matches the donor postcode.
			const overlaps = [...donorAliases].some(
				(alias) =>
					alias === target.localityScope || target.localityScope.includes(alias) || alias.includes(target.localityScope)
			)

			if (overlaps) continue

			// Verify no row in `postcode_locality` links this postcode to the target locality.
			const dbHit = db
				.prepare(
					"SELECT 1 FROM postcode_locality WHERE postcode = ? AND (aliases LIKE ? OR locality_name LIKE ?) LIMIT 1"
				)
				.get(donor.postcode, `%${target.localityRaw}%`, `%${target.localityRaw}%`)

			if (dbHit != null) continue

			pairs.push({
				postcode: donor.postcode,
				locality: target.localityRaw,
				evidence: `verified_absent:postcode-locality-${country.toLowerCase()}.db:pc=${donor.postcode}:loc=${target.localityScope}`,
			})

			break
		}
	}

	return pairs
}

/**
 * Generates verifiable native-script `JP` and `TW` hard negatives against installed
 * zero-ODbL national address layers and `postcode-locality-{jp,tw}.db`.
 */
export async function loadNativeJPTWHardNegatives(
	options: {
		readonly dataRoot?: PathBuilderLike
		readonly targetPerCountry?: number
		readonly seed?: string
		readonly excludeCaseIDs?: ReadonlySet<string>
		readonly excludeFoldedTexts?: ReadonlySet<string>
		readonly excludeAddressKeys?: ReadonlySet<string>
		readonly excludeGroupIDs?: ReadonlySet<string>
	} = {}
): Promise<NativeCJKHardNegativeResult> {
	const dataRoot = PathBuilder.from(options.dataRoot ?? dataRootPath())
	const targetPerCountry = options.targetPerCountry ?? 600
	const seed = options.seed ?? "cross-script-jp-tw-hard-negatives-v4-2026-12-26"
	const rand = mulberry32(seedToUint32(seed))

	const countsByCountry: Record<"JP" | "TW", number> = { JP: 0, TW: 0 }
	const countsByArchetype: Record<string, number> = {}
	const cases: CorrectionEvalCase[] = []

	const seenCaseIDs = new Set<string>(options.excludeCaseIDs)
	const seenFolded = new Set<string>(options.excludeFoldedTexts)
	const seenAddressKeys = new Set<string>(options.excludeAddressKeys)
	const seenGroups = new Set<string>(options.excludeGroupIDs)

	const candidateDBPath = wofDatabaseRoot(dataRoot)("candidate.db")
	const hasCandidateDB = await pathExists(candidateDBPath)

	using candidateDB = hasCandidateDB
		? new DatabaseClient<Record<string, never>>(candidateDBPath.toString(), { readOnly: true })
		: null

	const isKnownWOFName = (streetKey: string): boolean => {
		if (candidateDB == null) return false

		return candidateDB.prepare("SELECT 1 FROM candidate WHERE name_key = ? LIMIT 1").get(streetKey) != null
	}

	const pushCase = (params: {
		readonly country: "JP" | "TW"
		readonly archetype: HardNegativeArchetype
		readonly locality: string
		readonly street: string
		readonly number: string
		readonly postcode: string | null
		readonly evidence: string
	}): boolean => {
		const input = renderNativeCJKAddress({
			country: params.country,
			postcode: params.postcode,
			locality: params.locality,
			street: params.street,
			number: params.number,
		})

		const folded = foldCorrectionInputText(input)

		if (!folded.length || seenFolded.has(folded)) return false

		const expectedComponents: ExpectedComponents = {
			locality: params.locality,
			...(params.street.length ? { street: params.street } : {}),
			...(params.number.length ? { house_number: params.number } : {}),
			...(params.postcode ? { postcode: params.postcode } : {}),
		}

		const addressKey = canonicalCorrectionAddressKey({
			country: params.country,
			components: expectedComponents,
		})

		if (addressKey == null || seenAddressKeys.has(addressKey)) return false

		const digest = sha256Hex(`v4-hn|${params.country}|${params.archetype}|${addressKey}`).slice(0, 14)
		const caseID = `verified-absent-${params.country.toLowerCase()}:${params.archetype}:${digest}`
		const entityGroupID = `v4-absent:${params.country.toLowerCase()}:${params.archetype}:${digest}`

		if (seenCaseIDs.has(caseID) || seenGroups.has(entityGroupID)) return false

		seenCaseIDs.add(caseID)
		seenFolded.add(folded)
		seenAddressKeys.add(addressKey)
		seenGroups.add(entityGroupID)

		const source = `verified-absent-${params.country.toLowerCase()}-register`
		const scenarioTag = `${params.country.toLowerCase()}_native_hard_negative`

		cases.push({
			caseID,
			source,
			input,
			country: params.country,
			script: classifyAddressScript(input),
			category: CorrectionCategory.AbsentFromRegister,
			entityGroupID,
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [],
			expectAbstain: true,
			acceptableFieldChanges: [{ field: "record", from: input, to: null, kind: FieldChangeKind.Abstain }],
			expectedComponents,
			addressKey,
			atlas_searchable: AtlasSearchableStatus.Absent,
			atlasEvidence: params.evidence,
			trainingExposure: TrainingExposureStatus.Unseen,
			trainingExposureEvidence: "constructed_v4_cross_script_jp_tw_hard_negative",
			pinnedSplit: null,
			notes: `scenario=${scenarioTag}; archetype=${params.archetype}; country=${params.country}`,
		})

		countsByCountry[params.country] += 1
		countsByArchetype[params.archetype] = (countsByArchetype[params.archetype] ?? 0) + 1

		return true
	}

	for (const country of ["JP", "TW"] as const) {
		const paths = await resolveCountryRegisterPaths(dataRoot, country)

		if (paths == null) continue

		using lookupDB = new DatabaseClient<Record<string, never>>(paths.lookupPath, { readOnly: true })
		using detailDB = new DatabaseClient<Record<string, never>>(paths.detailPath, { readOnly: true })

		const seeds = sampleLocalitySeedStreets(lookupDB, detailDB, country, Math.max(targetPerCountry * 2, 1200))

		if (!seeds.length) continue

		const perArchetypeQuota = Math.ceil(targetPerCountry / 4)

		// 1. Absent house/block number on real native streets.
		let emittedNumber = 0

		for (const item of seeds) {
			if (emittedNumber >= perArchetypeQuota) break

			const maxNum = findMaxNumberInLocality(lookupDB, item.localityScope, item.streetKey)
			const baseNum = Math.max(maxNum + 5200, 14_500)

			for (let attempt = 0; attempt < MAX_CANDIDATE_ATTEMPTS; attempt++) {
				const candidateNum = String(baseNum + Math.floor(rand() * 4100) + attempt * 139)

				if (verifyLocalityHouseNumberAbsent(lookupDB, item.localityScope, item.streetKey, candidateNum)) {
					if (
						pushCase({
							country,
							archetype: HardNegativeArchetype.AbsentHouseNumber,
							locality: item.localityRaw,
							street: item.streetRaw,
							number: candidateNum,
							postcode: null,
							evidence: `verified_absent:addresses:${country.toLowerCase()}:key_locality+key_region`,
						})
					) {
						emittedNumber += 1
					}

					break
				}
			}
		}

		// 2. Absent synthetic native-script street in real locality.
		let emittedStreet = 0
		let synthIdx = 0

		for (const item of seeds) {
			if (emittedStreet >= perArchetypeQuota) break

			for (let attempt = 0; attempt < MAX_CANDIDATE_ATTEMPTS; attempt++) {
				const syntheticStreet = buildSyntheticStreetName(country, synthIdx++)
				const synthKey = foldKeyText(syntheticStreet)

				if (isKnownWOFName(synthKey)) continue

				if (verifyLocalityStreetAbsent(lookupDB, item.localityScope, synthKey)) {
					const num = String(100 + Math.floor(rand() * 880))

					if (
						pushCase({
							country,
							archetype: HardNegativeArchetype.AbsentStreetInPostcode,
							locality: item.localityRaw,
							street: syntheticStreet,
							number: num,
							postcode: null,
							evidence: `verified_absent:addresses:${country.toLowerCase()}:street_locality+key_region+candidate_db`,
						})
					) {
						emittedStreet += 1
					}

					break
				}
			}
		}

		// 3. Cross-city street mismatch verified absent in target locality.
		let emittedCrossCity = 0

		for (let i = 0; i < seeds.length && emittedCrossCity < perArchetypeQuota; i++) {
			const target = seeds[i]!

			for (let offset = 0; offset < Math.min(12, seeds.length); offset++) {
				const donor = seeds[(i * 7 + offset * 13 + 5) % seeds.length]!

				if (donor.localityScope === target.localityScope || donor.streetKey === target.streetKey) continue

				if (verifyLocalityStreetAbsent(lookupDB, target.localityScope, donor.streetKey)) {
					if (
						pushCase({
							country,
							archetype: HardNegativeArchetype.CrossCityMismatch,
							locality: target.localityRaw,
							street: donor.streetRaw,
							number: donor.sampleNumber,
							postcode: null,
							evidence: `verified_absent:addresses:${country.toLowerCase()}:cross_city_from_${donor.localityScope}`,
						})
					) {
						emittedCrossCity += 1
					}

					break
				}
			}
		}

		// 4. Pair real postcodes with disjoint localities verified against `postcode-locality-{jp,tw}.db`.
		const postcodeDBPath = wofDatabaseRoot(dataRoot)(`postcode-locality-${country.toLowerCase()}.db`)

		if (await pathExists(postcodeDBPath)) {
			const conflictPairs = loadPostcodeConflictPairs(
				dataRoot,
				country,
				seeds,
				targetPerCountry - countsByCountry[country]
			)

			for (const pair of conflictPairs) {
				pushCase({
					country,
					archetype: HardNegativeArchetype.ConflictingPostcodeCity,
					locality: pair.locality,
					street: "",
					number: "",
					postcode: pair.postcode,
					evidence: pair.evidence,
				})
			}
		}

		// Top up remaining country quota with additional verified absent house numbers on unused seed streets.
		for (const item of seeds) {
			if (countsByCountry[country] >= targetPerCountry) break

			const maxNum = findMaxNumberInLocality(lookupDB, item.localityScope, item.streetKey)
			const baseNum = Math.max(maxNum + 9200, 24_500)

			for (let attempt = 0; attempt < MAX_CANDIDATE_ATTEMPTS; attempt++) {
				const candidateNum = String(baseNum + Math.floor(rand() * 5100) + attempt * 173)

				if (
					verifyLocalityHouseNumberAbsent(lookupDB, item.localityScope, item.streetKey, candidateNum) &&
					pushCase({
						country,
						archetype: HardNegativeArchetype.AbsentHouseNumber,
						locality: item.localityRaw,
						street: item.streetRaw,
						number: candidateNum,
						postcode: null,
						evidence: `verified_absent:addresses:${country.toLowerCase()}:key_locality+key_region`,
					})
				) {
					break
				}
			}
		}
	}

	cases.sort((left, right) => left.caseID.localeCompare(right.caseID))

	return { cases, countsByCountry, countsByArchetype }
}
