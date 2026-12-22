// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic generator of verifiable `absent_from_register` hard-negative addresses
 * strictly verified absent from installed zero-ODbL keyed address layers and `candidate.db`.
 *
 * Produces three disjoint archetypes across installed countries:
 * 1. Non-existent house numbers on real streets (`absent_house_number`).
 * 2. Plausible non-existent street names in real postcodes (`absent_street_in_postcode`).
 * 3. Cross-city mismatched street and locality/postcode pairs (`cross_city_mismatch`).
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
import type { LoadedSourceSummary } from "#tools/eval-harness/correction/sources/repo"

/**
 * Hard-negative construction archetype.
 */
export const HardNegativeArchetype = {
	AbsentHouseNumber: "absent_house_number",
	AbsentStreetInPostcode: "absent_street_in_postcode",
	CrossCityMismatch: "cross_city_mismatch",
} as const

export type HardNegativeArchetype = (typeof HardNegativeArchetype)[keyof typeof HardNegativeArchetype]

/**
 * Default total number of independent `absent_from_register` hard-negative cases generated for v2.
 *
 * At 25% confirmation split share, 2,600 clusters place ~650 verifiable hard negatives in `confirm.jsonl`.
 */
export const DEFAULT_HARD_NEGATIVE_TARGET_COUNT = 2600

interface AddressIndexDoc {
	countries?: Record<string, { version?: string; manifest?: string }>
}

interface AddressManifestDoc {
	country?: string
	version?: string
	regions?: Array<{
		region?: string
		subdivision?: string | null
		records?: number
		lookup?: { path?: string }
		detail?: { path?: string }
	}>
}

interface AddressLayerDBHandle {
	regionKey: string
	country: string
	subdivision: string | null
	lookupPath: string
	detailPath: string
}

interface SeedStreetRecord {
	regionKey: string
	country: string
	subdivision: string | null
	postcode: string
	postcodeScope: string
	locality: string
	localityScope: string
	streetRaw: string
	streetKey: string
	sampleNumber: string
}

interface AddressNameEntry {
	level?: string
	form?: string
	value?: string
}

interface AddressDetailRow {
	source_id: number
	number: string
	street_raw: string
	postcode: string | null
	names: string
}

interface SourceRow {
	source_id: number
	name: string
	license: string | null
}

const SYNTHETIC_STREET_PARTS: Readonly<
	Record<string, { prefixes: readonly string[]; cores: readonly string[]; suffixes: readonly string[] }>
> = {
	US: {
		prefixes: [
			"Aldercrest",
			"Briarholm",
			"Copperfield",
			"Fernhollow",
			"Kestrel",
			"Larkspur",
			"Meadowbrook",
			"Oakhaven",
			"Pinehurst",
			"Quailridge",
			"Ravenwood",
			"Silverleaf",
			"Thorncliff",
			"Willowbend",
			"Amberglen",
			"Birchwood",
			"Cedarcrest",
			"Driftwood",
			"Elmhurst",
			"Foxglove",
			"Glencove",
			"Hawthorne",
			"Ironwood",
			"Juniper",
		],
		cores: [
			"Ridge",
			"Creek",
			"Hollow",
			"Meadow",
			"Bluff",
			"Grove",
			"Knoll",
			"Spur",
			"Cove",
			"Glen",
			"Vale",
			"Reach",
			"Landing",
			"Terrace",
			"Point",
			"Crossing",
		],
		suffixes: ["Way", "Lane", "Court", "Drive", "Road", "Trail", "Circle", "Place"],
	},
	FR: {
		prefixes: ["Rue", "Avenue", "Chemin", "Impasse", "Allée", "Place", "Boulevard", "Square"],
		cores: [
			"des Roches Blanches",
			"du Val Clair",
			"de la Haute Combe",
			"des Chênes Verts",
			"du Moulin Neuf",
			"de la Fontainière",
			"des Presles",
			"du Bois Dormant",
			"de la Gravière",
			"des Merisiers",
			"du Clos Fleuri",
			"de la Bréviaire",
			"des Alouettes",
			"du Coteau Brun",
			"de la Pierrière",
			"des Aubépines",
		],
		suffixes: ["Nord", "Sud", "Est", "Ouest", "Haut", "Bas", "Neuf", "Clair"],
	},
	NO: {
		prefixes: [
			"Solbakken",
			"Bjørkelund",
			"Fjordutsikt",
			"Granholtet",
			"Haugli",
			"Lyngtoppen",
			"Nordli",
			"Skogkanten",
			"Steinhaugen",
			"Vesterås",
			"Østmoen",
			"Bekkefaret",
			"Eikestien",
			"Furubakken",
			"Knausen",
			"Løvåsen",
		],
		cores: ["øy", "dal", "mo", "li", "vik", "nes", "berg", "voll"],
		suffixes: ["veien", "vegen", "gata", "stien", "bakken", "tunet", "svingen", "alléen"],
	},
}

const DEFAULT_STREET_PARTS = SYNTHETIC_STREET_PARTS.US!

/**
 * Upper bound on sampled numeric house numbers so outlier parcel IDs do not skew absent-number offsets.
 */
const MAX_SAMPLED_HOUSE_NUMBER = 500_000

/**
 * Maximum number of US state address regions sampled per run to keep generation bounded and diverse.
 */
const MAX_SAMPLED_COUNTRY_REGIONS = 12

/**
 * Maximum candidate house numbers probed per street before moving on.
 */
const MAX_ABSENT_HOUSE_NUMBER_ATTEMPTS = 5

/**
 * Maximum synthetic street names probed per postcode before moving on.
 */
const MAX_SYNTHETIC_STREET_ATTEMPTS = 6

const PRIORITY_US_REGIONS = new Set([
	"us-wa",
	"us-ca",
	"us-tx",
	"us-ny",
	"us-fl",
	"us-il",
	"us-ma",
	"us-co",
	"us-or",
	"us-va",
	"us-oh",
	"us-nc",
])

function seedToUint32(seed: string): number {
	return Number.parseInt(sha256Hex(seed).slice(0, 8), 16) >>> 0
}

function isSourceZeroODbL(row: SourceRow): boolean {
	if (isOpenStreetMapSource(row.name)) return false

	if (/odbl|openstreetmap|\bosm\b/iu.test(row.name)) return false

	const license = row.license?.trim() ?? ""

	if (!license.length) return true

	const verdict = licenseVerdict(license, LicensePolicy.ShareAlikeFree)

	return verdict.refusal == null && !verdict.mentionsShareAlike
}

function parseLocalityAndRegion(
	namesJSON: string,
	subdivision: string | null
): { locality: string | null; region: string | null } {
	let locality: string | null = null
	let region: string | null = subdivision?.includes("-") ? (subdivision.split("-")[1] ?? null) : null

	const parsed = tryParsingJSON<AddressNameEntry[]>(namesJSON)

	if (Array.isArray(parsed)) {
		for (const entry of parsed) {
			if (!entry?.value?.trim()) continue

			if (entry.level === "locality" && (locality == null || entry.form === "postal" || entry.form === "written")) {
				locality = entry.value.trim()
			} else if (entry.level === "region" && region == null) {
				region = entry.value.trim()
			}
		}
	}

	return { locality, region }
}

function formatAddressForCountry(input: {
	country: string
	houseNumber: string
	street: string
	locality: string
	region: string | null
	postcode: string
}): string {
	const cc = input.country.toUpperCase()

	// country-branch: postal line formatting follows each installed country's canonical display layout.
	if (cc === "FR") {
		return `${input.houseNumber} ${input.street}, ${input.postcode} ${input.locality}`
	}

	// country-branch: Norwegian addresses place house number after the street name before postcode and locality.
	if (cc === "NO") {
		return `${input.street} ${input.houseNumber}, ${input.postcode} ${input.locality}`
	}

	const regionPart = input.region ? `${input.region} ` : ""

	return `${input.houseNumber} ${input.street}, ${input.locality}, ${regionPart}${input.postcode}`
}

function normalizeStreetKey(street: string): string {
	return foldKeyText(street)
}

function verifyHouseNumberAbsent(
	lookupDB: DatabaseClient<Record<string, never>>,
	postcodeScope: string,
	localityScope: string,
	streetKey: string,
	candidateNumber: string
): boolean {
	const inPostcode = lookupDB
		.prepare("SELECT 1 FROM key_postcode WHERE scope = ? AND street = ? AND number = ? LIMIT 1")
		.get(postcodeScope, streetKey, candidateNumber)

	if (inPostcode != null) return false

	if (localityScope.length) {
		const inLocality = lookupDB
			.prepare("SELECT 1 FROM key_locality WHERE scope = ? AND street = ? AND number = ? LIMIT 1")
			.get(localityScope, streetKey, candidateNumber)

		if (inLocality != null) return false
	}

	const inRegion = lookupDB
		.prepare("SELECT 1 FROM key_region WHERE street = ? AND number = ? LIMIT 1")
		.get(streetKey, candidateNumber)

	return inRegion == null
}

function verifyStreetAbsentInScope(
	lookupDB: DatabaseClient<Record<string, never>>,
	postcodeScope: string,
	localityScope: string,
	streetKey: string
): boolean {
	const directPostcode = lookupDB
		.prepare("SELECT 1 FROM street_postcode WHERE scope = ? AND street = ? LIMIT 1")
		.get(postcodeScope, streetKey)

	if (directPostcode != null) return false

	const aliasPostcode = lookupDB
		.prepare("SELECT 1 FROM street_alias_postcode WHERE scope = ? AND (street = ? OR street_canon = ?) LIMIT 1")
		.get(postcodeScope, streetKey, streetKey)

	if (aliasPostcode != null) return false

	if (localityScope.length) {
		const directLocality = lookupDB
			.prepare("SELECT 1 FROM street_locality WHERE scope = ? AND street = ? LIMIT 1")
			.get(localityScope, streetKey)

		if (directLocality != null) return false

		const aliasLocality = lookupDB
			.prepare("SELECT 1 FROM street_alias_locality WHERE scope = ? AND (street = ? OR street_canon = ?) LIMIT 1")
			.get(localityScope, streetKey, streetKey)

		if (aliasLocality != null) return false
	}

	const inRegion = lookupDB.prepare("SELECT 1 FROM key_region WHERE street = ? LIMIT 1").get(streetKey)

	return inRegion == null
}

function findMaxNumericHouseNumber(
	lookupDB: DatabaseClient<Record<string, never>>,
	postcodeScope: string,
	streetKey: string
): number {
	const rows = lookupDB
		.prepare("SELECT number FROM key_postcode WHERE scope = ? AND street = ? LIMIT 250")
		.all(postcodeScope, streetKey) as Array<{ number: string }>

	let maxNum = 0

	for (const row of rows) {
		const match = /^\d+/u.exec(row.number.trim())

		if (!match) continue

		const parsed = Number.parseInt(match[0], 10)

		if (Number.isFinite(parsed) && parsed > maxNum && parsed < MAX_SAMPLED_HOUSE_NUMBER) {
			maxNum = parsed
		}
	}

	return maxNum
}

function buildSyntheticStreetName(country: string, index: number): string {
	const parts = SYNTHETIC_STREET_PARTS[country.toUpperCase()] ?? DEFAULT_STREET_PARTS
	const p = parts.prefixes[index % parts.prefixes.length]!
	const c = parts.cores[Math.floor(index / parts.prefixes.length) % parts.cores.length]!

	const s = parts.suffixes[Math.floor(index / (parts.prefixes.length * parts.cores.length)) % parts.suffixes.length]!

	// country-branch: street-name word order follows each installed country's thoroughfare grammar.
	if (country.toUpperCase() === "FR") {
		return `${p} ${c} ${s}`
	}

	// country-branch: Norwegian compound street names concatenate prefix, core, and thoroughfare suffix.
	if (country.toUpperCase() === "NO") {
		return `${p}${c}${s}`
	}

	return `${p} ${c} ${s}`
}

async function discoverAddressLayerHandles(dataRoot: PathBuilder): Promise<AddressLayerDBHandle[]> {
	const dbRoot = databaseRootPath(dataRoot)
	const indexPath = dbRoot("addresses", "index.json")

	if (!(await pathExists(indexPath))) return []

	const indexDoc = await readLocalJSONFile<AddressIndexDoc>(indexPath)
	const handles: AddressLayerDBHandle[] = []

	for (const [cc, entry] of Object.entries(indexDoc.countries ?? {}).toSorted(([a], [b]) => a.localeCompare(b))) {
		if (!entry.manifest) continue

		const manifestPath = dbRoot(entry.manifest)

		if (!(await pathExists(manifestPath))) continue

		const manifest = await readLocalJSONFile<AddressManifestDoc>(manifestPath)
		const upperCC = (manifest.country ?? cc).toUpperCase()
		const regions = manifest.regions ?? []

		const selectedRegions =
			regions.length > MAX_SAMPLED_COUNTRY_REGIONS
				? regions
						.filter((r) => r.region != null && PRIORITY_US_REGIONS.has(r.region.toLowerCase()))
						.concat(regions.filter((r) => r.region != null && !PRIORITY_US_REGIONS.has(r.region.toLowerCase())))
						.slice(0, MAX_SAMPLED_COUNTRY_REGIONS)
				: regions

		for (const region of selectedRegions) {
			if (!region.lookup?.path || !region.detail?.path) continue

			const lookupPath = dbRoot(region.lookup.path)
			const detailPath = dbRoot(region.detail.path)

			if (!(await pathExists(lookupPath)) || !(await pathExists(detailPath))) continue

			handles.push({
				regionKey: (region.region ?? upperCC).toLowerCase(),
				country: upperCC,
				subdivision: region.subdivision ?? null,
				lookupPath: lookupPath.toString(),
				detailPath: detailPath.toString(),
			})
		}
	}

	return handles
}

function sampleSeedStreets(handle: AddressLayerDBHandle, limit: number): SeedStreetRecord[] {
	using lookupDB = new DatabaseClient<Record<string, never>>(handle.lookupPath, { readOnly: true })
	using detailDB = new DatabaseClient<Record<string, never>>(handle.detailPath, { readOnly: true })

	const sourceRows: SourceRow[] = lookupDB
		.prepare("SELECT source_id, name, license FROM source")
		.all()
		.map((raw) => ({
			source_id: Number(raw.source_id),
			name: String(raw.name ?? ""),
			license: typeof raw.license === "string" ? raw.license : null,
		}))

	const allowedSourceIDs = new Set(sourceRows.filter(isSourceZeroODbL).map((row) => row.source_id))

	if (!allowedSourceIDs.size) return []

	const rows: AddressDetailRow[] = detailDB
		.prepare(
			"SELECT source_id, number, street_raw, postcode, names FROM address " +
				"WHERE postcode IS NOT NULL AND length(trim(postcode)) >= 4 " +
				"AND street_raw IS NOT NULL AND length(trim(street_raw)) >= 4 " +
				"AND number IS NOT NULL AND length(trim(number)) >= 1 " +
				"LIMIT ?"
		)
		.all(limit * 18)
		.map((raw) => ({
			source_id: Number(raw.source_id),
			number: String(raw.number ?? ""),
			street_raw: String(raw.street_raw ?? ""),
			postcode: typeof raw.postcode === "string" ? raw.postcode : null,
			names: String(raw.names ?? "[]"),
		}))

	const records: SeedStreetRecord[] = []
	const seenStreets = new Set<string>()

	for (const row of rows) {
		if (records.length >= limit) break

		if (!allowedSourceIDs.has(row.source_id)) continue

		const postcode = row.postcode?.trim() ?? ""
		const streetRaw = row.street_raw.trim()
		const sampleNumber = row.number.trim()

		if (!postcode.length || !streetRaw.length || !/^\d{1,5}$/u.test(sampleNumber)) continue

		const { locality, region } = parseLocalityAndRegion(row.names, handle.subdivision)

		if (!locality || locality.length < 2) continue

		const postcodeScope = addressPostcodeKey(handle.country, postcode) || foldKeyText(postcode).replaceAll(" ", "")
		const localityScope = normalizeLocalityForKey(locality) || foldKeyText(locality)
		const streetKey = normalizeStreetKey(streetRaw)

		if (!postcodeScope.length || !streetKey.length) continue

		const dedupeKey = `${postcodeScope}|${streetKey}`

		if (seenStreets.has(dedupeKey)) continue

		const existsInLookup = lookupDB
			.prepare("SELECT 1 FROM street_postcode WHERE scope = ? AND street = ? LIMIT 1")
			.get(postcodeScope, streetKey)

		if (existsInLookup == null) continue

		seenStreets.add(dedupeKey)

		records.push({
			regionKey: handle.regionKey,
			country: handle.country,
			subdivision: region ?? handle.subdivision,
			postcode,
			postcodeScope,
			locality,
			localityScope,
			streetRaw,
			streetKey,
			sampleNumber,
		})
	}

	return records
}

/**
 * Generates deterministic, live-verified `absent_from_register` hard-negative evaluation cases.
 */
export async function loadVerifiedAbsentHardNegatives(
	options: {
		dataRoot?: PathBuilderLike
		targetCount?: number
		seed?: string
		excludeFoldedTexts?: ReadonlySet<string>
		excludeAddressKeys?: ReadonlySet<string>
	} = {}
): Promise<{
	cases: CorrectionEvalCase[]
	summary: LoadedSourceSummary
	countsByArchetype: Record<HardNegativeArchetype, number>
}> {
	const dataRoot = PathBuilder.from(options.dataRoot ?? dataRootPath())
	const targetCount = options.targetCount ?? DEFAULT_HARD_NEGATIVE_TARGET_COUNT
	const seed = options.seed ?? "correction-hard-negatives-v2-2026-12-22"

	const countsByArchetype: Record<HardNegativeArchetype, number> = {
		absent_house_number: 0,
		absent_street_in_postcode: 0,
		cross_city_mismatch: 0,
	}

	const indexPath = databaseRootPath(dataRoot)("addresses", "index.json")
	const handles = await discoverAddressLayerHandles(dataRoot)

	if (!handles.length) {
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
		}
	}

	const candidateDBPath = wofDatabaseRoot(dataRoot)("candidate.db")
	const hasCandidateDB = await pathExists(candidateDBPath)

	using candidateDB = hasCandidateDB
		? new DatabaseClient<Record<string, never>>(candidateDBPath, { readOnly: true })
		: null

	const isKnownWOFPlace = (streetKey: string): boolean => {
		if (candidateDB == null) return false

		const hit = candidateDB.prepare("SELECT 1 FROM candidate WHERE name_key = ? LIMIT 1").get(streetKey)

		return hit != null
	}

	const rand = mulberry32(seedToUint32(seed))
	const perHandleSeeds = Math.max(80, Math.ceil((targetCount * 1.4) / handles.length))
	const seedsByHandle = new Map<string, SeedStreetRecord[]>()
	const allSeeds: SeedStreetRecord[] = []

	for (const handle of handles) {
		const sampled = sampleSeedStreets(handle, perHandleSeeds)

		if (sampled.length) {
			seedsByHandle.set(handle.regionKey, sampled)
			allSeeds.push(...sampled)
		}
	}

	const handleByRegion = new Map(handles.map((handle) => [handle.regionKey, handle] as const))
	const cases: CorrectionEvalCase[] = []
	const seenFolded = new Set<string>(options.excludeFoldedTexts)
	const seenAddressKeys = new Set<string>(options.excludeAddressKeys)
	const seenStreetClusters = new Set<string>()

	const perArchetypeQuota = Math.ceil(targetCount / 3)

	const pushHardNegative = (params: {
		archetype: HardNegativeArchetype
		country: string
		regionKey: string
		houseNumber: string
		street: string
		locality: string
		region: string | null
		postcode: string
		evidence: string
	}): boolean => {
		const input = formatAddressForCountry({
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
			house_number: params.houseNumber,
			street: params.street,
			locality: params.locality,
			...(params.region ? { region: params.region } : {}),
			postcode: params.postcode,
		}

		const addressKey = canonicalCorrectionAddressKey({
			country: params.country,
			components: expectedComponents,
		})

		if (addressKey == null || seenAddressKeys.has(addressKey)) return false

		const streetClusterKey = `absent-street:${params.country.toLowerCase()}:${foldKeyText(params.postcode)}:${foldKeyText(params.street)}`

		if (seenStreetClusters.has(streetClusterKey)) return false

		seenFolded.add(folded)
		seenAddressKeys.add(addressKey)
		seenStreetClusters.add(streetClusterKey)

		const digest = sha256Hex(`${params.archetype}|${params.country}|${addressKey}`).slice(0, 12)
		const caseID = `verified-absent:${params.archetype}:${params.country.toLowerCase()}:${digest}`

		cases.push({
			caseID,
			source: "verified-absent-from-register",
			input,
			country: params.country,
			script: classifyAddressScript(input),
			category: CorrectionCategory.AbsentFromRegister,
			entityGroupID: `absent:${params.archetype}:${params.country.toLowerCase()}:${digest}`,
			linkedAliasGroupIDs: [streetClusterKey],
			acceptableRecordIDs: [],
			expectAbstain: true,
			acceptableFieldChanges: [{ field: "record", from: input, to: null, kind: FieldChangeKind.Abstain }],
			expectedComponents,
			addressKey,
			atlas_searchable: AtlasSearchableStatus.Absent,
			atlasEvidence: params.evidence,
			trainingExposure: TrainingExposureStatus.Unseen,
			trainingExposureEvidence: "constructed_absent_from_register_v2",
			pinnedSplit: null,
			notes: `archetype=${params.archetype}; region=${params.regionKey}`,
		})

		countsByArchetype[params.archetype] += 1

		return true
	}

	// Open each lookup.db once per region for fast verification across all three archetypes.
	const regionKeys = [...seedsByHandle.keys()].toSorted()

	// Archetype 1: non-existent house numbers on real streets.
	for (const regionKey of regionKeys) {
		if (countsByArchetype.absent_house_number >= perArchetypeQuota) break

		const handle = handleByRegion.get(regionKey)!
		const seeds = seedsByHandle.get(regionKey)!
		const regionCap = Math.ceil(perArchetypeQuota / regionKeys.length) + 15
		let producedInRegion = 0

		using lookupDB = new DatabaseClient<Record<string, never>>(handle.lookupPath, { readOnly: true })

		for (const item of seeds) {
			if (countsByArchetype.absent_house_number >= perArchetypeQuota || producedInRegion >= regionCap) break

			const maxNum = findMaxNumericHouseNumber(lookupDB, item.postcodeScope, item.streetKey)
			const baseNum = Math.max(maxNum + 5400, 14_800)

			for (let attempt = 0; attempt < MAX_ABSENT_HOUSE_NUMBER_ATTEMPTS; attempt++) {
				const candidateNum = String(baseNum + Math.floor(rand() * 3900) + attempt * 137)

				if (verifyHouseNumberAbsent(lookupDB, item.postcodeScope, item.localityScope, item.streetKey, candidateNum)) {
					if (
						pushHardNegative({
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

	// Archetype 2: plausible non-existent street names in real postcodes.
	let synthStreetIndex = 0

	for (const regionKey of regionKeys) {
		if (countsByArchetype.absent_street_in_postcode >= perArchetypeQuota) break

		const handle = handleByRegion.get(regionKey)!
		const seeds = seedsByHandle.get(regionKey)!
		const regionCap = Math.ceil(perArchetypeQuota / regionKeys.length) + 15
		let producedInRegion = 0

		using lookupDB = new DatabaseClient<Record<string, never>>(handle.lookupPath, { readOnly: true })

		for (const item of seeds) {
			if (countsByArchetype.absent_street_in_postcode >= perArchetypeQuota || producedInRegion >= regionCap) break

			for (let attempt = 0; attempt < MAX_SYNTHETIC_STREET_ATTEMPTS; attempt++) {
				const syntheticStreet = buildSyntheticStreetName(item.country, synthStreetIndex++)
				const synthKey = normalizeStreetKey(syntheticStreet)

				if (isKnownWOFPlace(synthKey)) continue

				if (verifyStreetAbsentInScope(lookupDB, item.postcodeScope, item.localityScope, synthKey)) {
					const houseNumber = String(110 + Math.floor(rand() * 880))

					if (
						pushHardNegative({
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

	// Archetype 3: cross-city mismatched street and locality/postcode pairs.
	const seedsByCountry = new Map<string, SeedStreetRecord[]>()

	for (const item of allSeeds) {
		const list = seedsByCountry.get(item.country)

		if (list != null) {
			list.push(item)
		} else {
			seedsByCountry.set(item.country, [item])
		}
	}

	for (const regionKey of regionKeys) {
		if (countsByArchetype.cross_city_mismatch >= perArchetypeQuota) break

		const handle = handleByRegion.get(regionKey)!
		const targetSeeds = seedsByHandle.get(regionKey)!
		const sameCountryPool = seedsByCountry.get(handle.country) ?? []

		const donorPool = sameCountryPool.filter(
			(donor) => donor.regionKey !== regionKey || donor.postcodeScope !== targetSeeds[0]?.postcodeScope
		)

		if (!donorPool.length) continue

		const regionCap = Math.ceil(perArchetypeQuota / regionKeys.length) + 15
		let producedInRegion = 0

		using lookupDB = new DatabaseClient<Record<string, never>>(handle.lookupPath, { readOnly: true })

		for (let i = 0; i < targetSeeds.length; i++) {
			if (countsByArchetype.cross_city_mismatch >= perArchetypeQuota || producedInRegion >= regionCap) break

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

				// Require distinct prefix/postcode regions when donors share the same country DB (FR / NO).
				if (donor.regionKey === target.regionKey && donor.postcode.slice(0, 2) === target.postcode.slice(0, 2)) {
					continue
				}

				if (verifyStreetAbsentInScope(lookupDB, target.postcodeScope, target.localityScope, donor.streetKey)) {
					if (
						pushHardNegative({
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
	}
}
