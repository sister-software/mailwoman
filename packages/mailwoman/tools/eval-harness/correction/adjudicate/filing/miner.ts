// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Mailwoman-free zero-ODbL real-filing typo miner.
 *
 * Cross-joins zero-ODbL public filings against installed address registers.
 * Mines single-target edit-1 street, locality, and postcode repairs.
 *
 * Quarantines `v2` split collisions via SHA-256 digests.
 * Makes zero calls to the Mailwoman parser, geocoder, or ranker.
 */

import { foldLatinNonNFKD } from "@mailwoman/codex/names/script-folds"
import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { oneEditDistance } from "@mailwoman/match/comparators"
import { canonicalStreetKey } from "@mailwoman/resolver-wof-sqlite/labels/street/canonical"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	normalizeHouseNumberForKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { dirname, PathBuilder, type PathBuilderLike } from "path-ts"

import {
	formatMinedRepairsSpotCheckCSV,
	formatMinedRepairsSpotCheckMarkdown,
	selectMinedRepairSpotCheckSample,
} from "#tools/eval-harness/correction/adjudicate/filing/report"
import {
	checkSplitQuarantineCollision,
	emptySplitQuarantineIndex,
	iterateFilingSource,
	loadV2SplitQuarantineIndex,
} from "#tools/eval-harness/correction/adjudicate/filing/sources"
import {
	type FilingMinerOptions,
	type FilingMinerSummary,
	FilingRepairType,
	type FilingSourceSpec,
	type MinedFilingRepairCandidate,
	type StructuredFilingRecord,
} from "#tools/eval-harness/correction/adjudicate/filing/types"
import {
	BlindedAddressMatchBasis,
	type BlindedAddressRegisterCandidate,
	type BlindedRegisterLookup,
	type OpenAddressRegionDBs,
	openBlindedRegisterLookup,
} from "#tools/eval-harness/correction/adjudicate/register/lookup"
import {
	postcodeComparisonCore,
	hasDoubledCountryPostcodePrefix,
	normalizeAddressRegisterPostcodeScope,
	resolveAddressRegisterCountry,
} from "#tools/eval-harness/correction/adjudicate/register/postcode"
import {
	findScopedEdit1StreetCandidates,
	isGermanicNordicDigraphVariant,
	isNumericOnlySingleEdit,
	isPostalBoxOrSpecialPostcodeConvention,
	isPrepositionOrContractionOnlyDifference,
	isPunctuationOrWhitespaceOnlyDifference,
	lookupAliasStreetsByCanon,
	MIN_LOCALITY_EDIT1_LENGTH,
	normalizeLocalityForComparison,
	postcodeScopeExistsInRegion,
	queryKeyTableAddressIDs,
	streetExistsInLocalityScope,
} from "#tools/eval-harness/correction/adjudicate/register/queries"
import { checkZeroODbLRankerSplitRow } from "#tools/eval-harness/correction/ranker/train"
import {
	AtlasSearchableStatus,
	canonicalCorrectionAddressKey,
	classifyAddressScript,
	CorrectionCategory,
	CorrectionEvalCaseSchema,
	type ExpectedComponents,
	FieldChangeKind,
	foldCorrectionInputText,
	type RealCorrectionSplit,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"
import { checkZeroODbLSourceAdmission } from "#tools/training/span-embed/pairs/policy"

/**
 * Default target count of diverse real Latin repair candidates.
 */
export const DEFAULT_MINER_TARGET_COUNT = 550

/**
 * Default per-country cap to preserve international diversity.
 */
export const DEFAULT_MAX_PER_COUNTRY = 55

/**
 * Default per-country and per-repair-type cap to balance street, locality, and postcode typos.
 */
export const DEFAULT_MAX_PER_COUNTRY_REPAIR_TYPE = 28

/**
 * Default cap on mined candidates sharing one canonical street in a postcode scope.
 */
export const DEFAULT_MAX_PER_STREET = 2

/**
 * Default fixed-seed spot-check sample size for human inspection.
 */
export const DEFAULT_MINER_SPOT_CHECK_COUNT = 40

/**
 * Default fixed seed for selecting the 40-row mined-repair spot-check sample.
 */
export const DEFAULT_MINER_SPOT_CHECK_SEED = "mailwoman-v2.1-mined-repairs-spot-check-2026-12-23"

const MIN_POSTCODE_EDIT1_LENGTH = 4
const MAX_ACCEPTABLE_RECORD_IDS = 5
const MAX_REGIONS_PER_FILING_QUERY = 4
const KEY_PROBE_LIMIT = 10

interface DetectedFilingRepair {
	readonly repairType: FilingRepairType
	readonly field: "street" | "locality" | "postcode"
	readonly from: string
	readonly to: string
	readonly kind: FieldChangeKind
	readonly matchedRecords: readonly BlindedAddressRegisterCandidate[]
	readonly streetCapKey: string
}

function emptyRepairTypeCounts(): Record<FilingRepairType, number> {
	return {
		street_typo_edit1: 0,
		locality_typo_edit1: 0,
		postcode_typo_edit1: 0,
	}
}

function collectExactPostcodeMatches(params: {
	readonly session: BlindedRegisterLookup
	readonly openHandles: readonly OpenAddressRegionDBs[]
	readonly country: string
	readonly postcodeScope: string
	readonly streetKey: string
	readonly numberKey: string
	readonly canonicalKey: string | null
}): BlindedAddressRegisterCandidate[] {
	const { session, openHandles, country, postcodeScope, streetKey, numberKey, canonicalKey } = params
	const matches: BlindedAddressRegisterCandidate[] = []

	if (!postcodeScope.length) return matches

	for (const handle of openHandles) {
		let ids = queryKeyTableAddressIDs(handle, "key_postcode", postcodeScope, [streetKey], numberKey, KEY_PROBE_LIMIT)

		if (!ids.length && canonicalKey != null) {
			const aliases = lookupAliasStreetsByCanon(handle, "street_alias_postcode", postcodeScope, canonicalKey)

			if (aliases.length) {
				ids = queryKeyTableAddressIDs(handle, "key_postcode", postcodeScope, aliases, numberKey, KEY_PROBE_LIMIT)
			}
		}

		for (const addressID of ids) {
			const detail = session.readAddressDetail(handle, addressID, BlindedAddressMatchBasis.KeyPostcode, country)

			if (detail != null) {
				matches.push(detail)
			}
		}
	}

	return matches
}

function collectExactLocalityMatches(params: {
	readonly session: BlindedRegisterLookup
	readonly openHandles: readonly OpenAddressRegionDBs[]
	readonly country: string
	readonly localityScope: string
	readonly streetKey: string
	readonly numberKey: string
	readonly canonicalKey: string | null
}): BlindedAddressRegisterCandidate[] {
	const { session, openHandles, country, localityScope, streetKey, numberKey, canonicalKey } = params
	const matches: BlindedAddressRegisterCandidate[] = []

	if (!localityScope.length) return matches

	for (const handle of openHandles) {
		const streetKeys = new Set<string>([streetKey])

		if (canonicalKey != null) {
			for (const alias of lookupAliasStreetsByCanon(handle, "street_alias_locality", localityScope, canonicalKey)) {
				streetKeys.add(alias)
			}
		}

		const ids = queryKeyTableAddressIDs(
			handle,
			"key_locality",
			localityScope,
			[...streetKeys],
			numberKey,
			KEY_PROBE_LIMIT
		)

		for (const addressID of ids) {
			const detail = session.readAddressDetail(handle, addressID, BlindedAddressMatchBasis.KeyLocality, country)

			if (detail != null) {
				matches.push(detail)
			}
		}
	}

	return matches
}

function checkLocalityEdit1Repair(params: {
	readonly session: BlindedRegisterLookup
	readonly exactPostcodeMatches: readonly BlindedAddressRegisterCandidate[]
	readonly country: string
	readonly postcodeScope: string
	readonly localityScope: string
	readonly rawLocality: string
	readonly foldedWrittenLocality: string
	readonly writtenCanonKey: string
	readonly checkOverlap: () => boolean
}): DetectedFilingRepair | null {
	const {
		session,
		exactPostcodeMatches,
		country,
		postcodeScope,
		localityScope,
		rawLocality,
		foldedWrittenLocality,
		writtenCanonKey,
		checkOverlap,
	} = params

	if (foldedWrittenLocality.length < MIN_LOCALITY_EDIT1_LENGTH) return null

	if (
		exactPostcodeMatches.some(
			(record) => record.locality == null || normalizeLocalityForComparison(record.locality) === foldedWrittenLocality
		)
	) {
		return null
	}

	const distinctRegisterLocalities = new Map<string, string>()

	for (const record of exactPostcodeMatches) {
		if (!record.locality) continue

		const folded = normalizeLocalityForComparison(record.locality)

		if (folded.length && !distinctRegisterLocalities.has(folded)) {
			distinctRegisterLocalities.set(folded, record.locality)
		}
	}

	if (distinctRegisterLocalities.size !== 1) return null

	const [[foldedRegLoc, rawRegLoc]] = [...distinctRegisterLocalities.entries()] as [[string, string]]

	if (
		foldedRegLoc.length < MIN_LOCALITY_EDIT1_LENGTH ||
		oneEditDistance(foldedWrittenLocality, foldedRegLoc) !== 1 ||
		isNumericOnlySingleEdit(foldedWrittenLocality, foldedRegLoc) ||
		isPunctuationOrWhitespaceOnlyDifference(foldedWrittenLocality, foldedRegLoc) ||
		isGermanicNordicDigraphVariant(foldedWrittenLocality, foldedRegLoc) ||
		isPrepositionOrContractionOnlyDifference(foldedWrittenLocality, foldedRegLoc) ||
		session.areZeroODbLPlaceAliases(country, rawLocality, rawRegLoc)
	) {
		return null
	}

	if (localityScope.length && checkOverlap()) return null

	return {
		repairType: FilingRepairType.LocalityTypoEdit1,
		field: "locality",
		from: rawLocality,
		to: rawRegLoc,
		kind: FieldChangeKind.LocalityRepair,
		matchedRecords: exactPostcodeMatches,
		streetCapKey: `${country}|${postcodeScope}|${writtenCanonKey}`,
	}
}

function checkInvalidPostcodeEdit1Repair(params: {
	readonly session: BlindedRegisterLookup
	readonly exactLocalityMatches: readonly BlindedAddressRegisterCandidate[]
	readonly country: string
	readonly registerCountry: string
	readonly rawInput: string
	readonly rawPostcode: string
	readonly locale: ReturnType<typeof streetLocaleForCountry>
}): DetectedFilingRepair | null {
	const { session, exactLocalityMatches, country, registerCountry, rawInput, rawPostcode, locale } = params

	if (hasDoubledCountryPostcodePrefix(registerCountry, rawInput)) return null

	const compactWrittenPC = postcodeComparisonCore(registerCountry, rawPostcode)

	if (compactWrittenPC.length < MIN_POSTCODE_EDIT1_LENGTH) return null

	if (session.hasZeroODbLPostcode(country, rawPostcode)) return null

	const distinctRegisterPostcodes = new Map<string, string>()

	for (const record of exactLocalityMatches) {
		if (!record.postcode) continue

		const compactRegPC = postcodeComparisonCore(registerCountry, record.postcode)

		if (compactRegPC.length && !distinctRegisterPostcodes.has(compactRegPC)) {
			distinctRegisterPostcodes.set(compactRegPC, record.postcode)
		}
	}

	if (distinctRegisterPostcodes.size !== 1) return null

	const [[compactRegPC, rawRegPC]] = [...distinctRegisterPostcodes.entries()] as [[string, string]]

	if (
		compactRegPC.length < MIN_POSTCODE_EDIT1_LENGTH ||
		compactWrittenPC === compactRegPC ||
		compactWrittenPC.replace(/^0+/u, "") === compactRegPC.replace(/^0+/u, "") ||
		oneEditDistance(compactWrittenPC, compactRegPC) !== 1 ||
		isPostalBoxOrSpecialPostcodeConvention(compactWrittenPC, compactRegPC)
	) {
		return null
	}

	const primary = exactLocalityMatches[0]!
	const regPostcodeScope = normalizeAddressRegisterPostcodeScope(registerCountry, rawRegPC)

	return {
		repairType: FilingRepairType.PostcodeTypoEdit1,
		field: "postcode",
		from: rawPostcode,
		to: rawRegPC,
		kind: FieldChangeKind.PostcodeRepair,
		matchedRecords: exactLocalityMatches,
		streetCapKey: `${country}|${regPostcodeScope}|${canonicalStreetKey(primary.streetRaw, locale).key}`,
	}
}

/**
 * Evaluates one structured filing record directly against installed zero-ODbL national address registers.
 *
 * Returns a verifiable single-target edit-1 repair when all uniqueness invariants hold, else `null`.
 */
export function evaluateFilingAgainstRegister(
	session: BlindedRegisterLookup,
	filing: StructuredFilingRecord
): DetectedFilingRepair | null {
	const country = filing.country.trim().toUpperCase()
	const registerCountry = resolveAddressRegisterCountry(country)
	const regions = session.selectRegionsForQuery(country, filing.region)

	if (!regions.length || regions.length > MAX_REGIONS_PER_FILING_QUERY) return null

	const rawStreet = filing.street.trim()
	const rawNumber = filing.houseNumber.trim()
	const rawLocality = filing.locality.trim()
	const rawPostcode = filing.postcode.trim()

	if (!rawStreet.length || !rawNumber.length) return null

	const locale = streetLocaleForCountry(registerCountry)
	const streetKey = normalizeStreetForKeyLocale(rawStreet, locale) || foldKeyText(rawStreet)
	const numberKey = normalizeHouseNumberForKey(rawNumber, locale) || rawNumber
	const postcodeScope = rawPostcode ? normalizeAddressRegisterPostcodeScope(registerCountry, rawPostcode) : ""
	const localityScope = rawLocality ? normalizeLocalityForKey(rawLocality) || foldKeyText(rawLocality) : ""
	const writtenCanon = canonicalStreetKey(rawStreet, locale)
	const canonicalKey = writtenCanon.thoroughfareClass != null ? writtenCanon.key : null
	const foldedWrittenLocality = rawLocality ? normalizeLocalityForComparison(rawLocality) : ""

	const openHandles = regions
		.map((meta) => session.openRegion(meta))
		.filter((handle) => handle.allowedSourcesByID.size > 0)

	if (!openHandles.length) return null

	const exactPostcodeMatches = collectExactPostcodeMatches({
		session,
		openHandles,
		country,
		postcodeScope,
		streetKey,
		numberKey,
		canonicalKey,
	})

	const checkOverlap = (): boolean =>
		openHandles.some((handle) => streetExistsInLocalityScope(handle, localityScope, streetKey))

	if (exactPostcodeMatches.length) {
		return checkLocalityEdit1Repair({
			session,
			exactPostcodeMatches,
			country,
			postcodeScope,
			localityScope,
			rawLocality,
			foldedWrittenLocality,
			writtenCanonKey: writtenCanon.key,
			checkOverlap,
		})
	}

	const postcodeExistsAnyRegion =
		Boolean(postcodeScope.length) && openHandles.some((handle) => postcodeScopeExistsInRegion(handle, postcodeScope))

	if (postcodeScope.length && !postcodeExistsAnyRegion && localityScope.length) {
		const exactLocalityMatches = collectExactLocalityMatches({
			session,
			openHandles,
			country,
			localityScope,
			streetKey,
			numberKey,
			canonicalKey,
		})

		if (!exactLocalityMatches.length) return null

		return checkInvalidPostcodeEdit1Repair({
			session,
			exactLocalityMatches,
			country,
			registerCountry,
			rawInput: filing.input,
			rawPostcode,
			locale,
		})
	}

	if (!postcodeScope.length || !postcodeExistsAnyRegion) return null

	const { edit1AtPremiseByCanon, scopeCompetingCanons, scopeTruncated } = findScopedEdit1StreetCandidates({
		session,
		regions,
		country,
		postcodeScope,
		numberKey,
		writtenCanon,
		locale,
		rejectNumericOnlyDiff: true,
	})

	if (edit1AtPremiseByCanon.size !== 1 || scopeTruncated || scopeCompetingCanons.size > 1) return null

	const [[candCanonKey, matchedRecords]] = [...edit1AtPremiseByCanon.entries()] as [
		[string, BlindedAddressRegisterCandidate[]],
	]

	const primary = matchedRecords[0]!
	const primaryCanon = canonicalStreetKey(primary.streetRaw, locale)
	const foldedWrittenStreet = foldKeyText(foldLatinNonNFKD(rawStreet))
	const foldedRegisterStreet = foldKeyText(foldLatinNonNFKD(primary.streetRaw))

	if (
		foldedWrittenStreet === foldedRegisterStreet ||
		isPunctuationOrWhitespaceOnlyDifference(foldedWrittenStreet, foldedRegisterStreet) ||
		isPunctuationOrWhitespaceOnlyDifference(writtenCanon.core, primaryCanon.core) ||
		isGermanicNordicDigraphVariant(writtenCanon.core, primaryCanon.core)
	) {
		return null
	}

	const primaryStreetKey = normalizeStreetForKeyLocale(primary.streetRaw, locale) || foldKeyText(primary.streetRaw)

	if (
		foldedWrittenLocality.length &&
		primary.locality != null &&
		normalizeLocalityForComparison(primary.locality) !== foldedWrittenLocality &&
		!openHandles.some((handle) => streetExistsInLocalityScope(handle, localityScope, primaryStreetKey))
	) {
		return null
	}

	return {
		repairType: FilingRepairType.StreetTypoEdit1,
		field: "street",
		from: rawStreet,
		to: primary.streetRaw,
		kind: FieldChangeKind.CanonicalRewrite,
		matchedRecords,
		streetCapKey: `${country}|${postcodeScope}|${candCanonKey}`,
	}
}

function buildMinedCandidate(filing: StructuredFilingRecord, repair: DetectedFilingRepair): MinedFilingRepairCandidate {
	const primary = repair.matchedRecords[0]!

	const writtenComponents: ExpectedComponents = {
		...(filing.venue ? { venue: filing.venue } : {}),
		house_number: filing.houseNumber,
		street: filing.street,
		...(filing.locality ? { locality: filing.locality } : {}),
		...(filing.region ? { region: filing.region } : {}),
		...(filing.postcode ? { postcode: filing.postcode } : {}),
	}

	const repairedComponents: ExpectedComponents = {
		...writtenComponents,
		[repair.field]: repair.to,
	}

	const writtenAddressKey = canonicalCorrectionAddressKey({
		country: filing.country,
		components: writtenComponents,
	})

	const repairedAddressKey = canonicalCorrectionAddressKey({
		country: filing.country,
		components: repairedComponents,
	})

	const digest = sha256Hex(
		`${filing.filingSource}|${repair.repairType}|${filing.country}|${writtenAddressKey ?? filing.input}`
	).slice(0, 12)

	const caseID = `mined-filing:${repair.repairType}:${filing.country.toLowerCase()}:${digest}`
	const entityGroupID = `filing:${filing.filingSource}:${filing.filingRecordID}`

	const acceptableRecordIDs = [...new Set(repair.matchedRecords.map((record) => record.recordID))].slice(
		0,
		MAX_ACCEPTABLE_RECORD_IDS
	)

	const registerSourceDate = `addresses-${primary.regionKey} ${primary.releaseDate}`

	const linkedAliasGroupIDs = [
		`filing-target:${filing.country.toLowerCase()}:${sha256Hex(repairedAddressKey ?? primary.recordID).slice(0, 12)}`,
	]

	const candidate: MinedFilingRepairCandidate = {
		caseID,
		source: `mined-${filing.filingSource}`,
		input: filing.input,
		country: filing.country,
		script: classifyAddressScript(filing.input),
		category: CorrectionCategory.MixedError,
		entityGroupID,
		linkedAliasGroupIDs,
		acceptableRecordIDs,
		expectAbstain: false,
		acceptableFieldChanges: [
			{
				field: repair.field,
				from: repair.from,
				to: repair.to,
				kind: repair.kind,
			},
		],
		expectedComponents: repairedComponents,
		addressKey: writtenAddressKey,
		atlas_searchable: AtlasSearchableStatus.Searchable,
		atlasEvidence: `register_verified:${primary.regionKey}:${primary.releaseDate}:${repair.repairType}`,
		trainingExposure: TrainingExposureStatus.Unknown,
		trainingExposureEvidence: `mined_from_${filing.filingSource}_register_crossjoin`,
		pinnedSplit: null,
		notes: `repairType=${repair.repairType}; filingSource=${filing.filingSource}; register=${registerSourceDate}`,
		repairType: repair.repairType,
		registerSourceDate,
		provenance: {
			filingSource: filing.filingSource,
			filingLicense: filing.filingLicense,
			filingRecordID: filing.filingRecordID,
			registerSource: primary.source,
			registerLicense: primary.license,
			registerRegionKey: primary.regionKey,
			registerReleaseDate: primary.releaseDate,
		},
	}

	CorrectionEvalCaseSchema.parse(candidate)

	return candidate
}

/**
 * Mines real, human-typed, single-target edit-1 repairs from zero-ODbL public filing sources.
 *
 * Quarantines all `v2` split collisions through SHA-256 digests without reading `confirm` labels.
 */
export async function mineFilingTypoRepairs(
	sources: readonly FilingSourceSpec[],
	options: FilingMinerOptions = {}
): Promise<{
	readonly candidates: MinedFilingRepairCandidate[]
	readonly spotCheck: MinedFilingRepairCandidate[]
	readonly summary: FilingMinerSummary
}> {
	for (const spec of sources) {
		const refusal = checkZeroODbLSourceAdmission({
			source: spec.sourceID,
			license: spec.license,
		})

		if (refusal != null) {
			throw new Error(`filing source "${spec.sourceID}" refused by zero-ODbL admission: ${refusal}`)
		}
	}

	const targetCount = options.targetCount ?? DEFAULT_MINER_TARGET_COUNT
	const maxPerCountry = options.maxPerCountry ?? DEFAULT_MAX_PER_COUNTRY
	const maxPerCountryRepairType = options.maxPerCountryRepairType ?? DEFAULT_MAX_PER_COUNTRY_REPAIR_TYPE
	const maxPerStreet = options.maxPerStreet ?? DEFAULT_MAX_PER_STREET
	const scriptFilter = options.scriptFilter === undefined ? "Latin" : options.scriptFilter
	const spotCheckSampleSize = options.spotCheckSampleSize ?? DEFAULT_MINER_SPOT_CHECK_COUNT
	const spotCheckSeed = options.spotCheckSeed ?? DEFAULT_MINER_SPOT_CHECK_SEED

	const quarantineIndex =
		options.v2SplitsDir != null ? await loadV2SplitQuarantineIndex(options.v2SplitsDir) : emptySplitQuarantineIndex()

	using session = await openBlindedRegisterLookup(options.dataRoot != null ? { dataRoot: options.dataRoot } : {})

	const candidates: MinedFilingRepairCandidate[] = []
	const scannedBySource: Record<string, number> = {}
	let scannedFilings = 0

	const byRepairType = emptyRepairTypeCounts()
	const byCountry: Record<string, number> = {}
	const byCountryAndRepairType: Record<string, Record<FilingRepairType, number>> = {}
	const byFilingSource: Record<string, number> = {}
	const streetCounts = new Map<string, number>()

	const quarantinedCollisionsBySplit: Record<RealCorrectionSplit, number> = {
		train: 0,
		calibration: 0,
		dev: 0,
		confirm: 0,
	}

	const seenEntityGroups = new Set<string>()
	const seenFoldedTexts = new Set<string>()
	const seenAddressKeys = new Set<string>()

	for (const spec of sources) {
		if (candidates.length >= targetCount) break

		let sourceScanned = 0

		for await (const filing of iterateFilingSource(spec)) {
			if (candidates.length >= targetCount) break

			sourceScanned += 1
			scannedFilings += 1

			if (!session.hasAddressRegister(filing.country)) continue

			if ((byCountry[filing.country] ?? 0) >= maxPerCountry) continue

			if (scriptFilter != null && classifyAddressScript(filing.input) !== scriptFilter) continue

			const repair = evaluateFilingAgainstRegister(session, filing)

			if (repair == null) continue

			const countryTypeCounts = (byCountryAndRepairType[filing.country] ??= emptyRepairTypeCounts())

			if (countryTypeCounts[repair.repairType] >= maxPerCountryRepairType) continue

			if ((streetCounts.get(repair.streetCapKey) ?? 0) >= maxPerStreet) continue

			const candidate = buildMinedCandidate(filing, repair)

			if (checkZeroODbLRankerSplitRow(candidate) != null) continue

			const foldedInput = foldCorrectionInputText(candidate.input)

			const repairedAddressKey = canonicalCorrectionAddressKey({
				country: candidate.country,
				components: candidate.expectedComponents,
			})

			const repairedInput = candidate.input.replace(repair.from, repair.to)
			const foldedRepairedInput = foldCorrectionInputText(repairedInput)

			if (
				seenEntityGroups.has(candidate.entityGroupID) ||
				seenFoldedTexts.has(foldedInput) ||
				(candidate.addressKey != null && seenAddressKeys.has(candidate.addressKey)) ||
				(repairedAddressKey != null && seenAddressKeys.has(repairedAddressKey))
			) {
				continue
			}

			const collidedSplit = checkSplitQuarantineCollision(quarantineIndex, {
				groupIDs: [candidate.entityGroupID, ...candidate.linkedAliasGroupIDs],
				foldedTexts: [foldedInput, foldedRepairedInput],
				addressKeys: [candidate.addressKey ?? "", repairedAddressKey ?? ""],
			})

			if (collidedSplit != null) {
				quarantinedCollisionsBySplit[collidedSplit] += 1

				continue
			}

			seenEntityGroups.add(candidate.entityGroupID)
			seenFoldedTexts.add(foldedInput)

			if (candidate.addressKey != null) {
				seenAddressKeys.add(candidate.addressKey)
			}

			if (repairedAddressKey != null) {
				seenAddressKeys.add(repairedAddressKey)
			}

			streetCounts.set(repair.streetCapKey, (streetCounts.get(repair.streetCapKey) ?? 0) + 1)
			byRepairType[repair.repairType] += 1
			byCountry[candidate.country] = (byCountry[candidate.country] ?? 0) + 1
			countryTypeCounts[repair.repairType] += 1
			byFilingSource[filing.filingSource] = (byFilingSource[filing.filingSource] ?? 0) + 1

			candidates.push(candidate)
		}

		scannedBySource[spec.sourceID] = (scannedBySource[spec.sourceID] ?? 0) + sourceScanned
	}

	candidates.sort((left, right) => left.caseID.localeCompare(right.caseID))

	const spotCheck = selectMinedRepairSpotCheckSample(candidates, spotCheckSampleSize, spotCheckSeed)

	const sortedByCountry: Record<string, number> = {}

	for (const key of Object.keys(byCountry).toSorted()) {
		sortedByCountry[key] = byCountry[key]!
	}

	const sortedByCountryAndRepairType: Record<string, Record<FilingRepairType, number>> = {}

	for (const key of Object.keys(byCountryAndRepairType).toSorted()) {
		if ((byCountry[key] ?? 0) > 0) {
			sortedByCountryAndRepairType[key] = byCountryAndRepairType[key]!
		}
	}

	const totalQuarantinedCollisions =
		quarantinedCollisionsBySplit.train +
		quarantinedCollisionsBySplit.calibration +
		quarantinedCollisionsBySplit.dev +
		quarantinedCollisionsBySplit.confirm

	return {
		candidates,
		spotCheck,
		summary: {
			scannedFilings,
			scannedBySource,
			minedCount: candidates.length,
			byRepairType,
			byCountry: sortedByCountry,
			byCountryAndRepairType: sortedByCountryAndRepairType,
			byFilingSource,
			quarantinedCollisionsBySplit,
			totalQuarantinedCollisions,
			spotCheckRowCount: spotCheck.length,
			spotCheckSeed,
		},
	}
}

/**
 * Runs the full file-based zero-ODbL real-filing typo miner and writes all output artifacts.
 */
export async function runFilingTypoMinerPipeline(params: {
	readonly sources: readonly FilingSourceSpec[]
	readonly outDir: PathBuilderLike
	readonly appendReviewMarkdownPath?: PathBuilderLike | null
	readonly options?: FilingMinerOptions
}): Promise<{
	readonly repairsPath: PathBuilder
	readonly summaryPath: PathBuilder
	readonly spotCheckCSVPath: PathBuilder
	readonly reviewMarkdownPath: PathBuilder | null
	readonly summary: FilingMinerSummary
}> {
	const { candidates, spotCheck, summary } = await mineFilingTypoRepairs(params.sources, params.options)
	const outDir = PathBuilder.from(params.outDir)

	await makeDirectories(outDir)

	const repairsPath = outDir("mined-latin-repairs.jsonl")
	const summaryPath = outDir("mined-repairs-summary.json")
	const spotCheckCSVPath = outDir("mined-repairs-spot-check.csv")

	const repairsText = candidates.length ? `${candidates.map((item) => stringifyJSON(item)).join("\n")}\n` : ""
	const spotCheckCSVText = formatMinedRepairsSpotCheckCSV(spotCheck)

	await writeLocalTextFile(repairsText, repairsPath)
	await writeLocalJSONFileAtomically(summary, summaryPath)
	await writeLocalTextFile(spotCheckCSVText, spotCheckCSVPath)

	let reviewMarkdownPath: PathBuilder | null = null

	if (params.appendReviewMarkdownPath != null) {
		reviewMarkdownPath = PathBuilder.from(params.appendReviewMarkdownPath)

		const section = formatMinedRepairsSpotCheckMarkdown({
			summary,
			spotCheck,
			outputPath: repairsPath.toString(),
		})

		await makeDirectories(dirname(reviewMarkdownPath))

		const marker = "## Zero-ODbL Real-Filing Typo Miner Summary"
		let base = ""

		if (await pathExists(reviewMarkdownPath)) {
			const existing = await readLocalTextFile(reviewMarkdownPath)
			const idx = existing.indexOf(marker)

			base = (idx !== -1 ? existing.slice(0, idx) : existing).trimEnd()
		}

		const combined = base.length ? `${base}\n\n---\n\n${section}` : section

		await writeLocalTextFile(combined, reviewMarkdownPath)
	}

	return {
		repairsPath,
		summaryPath,
		spotCheckCSVPath,
		reviewMarkdownPath,
		summary,
	}
}
