// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Premise-level register verification helpers used by {@link triageBlindedAdjudicationRow}.
 *
 * Classifies premise rows strictly against installed zero-ODbL national address registers
 * and Who's On First `candidate.db` without consulting any Mailwoman model.
 */

import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { oneEditDistance } from "@mailwoman/match/comparators"
import {
	canonicalStreetKey,
	type CanonicalStreetKey,
	MIN_BARE_CORE_LENGTH,
} from "@mailwoman/resolver-wof-sqlite/labels/street/canonical"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	normalizeHouseNumberForKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	type StreetLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"

import {
	type AddressRegionHandleMeta,
	BlindedAddressMatchBasis,
	type BlindedAddressRegisterCandidate,
	type BlindedRegisterLookup,
	type BlindedWOFCandidate,
	readExpectedComponent,
} from "#tools/eval-harness/correction/adjudicate/register/lookup"
import {
	postcodeComparisonCore,
	normalizeAddressRegisterPostcodeScope,
	resolveAddressRegisterCountry,
} from "#tools/eval-harness/correction/adjudicate/register/postcode"
import {
	lookupAliasStreetsByCanon,
	distinctStreetsInPostcodeScope,
	findScopedEdit1StreetCandidates,
	localityScopeExistsInRegion,
	MIN_LOCALITY_EDIT1_LENGTH,
	normalizeLocalityForComparison,
	postcodeAndLocalityOverlapInRegion,
	postcodeScopeExistsInRegion,
	queryKeyTableAddressIDs,
	streetExistsInPostcodeScope,
} from "#tools/eval-harness/correction/adjudicate/register/queries"
import {
	type BlindedTriageInputRow,
	RegisterTriageBucket,
	type RegisterTriageRowResult,
	type TriageCandidateRepair,
	type TriageRegisterEvidenceRecord,
} from "#tools/eval-harness/correction/adjudicate/register/types"
import { type ExpectedComponents, FieldChangeKind } from "#tools/eval-harness/correction/schema"

const MAX_EVIDENCE_RECORDS = 5
const KEY_MATCH_PROBE_LIMIT = 10
const WOF_FALLBACK_PROBE_LIMIT = 3

interface PremiseNormalizedFields {
	readonly country: string
	readonly registerCountry: string
	readonly locale: StreetLocale
	readonly rawStreet: string
	readonly rawNumber: string
	readonly rawPostcode: string
	readonly rawLocality: string
	readonly streetKey: string
	readonly numberKey: string
	readonly postcodeScope: string
	readonly localityScope: string
	readonly writtenCanon: CanonicalStreetKey | null
	readonly foldedWrittenLocality: string
}

interface PremiseScanAccumulator {
	readonly exactPostcodeRecords: BlindedAddressRegisterCandidate[]
	readonly exactLocalityRecords: BlindedAddressRegisterCandidate[]
	postcodeExistsAnyRegion: boolean
	localityExistsAnyRegion: boolean
	postcodeLocalityOverlapAnyRegion: boolean
	streetExistsInPostcodeAnyRegion: boolean
}

/**
 * Formats one address-layer candidate into compact dated register evidence.
 */
export function summarizeRegisterEvidence(record: BlindedAddressRegisterCandidate): TriageRegisterEvidenceRecord {
	const parts = [record.number, record.streetRaw, record.locality, record.region, record.postcode]
		.filter((part): part is string => part != null && part.trim().length > 0)
		.join(", ")

	return {
		register: "address_layer",
		recordID: record.recordID,
		source: record.source,
		releaseDate: record.releaseDate,
		summary: `${parts} [${record.matchBasis}]`,
	}
}

/**
 * Formats one Who's On First `candidate.db` row into compact register evidence.
 */
export function formatWOFEvidence(record: BlindedWOFCandidate): TriageRegisterEvidenceRecord {
	const parents = record.parentNames.length ? ` (${record.parentNames.join(" > ")})` : ""

	return {
		register: "wof_candidate",
		recordID: record.recordID,
		source: "wof:candidate.db",
		releaseDate: "wof-upstream",
		summary: `${record.name}${parents} [${record.placetype}, ${record.country}]`,
	}
}

/**
 * Concatenates street component tags from {@link ExpectedComponents} into one street string.
 */
export function extractRawStreet(components: ExpectedComponents | null | undefined): string {
	return [
		readExpectedComponent(components, "street_prefix"),
		readExpectedComponent(components, "street_prefix_particle"),
		readExpectedComponent(components, "street"),
		readExpectedComponent(components, "street_suffix"),
	]
		.filter((part): part is string => part != null)
		.join(" ")
		.trim()
}

/**
 * Builds one {@link RegisterTriageRowResult} with sorted consulted-register names.
 */
export function buildTriageRowResult(
	row: BlindedTriageInputRow,
	country: string,
	triageBucket: RegisterTriageBucket,
	triageReason: string,
	consulted: ReadonlySet<string>,
	registerRecords: readonly TriageRegisterEvidenceRecord[] = [],
	candidateRepair: TriageCandidateRepair | null = null
): RegisterTriageRowResult {
	return {
		caseID: row.caseID,
		country,
		stratum: row.stratum,
		currentCategory: row.currentCategory ?? null,
		input: row.input,
		triageBucket,
		triageReason,
		candidateRepair,
		registerRecords,
		consultedRegisters: [...consulted].toSorted(),
	}
}

function normalizePremiseFields(
	components: ExpectedComponents | null | undefined,
	country: string
): PremiseNormalizedFields {
	const registerCountry = resolveAddressRegisterCountry(country)
	const locale = streetLocaleForCountry(registerCountry)
	const rawStreet = extractRawStreet(components)
	const rawNumber = readExpectedComponent(components, "house_number") ?? ""
	const rawPostcode = readExpectedComponent(components, "postcode") ?? ""

	const rawLocality =
		readExpectedComponent(components, "locality") ?? readExpectedComponent(components, "dependent_locality") ?? ""

	const streetKey = rawStreet ? normalizeStreetForKeyLocale(rawStreet, locale) || foldKeyText(rawStreet) : ""
	const numberKey = rawNumber ? normalizeHouseNumberForKey(rawNumber, locale) || rawNumber.trim() : ""
	const postcodeScope = rawPostcode ? normalizeAddressRegisterPostcodeScope(registerCountry, rawPostcode) : ""
	const localityScope = rawLocality ? normalizeLocalityForKey(rawLocality) || foldKeyText(rawLocality) : ""
	const writtenCanon = rawStreet ? canonicalStreetKey(rawStreet, locale) : null
	const foldedWrittenLocality = rawLocality ? normalizeLocalityForComparison(rawLocality) : ""

	return {
		country,
		registerCountry,
		locale,
		rawStreet,
		rawNumber,
		rawPostcode,
		rawLocality,
		streetKey,
		numberKey,
		postcodeScope,
		localityScope,
		writtenCanon,
		foldedWrittenLocality,
	}
}

function findUnexpectedRegisterMatchesForAbsentRow(
	session: BlindedRegisterLookup,
	fields: PremiseNormalizedFields,
	regions: readonly AddressRegionHandleMeta[],
	consulted: Set<string>
): BlindedAddressRegisterCandidate[] {
	const matches: BlindedAddressRegisterCandidate[] = []

	for (const meta of regions) {
		const handle = session.openRegion(meta)

		if (!handle.allowedSourcesByID.size) continue

		consulted.add(`addresses:${meta.regionKey}:${meta.releaseDate}`)

		if (fields.streetKey.length && fields.numberKey.length) {
			if (fields.postcodeScope.length) {
				const postcodeStreets = new Set<string>([fields.streetKey])

				if (fields.writtenCanon?.thoroughfareClass != null) {
					for (const alias of lookupAliasStreetsByCanon(
						handle,
						"street_alias_postcode",
						fields.postcodeScope,
						fields.writtenCanon.key
					)) {
						postcodeStreets.add(alias)
					}
				}

				for (const id of queryKeyTableAddressIDs(
					handle,
					"key_postcode",
					fields.postcodeScope,
					[...postcodeStreets],
					fields.numberKey,
					WOF_FALLBACK_PROBE_LIMIT
				)) {
					const record = session.readAddressDetail(handle, id, BlindedAddressMatchBasis.KeyPostcode, fields.country)

					if (record != null) {
						matches.push(record)
					}
				}
			}

			if (fields.localityScope.length && !matches.length) {
				const localityStreets = new Set<string>([fields.streetKey])

				if (fields.writtenCanon?.thoroughfareClass != null) {
					for (const alias of lookupAliasStreetsByCanon(
						handle,
						"street_alias_locality",
						fields.localityScope,
						fields.writtenCanon.key
					)) {
						localityStreets.add(alias)
					}
				}

				for (const id of queryKeyTableAddressIDs(
					handle,
					"key_locality",
					fields.localityScope,
					[...localityStreets],
					fields.numberKey,
					WOF_FALLBACK_PROBE_LIMIT
				)) {
					const record = session.readAddressDetail(handle, id, BlindedAddressMatchBasis.KeyLocality, fields.country)

					if (record != null) {
						matches.push(record)
					}
				}
			}
		} else if (
			fields.postcodeScope.length &&
			fields.localityScope.length &&
			postcodeAndLocalityOverlapInRegion(handle, fields.postcodeScope, fields.localityScope)
		) {
			matches.push({
				register: "address_layer",
				recordID: `addresses:${meta.regionKey}:overlap:${fields.postcodeScope}:${fields.localityScope}`,
				source: meta.regionKey,
				license: null,
				releaseDate: meta.releaseDate,
				regionKey: meta.regionKey,
				country: fields.country,
				number: "",
				unit: null,
				streetRaw: "",
				locality: fields.rawLocality,
				region: null,
				postcode: fields.rawPostcode,
				lat: 0,
				lon: 0,
				matchBasis: BlindedAddressMatchBasis.KeyPostcode,
			})
		}

		if (matches.length) break
	}

	return matches
}

/**
 * Verifies a `verified_absent_from_register` row against installed address registers or WOF.
 */
export function triageVerifiedAbsentRow(
	session: BlindedRegisterLookup,
	row: BlindedTriageInputRow,
	country: string,
	regions: readonly AddressRegionHandleMeta[],
	consulted: Set<string>
): RegisterTriageRowResult {
	const fields = normalizePremiseFields(row.expectedComponents, country)

	if (regions.length) {
		const unexpectedMatches = findUnexpectedRegisterMatchesForAbsentRow(session, fields, regions, consulted)

		if (unexpectedMatches.length) {
			return buildTriageRowResult(
				row,
				country,
				RegisterTriageBucket.AmbiguousOrConflict,
				"absent_row_matched_authoritative_register",
				consulted,
				unexpectedMatches.slice(0, MAX_EVIDENCE_RECORDS).map(summarizeRegisterEvidence)
			)
		}

		return buildTriageRowResult(
			row,
			country,
			RegisterTriageBucket.AbsentConfirmed,
			"verified_absent_in_authoritative_register",
			consulted
		)
	}

	const probeTerms = [fields.rawLocality, readExpectedComponent(row.expectedComponents, "region") ?? ""].filter(
		(term) => term.length > 0
	)

	const wofHits = session.lookupWOFCandidatesForTerms(country, probeTerms, MAX_EVIDENCE_RECORDS)

	consulted.add("wof:candidate.db")

	const localityMatched =
		Boolean(fields.rawLocality.length) &&
		wofHits.some(
			(hit) => normalizeLocalityForComparison(hit.name) === normalizeLocalityForComparison(fields.rawLocality)
		)

	return buildTriageRowResult(
		row,
		country,
		localityMatched ? RegisterTriageBucket.AmbiguousOrConflict : RegisterTriageBucket.AbsentConfirmed,
		localityMatched ? "absent_row_matched_wof_candidate" : "verified_absent_in_wof_candidate",
		consulted,
		wofHits.slice(0, MAX_EVIDENCE_RECORDS).map(formatWOFEvidence)
	)
}

function scanRegionsForPremise(
	session: BlindedRegisterLookup,
	fields: PremiseNormalizedFields,
	regions: readonly AddressRegionHandleMeta[],
	consulted: Set<string>
): PremiseScanAccumulator {
	const acc: PremiseScanAccumulator = {
		exactPostcodeRecords: [],
		exactLocalityRecords: [],
		postcodeExistsAnyRegion: false,
		localityExistsAnyRegion: false,
		postcodeLocalityOverlapAnyRegion: false,
		streetExistsInPostcodeAnyRegion: false,
	}

	for (const meta of regions) {
		const handle = session.openRegion(meta)

		if (!handle.allowedSourcesByID.size) continue

		consulted.add(`addresses:${meta.regionKey}:${meta.releaseDate}`)

		const postcodeStreetKeys = new Set<string>()

		if (fields.streetKey.length) {
			postcodeStreetKeys.add(fields.streetKey)
		}

		if (fields.writtenCanon?.thoroughfareClass != null && fields.postcodeScope.length) {
			for (const alias of lookupAliasStreetsByCanon(
				handle,
				"street_alias_postcode",
				fields.postcodeScope,
				fields.writtenCanon.key
			)) {
				postcodeStreetKeys.add(alias)
			}
		}

		if (fields.postcodeScope.length && postcodeScopeExistsInRegion(handle, fields.postcodeScope)) {
			acc.postcodeExistsAnyRegion = true
		}

		if (fields.localityScope.length && localityScopeExistsInRegion(handle, fields.localityScope)) {
			acc.localityExistsAnyRegion = true
		}

		if (
			fields.postcodeScope.length &&
			fields.localityScope.length &&
			postcodeAndLocalityOverlapInRegion(handle, fields.postcodeScope, fields.localityScope)
		) {
			acc.postcodeLocalityOverlapAnyRegion = true
		}

		if (fields.postcodeScope.length && postcodeStreetKeys.size && fields.numberKey.length) {
			const ids = queryKeyTableAddressIDs(
				handle,
				"key_postcode",
				fields.postcodeScope,
				[...postcodeStreetKeys],
				fields.numberKey,
				KEY_MATCH_PROBE_LIMIT
			)

			for (const addressID of ids) {
				const record = session.readAddressDetail(
					handle,
					addressID,
					BlindedAddressMatchBasis.KeyPostcode,
					fields.country
				)

				if (record != null) {
					acc.exactPostcodeRecords.push(record)
				}
			}
		}

		if (
			fields.postcodeScope.length &&
			postcodeStreetKeys.size &&
			!acc.streetExistsInPostcodeAnyRegion &&
			streetExistsInPostcodeScope(handle, fields.postcodeScope, [...postcodeStreetKeys])
		) {
			acc.streetExistsInPostcodeAnyRegion = true
		}

		if (fields.localityScope.length && fields.streetKey.length && fields.numberKey.length) {
			const localityStreetKeys = new Set<string>([fields.streetKey])

			if (fields.writtenCanon?.thoroughfareClass != null) {
				for (const alias of lookupAliasStreetsByCanon(
					handle,
					"street_alias_locality",
					fields.localityScope,
					fields.writtenCanon.key
				)) {
					localityStreetKeys.add(alias)
				}
			}

			const ids = queryKeyTableAddressIDs(
				handle,
				"key_locality",
				fields.localityScope,
				[...localityStreetKeys],
				fields.numberKey,
				KEY_MATCH_PROBE_LIMIT
			)

			for (const addressID of ids) {
				const record = session.readAddressDetail(
					handle,
					addressID,
					BlindedAddressMatchBasis.KeyLocality,
					fields.country
				)

				if (record != null) {
					acc.exactLocalityRecords.push(record)
				}
			}
		}
	}

	return acc
}

function classifyExactPostcodeMatches(
	row: BlindedTriageInputRow,
	fields: PremiseNormalizedFields,
	acc: PremiseScanAccumulator,
	consulted: ReadonlySet<string>
): RegisterTriageRowResult {
	const evidence = acc.exactPostcodeRecords.slice(0, MAX_EVIDENCE_RECORDS).map(summarizeRegisterEvidence)

	if (!fields.foldedWrittenLocality.length || acc.postcodeLocalityOverlapAnyRegion) {
		return buildTriageRowResult(
			row,
			fields.country,
			RegisterTriageBucket.ExactClean,
			"exact_postcode_number_street_match",
			consulted,
			evidence
		)
	}

	const localityMatches = acc.exactPostcodeRecords.some(
		(record) =>
			record.locality == null || normalizeLocalityForComparison(record.locality) === fields.foldedWrittenLocality
	)

	if (localityMatches) {
		return buildTriageRowResult(
			row,
			fields.country,
			RegisterTriageBucket.ExactClean,
			"exact_postcode_number_street_match",
			consulted,
			evidence
		)
	}

	const distinctLocalities = new Map<string, string>()

	for (const record of acc.exactPostcodeRecords) {
		if (!record.locality) continue

		const folded = normalizeLocalityForComparison(record.locality)

		if (folded.length && !distinctLocalities.has(folded)) {
			distinctLocalities.set(folded, record.locality)
		}
	}

	if (distinctLocalities.size === 1 && fields.foldedWrittenLocality.length >= MIN_LOCALITY_EDIT1_LENGTH) {
		const [[foldedRegLoc, rawRegLoc]] = [...distinctLocalities.entries()] as [[string, string]]

		if (
			foldedRegLoc.length >= MIN_LOCALITY_EDIT1_LENGTH &&
			oneEditDistance(fields.foldedWrittenLocality, foldedRegLoc) === 1
		) {
			return buildTriageRowResult(
				row,
				fields.country,
				RegisterTriageBucket.SingleTypoCandidate,
				"unique_locality_edit1_typo",
				consulted,
				evidence,
				{
					field: "locality",
					from: fields.rawLocality,
					to: rawRegLoc,
					kind: FieldChangeKind.LocalityRepair,
				}
			)
		}
	}

	return buildTriageRowResult(
		row,
		fields.country,
		RegisterTriageBucket.AmbiguousOrConflict,
		"postcode_locality_conflict",
		consulted,
		evidence
	)
}

function classifyExactLocalityMatches(
	row: BlindedTriageInputRow,
	fields: PremiseNormalizedFields,
	acc: PremiseScanAccumulator,
	consulted: ReadonlySet<string>
): RegisterTriageRowResult {
	const evidence = acc.exactLocalityRecords.slice(0, MAX_EVIDENCE_RECORDS).map(summarizeRegisterEvidence)

	if (!fields.postcodeScope.length) {
		return buildTriageRowResult(
			row,
			fields.country,
			RegisterTriageBucket.ExactClean,
			"exact_locality_number_street_match",
			consulted,
			evidence
		)
	}

	if (acc.postcodeExistsAnyRegion) {
		return buildTriageRowResult(
			row,
			fields.country,
			RegisterTriageBucket.AmbiguousOrConflict,
			"valid_postcode_conflict",
			consulted,
			evidence
		)
	}

	const distinctPostcodes = new Map<string, string>()

	for (const record of acc.exactLocalityRecords) {
		if (!record.postcode) continue

		const compactRegPC = postcodeComparisonCore(fields.registerCountry, record.postcode)

		if (compactRegPC.length && !distinctPostcodes.has(compactRegPC)) {
			distinctPostcodes.set(compactRegPC, record.postcode)
		}
	}

	const compactWrittenPC = postcodeComparisonCore(fields.registerCountry, fields.rawPostcode)

	if (distinctPostcodes.size === 1 && compactWrittenPC.length) {
		const [[compactRegPC, regPCRaw]] = [...distinctPostcodes.entries()] as [[string, string]]

		if (compactWrittenPC === compactRegPC) {
			return buildTriageRowResult(
				row,
				fields.country,
				RegisterTriageBucket.ExactClean,
				"exact_locality_number_street_match",
				consulted,
				evidence
			)
		}

		if (oneEditDistance(compactWrittenPC, compactRegPC) === 1) {
			return buildTriageRowResult(
				row,
				fields.country,
				RegisterTriageBucket.SingleTypoCandidate,
				"unique_invalid_postcode_edit1_typo",
				consulted,
				evidence,
				{
					field: "postcode",
					from: fields.rawPostcode,
					to: regPCRaw,
					kind: FieldChangeKind.PostcodeRepair,
				}
			)
		}
	}

	return buildTriageRowResult(
		row,
		fields.country,
		RegisterTriageBucket.AmbiguousOrConflict,
		"invalid_postcode_mismatch",
		consulted,
		evidence
	)
}

function checkOmittedThoroughfareClass(
	session: BlindedRegisterLookup,
	row: BlindedTriageInputRow,
	fields: PremiseNormalizedFields,
	regions: readonly AddressRegionHandleMeta[],
	consulted: ReadonlySet<string>
): RegisterTriageRowResult | null {
	if (
		fields.writtenCanon == null ||
		fields.writtenCanon.thoroughfareClass != null ||
		fields.writtenCanon.core.length < MIN_BARE_CORE_LENGTH ||
		!fields.postcodeScope.length
	) {
		return null
	}

	const competingEvidence: BlindedAddressRegisterCandidate[] = []
	const competingClasses = new Set<string>()

	for (const meta of regions) {
		const handle = session.openRegion(meta)

		if (!handle.allowedSourcesByID.size) continue

		const scopeStreets = distinctStreetsInPostcodeScope(handle, fields.postcodeScope)

		if (scopeStreets == null) continue

		for (const scopeStreet of scopeStreets) {
			const candCanon = canonicalStreetKey(scopeStreet, fields.locale)

			if (candCanon.thoroughfareClass == null || candCanon.core !== fields.writtenCanon.core) continue

			competingClasses.add(candCanon.thoroughfareClass)

			if (competingEvidence.length >= MAX_EVIDENCE_RECORDS || !fields.numberKey.length) continue

			const ids = queryKeyTableAddressIDs(
				handle,
				"key_postcode",
				fields.postcodeScope,
				[scopeStreet],
				fields.numberKey,
				2
			)

			for (const addressID of ids) {
				const record = session.readAddressDetail(
					handle,
					addressID,
					BlindedAddressMatchBasis.KeyPostcode,
					fields.country
				)

				if (record != null) {
					competingEvidence.push(record)
				}
			}
		}
	}

	if (!competingClasses.size) return null

	return buildTriageRowResult(
		row,
		fields.country,
		RegisterTriageBucket.AmbiguousOrConflict,
		"omitted_thoroughfare_class",
		consulted,
		competingEvidence.slice(0, MAX_EVIDENCE_RECORDS).map(summarizeRegisterEvidence)
	)
}

/**
 * Triages one structured premise row against installed zero-ODbL address registers.
 */
export function triagePremiseRowWithRegister(
	session: BlindedRegisterLookup,
	row: BlindedTriageInputRow,
	country: string,
	regions: readonly AddressRegionHandleMeta[],
	consulted: Set<string>
): RegisterTriageRowResult {
	const fields = normalizePremiseFields(row.expectedComponents, country)
	const acc = scanRegionsForPremise(session, fields, regions, consulted)

	if (acc.exactPostcodeRecords.length) {
		return classifyExactPostcodeMatches(row, fields, acc, consulted)
	}

	if (acc.exactLocalityRecords.length) {
		return classifyExactLocalityMatches(row, fields, acc, consulted)
	}

	const omittedClassResult = checkOmittedThoroughfareClass(session, row, fields, regions, consulted)

	if (omittedClassResult != null) return omittedClassResult

	if (fields.writtenCanon != null) {
		const { edit1AtPremiseByCanon, scopeCompetingCanons, scopeTruncated } = findScopedEdit1StreetCandidates({
			session,
			regions,
			country,
			postcodeScope: fields.postcodeScope,
			localityScope: fields.localityScope,
			numberKey: fields.numberKey,
			writtenCanon: fields.writtenCanon,
			locale: fields.locale,
		})

		if (edit1AtPremiseByCanon.size === 1 && !scopeTruncated && scopeCompetingCanons.size <= 1) {
			const [[, matchedRecords]] = [...edit1AtPremiseByCanon.entries()] as [[string, BlindedAddressRegisterCandidate[]]]

			const primary = matchedRecords[0]!
			const evidence = matchedRecords.slice(0, MAX_EVIDENCE_RECORDS).map(summarizeRegisterEvidence)

			const localityConflicts =
				Boolean(fields.foldedWrittenLocality.length) &&
				!acc.postcodeLocalityOverlapAnyRegion &&
				primary.locality != null &&
				normalizeLocalityForComparison(primary.locality) !== fields.foldedWrittenLocality

			if (localityConflicts) {
				return buildTriageRowResult(
					row,
					country,
					RegisterTriageBucket.AmbiguousOrConflict,
					"street_typo_with_locality_conflict",
					consulted,
					evidence
				)
			}

			const postcodeConflicts =
				Boolean(fields.postcodeScope.length) &&
				primary.postcode != null &&
				postcodeComparisonCore(fields.registerCountry, primary.postcode) !==
					postcodeComparisonCore(fields.registerCountry, fields.rawPostcode)

			if (postcodeConflicts) {
				return buildTriageRowResult(
					row,
					country,
					RegisterTriageBucket.AmbiguousOrConflict,
					"street_typo_with_postcode_conflict",
					consulted,
					evidence
				)
			}

			return buildTriageRowResult(
				row,
				country,
				RegisterTriageBucket.SingleTypoCandidate,
				"unique_street_edit1_typo",
				consulted,
				evidence,
				{
					field: "street",
					from: fields.rawStreet,
					to: primary.streetRaw,
					kind: FieldChangeKind.CanonicalRewrite,
				}
			)
		}

		if (edit1AtPremiseByCanon.size) {
			const allEvidence = [...edit1AtPremiseByCanon.values()]
				.flat()
				.slice(0, MAX_EVIDENCE_RECORDS)
				.map(summarizeRegisterEvidence)

			return buildTriageRowResult(
				row,
				country,
				RegisterTriageBucket.AmbiguousOrConflict,
				"multiple_competing_streets",
				consulted,
				allEvidence
			)
		}
	}

	if (
		!fields.numberKey.length &&
		acc.streetExistsInPostcodeAnyRegion &&
		(!fields.foldedWrittenLocality.length || acc.postcodeLocalityOverlapAnyRegion)
	) {
		return buildTriageRowResult(row, country, RegisterTriageBucket.ExactClean, "exact_street_postcode_match", consulted)
	}

	if (acc.postcodeExistsAnyRegion && acc.localityExistsAnyRegion && !acc.postcodeLocalityOverlapAnyRegion) {
		return buildTriageRowResult(
			row,
			country,
			RegisterTriageBucket.AmbiguousOrConflict,
			"postcode_locality_conflict",
			consulted
		)
	}

	if (acc.streetExistsInPostcodeAnyRegion && fields.numberKey.length) {
		return buildTriageRowResult(
			row,
			country,
			RegisterTriageBucket.AmbiguousOrConflict,
			"house_number_absent_on_known_street",
			consulted
		)
	}

	const wofTerms = [fields.rawLocality, readExpectedComponent(row.expectedComponents, "region") ?? ""].filter(
		(term) => term.length > 0
	)

	const wofHits = wofTerms.length
		? session.lookupWOFCandidatesForTerms(country, wofTerms, WOF_FALLBACK_PROBE_LIMIT)
		: []

	if (wofHits.length) {
		consulted.add("wof:candidate.db")
	}

	return buildTriageRowResult(
		row,
		country,
		RegisterTriageBucket.UnverifiedNoLayer,
		"unmatched_in_register_snapshot",
		consulted,
		wofHits.map(formatWOFEvidence)
	)
}
