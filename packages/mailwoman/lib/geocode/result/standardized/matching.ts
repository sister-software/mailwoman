// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Field-equivalence matching, formatting fallback, and correction classification
 * for {@linkcode buildStandardizedProjection}.
 */

import type { ComponentDict } from "@mailwoman/codex/address/render"
import { type PostalStandard, standardizeComponents } from "@mailwoman/codex/address/standardize"
import type { ComponentTag } from "@mailwoman/codex/component"
import { OFFICIAL_LANGUAGES } from "@mailwoman/codex/country/official-languages"
import { POSTCODE_PREFIX_RECORDS } from "@mailwoman/codex/labels/postcode/documented-forms"
import { foldLatinNonNFKD } from "@mailwoman/codex/names/script-folds"
import { walkNodes, type AddressNode, type AddressTree } from "@mailwoman/core/decoder"
import type {
	FieldCorrection,
	GeocodeResult,
	StandardizationBasis,
	StandardizedProjectionIssue,
} from "@mailwoman/core/geocode"
import type {
	AddressLifecycleStatus,
	AddressPointRecord,
	NumberMatchKind,
	PostcodeMatchKind,
	StreetMatchKind,
} from "@mailwoman/core/resolver"
import { oneEditDistance } from "@mailwoman/match/comparators"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { canonicalStreetKey, canonicalStreetsEquivalent } from "@mailwoman/resolver-wof-sqlite/labels/street/canonical"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	parseStreetLocale,
	splitStreetEdgeDirectionals,
	streetKeyRulesOf,
	streetKeyVariants,
	streetLocaleForSurface,
	stripArrondissement,
	type StreetLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"

/**
 * Subset of `node.metadata.address_point` read during standardized projection.
 */
export interface AddressPointMetadataView {
	record?: AddressPointRecord
	number_match?: NumberMatchKind
	street_match?: StreetMatchKind
	unit_matched?: boolean
	postcode_match?: PostcodeMatchKind
	neighbor_suburb?: boolean
	matched_status?: AddressLifecycleStatus
	current_street?: string
	disputed?: boolean
}

const FALLBACK_ORDERED_TAGS: ReadonlySet<ComponentTag> = new Set([
	"attention",
	"venue",
	"po_box",
	"house_number",
	"street_prefix",
	"street_prefix_particle",
	"street",
	"street_suffix",
	"unit",
	"prefecture",
	"municipality",
	"district",
	"block",
	"sub_block",
	"building_number",
	"building_name",
	"locality_unit",
	"dependent_locality",
	"locality",
	"subregion",
	"region",
	"postcode",
	"cedex",
	"country",
])

/**
 * Shortest bare place key kept after stripping a municipal legal-form word.
 * Prevents short ambiguous fragments from colliding.
 */
const MIN_BARE_MUNICIPAL_LENGTH = 3

const MUNICIPAL_LEADING_FORM = /^(?:city|town|village|borough|township|municipality|commune)\s+(?:of|de|d')\s+/u
const MUNICIPAL_TRAILING_FORM = /\s+(?:city|town|village|borough|township|municipality|pagasts|pag|novads|nov)$/u

const MIN_ADMIN_FUZZY_TYPO_LENGTH = 5
const MAX_POSTCODE_PREFIX_STRIP_PASSES = 4
const STREET_PAREN_QUALIFIER_RE = /\s*\([A-Za-z0-9.\s/-]{1,8}\)\s*$/u
const GERMAN_STR_ABBREV_RE = /(^|\p{L})str\.(?=$|[\s,-])/giu
const GERMAN_GASSE_ABBREV_RE = /(^|\p{L})g\.(?=$|[\s,-])/giu
const GERMAN_PLATZ_ABBREV_RE = /(^|\p{L})pl\.(?=$|[\s,-])/giu

function foldStreetEquivalenceKey(raw: string, country: string, baseLocale: StreetLocale): string {
	const official = OFFICIAL_LANGUAGES[country.trim().toUpperCase()]?.official ?? []
	const hasGerman = official.includes("de")

	const hasDanishOrNorwegian =
		official.includes("da") || official.includes("no") || official.includes("nb") || official.includes("nn")

	let surface = foldLatinNonNFKD(raw).replace(STREET_PAREN_QUALIFIER_RE, "").trim()

	if (hasGerman) {
		surface = surface
			.replaceAll(GERMAN_STR_ABBREV_RE, "$1strasse")
			.replaceAll(GERMAN_GASSE_ABBREV_RE, "$1gasse")
			.replaceAll(GERMAN_PLATZ_ABBREV_RE, "$1platz")
	}

	const locale = hasGerman ? parseStreetLocale("de") : streetLocaleForSurface(surface, baseLocale)
	let key: string = normalizeStreetForKeyLocale(surface, locale)

	if (hasGerman) {
		// Unify German compound boundary contractions such as `Mertenstrasse` and `Mertensstraße`.
		key = key.replaceAll(/s+strasse(?=$|\s)/gu, "strasse")
	}

	if (hasDanishOrNorwegian) {
		// Unify Danish and Norwegian historical `aa` with modern `å` (NFKD-folded to `a`).
		key = key.replaceAll("aa", "a")
	}

	return key
}

const REPETITION_ABBREV_MAP: Readonly<Record<string, string>> = {
	b: "bis",
	bis: "bis",
	t: "ter",
	ter: "ter",
	q: "quater",
	quater: "quater",
	c: "quinquies",
	quinquies: "quinquies",
}

function foldLocalityEquivalenceKey(raw: string): string {
	// Expand `St.Valentin` / `St-Valentin` / `Ste-Marie` / `Sankt Valentin` / `pag.` before key folding.
	const preExpanded = foldLatinNonNFKD(raw)
		.replaceAll(/(^|[\s-])ste\.?(?=[\s-]|\p{L})/giu, "$1sainte ")
		.replaceAll(/(^|[\s-])st\.?(?=[\s-]|\p{L})/giu, "$1saint ")
		.replaceAll(/\bsankt\b/giu, "saint")
		.replaceAll(/\bpag\.?(?=$|[\s,])/giu, "pagasts")
		.replaceAll(/\bnov\.?(?=$|[\s,])/giu, "novads")
		.replaceAll(/[-/]+/gu, " ")

	const base = normalizeLocalityForKey(preExpanded)

	return base.replaceAll("oe", "o").replaceAll("ae", "a").replaceAll("ue", "u").replaceAll("aa", "a")
}

function stripTrailingRegionOrSlashQualifier(inputKey: string, canonicalKey: string): boolean {
	if (!canonicalKey || canonicalKey.length < MIN_BARE_MUNICIPAL_LENGTH) return false

	if (!inputKey.startsWith(`${canonicalKey} `)) return false

	const remainder = inputKey.slice(canonicalKey.length + 1).trim()
	const remainderTokens = remainder.split(" ").filter((token) => token.length > 0)

	// Allow 1–2 trailing region, state, or parish tokens parsed inside a locality span.
	return remainderTokens.length >= 1 && remainderTokens.length <= 2
}

function normalizeHouseNumberRepetitionForDiff(raw: string): string {
	const cleaned = raw.trim().toLowerCase().replaceAll(/\s+/gu, " ")
	const match = /^(\d+)\s*([a-z]+)$/u.exec(cleaned)

	if (!match) return cleaned

	const expanded = REPETITION_ABBREV_MAP[match[2]!]

	return expanded ? `${match[1]} ${expanded}` : cleaned
}

/**
 * Formats populated components into fallback lines when a country has no postal layout
 * or omits every populated component (such as region-only or parish-only inputs).
 */
export function fallbackFormatComponents(components: ComponentDict): {
	lines: string[]
	formatted: string
	singleLine: string
} {
	const line1 = [
		components.house_number,
		components.street_prefix,
		components.street_prefix_particle,
		components.street,
		components.street_suffix,
		components.unit,
	]
		.filter((part): part is string => Boolean(part?.trim()))
		.join(" ")

	const blockAdminLine = [
		components.prefecture,
		components.municipality,
		components.district,
		components.block,
		components.sub_block,
		components.building_number,
		components.building_name,
		components.locality_unit,
	]
		.filter((part): part is string => Boolean(part?.trim()))
		.join(" ")

	const line2 = [
		components.dependent_locality,
		components.locality,
		components.subregion,
		components.region,
		components.postcode,
		components.cedex,
	]
		.filter((part): part is string => Boolean(part?.trim()))
		.join(" ")

	const extras: string[] = []

	for (const [key, value] of Object.entries(components)) {
		const trimmed = value?.trim()

		if (!trimmed || FALLBACK_ORDERED_TAGS.has(key as ComponentTag)) continue

		extras.push(trimmed)
	}

	const lines = [
		components.attention,
		components.venue,
		components.po_box,
		line1,
		blockAdminLine,
		line2,
		...extras,
		components.country,
	].filter((line): line is string => Boolean(line?.trim()))

	return {
		lines,
		formatted: lines.join("\n"),
		singleLine: lines.join(" "),
	}
}

/**
 * Runs postal standardization for `country` and falls back to {@linkcode fallbackFormatComponents}
 * whenever the selected layout produces no rendered lines.
 */
export function runStandardization(
	components: ComponentDict,
	country: string,
	standard: PostalStandard
): {
	components: ComponentDict
	lines: string[]
	formatted: string
	singleLine: string
	resolvedStandard: PostalStandard
	changes: readonly { field: ComponentTag; before: string; after: string; reason: string }[]
	issues: StandardizedProjectionIssue[]
} {
	if (!country) {
		const fallback = fallbackFormatComponents(components)

		return {
			components: { ...components },
			lines: fallback.lines,
			formatted: fallback.formatted,
			singleLine: fallback.singleLine,
			resolvedStandard: standard,
			changes: [],
			issues: [],
		}
	}

	const multi = standardizeComponents(components, country, { standard })
	const single = standardizeComponents(components, country, { standard, singleLine: true })

	if (!multi.formatted.trim()) {
		const fallback = fallbackFormatComponents(multi.components)

		return {
			components: multi.components,
			lines: fallback.lines,
			formatted: fallback.formatted,
			singleLine: fallback.singleLine,
			resolvedStandard: multi.resolvedStandard,
			changes: multi.changes,
			issues: multi.issues.map((issue) => ({ ...issue })),
		}
	}

	return {
		components: multi.components,
		lines: [...multi.lines],
		formatted: multi.formatted,
		singleLine: single.formatted || multi.lines.join(" "),
		resolvedStandard: multi.resolvedStandard,
		changes: multi.changes,
		issues: multi.issues.map((issue) => ({ ...issue })),
	}
}

function bareMunicipalKey(key: string): string {
	const withoutLeading = key.replace(MUNICIPAL_LEADING_FORM, "").trim()
	const withoutTrailing = withoutLeading.replace(MUNICIPAL_TRAILING_FORM, "").trim()

	return withoutTrailing.length >= MIN_BARE_MUNICIPAL_LENGTH ? withoutTrailing : key
}

/**
 * Reports whether two locality strings fold to the same normalized equivalence key.
 */
export function localityKeysFoldEqual(left: string, right: string): boolean {
	const leftKey = foldLocalityEquivalenceKey(left)
	const rightKey = foldLocalityEquivalenceKey(right)

	return Boolean(leftKey && rightKey && leftKey === rightKey)
}

/**
 * Reports whether `inputLocality` matches an attested locality name on `apRecord` without stripping trailing
 * qualifier words (so distinct villages such as `Craftsbury Common` and `CRAFTSBURY` remain separate).
 */
export function localityStrictlyMatchesRecordNames(
	inputLocality: string,
	apRecord: AddressPointRecord,
	country: string
): boolean {
	const inputKey = normalizeLocalityForKey(inputLocality)

	if (!inputKey) return false

	const rules = streetKeyRulesOf(streetLocaleForCountry(country))
	const inputBase = rules.arrondissementAtBaseCity ? stripArrondissement(inputKey) : inputKey
	const inputBare = bareMunicipalKey(inputBase)
	const inputEq = foldLocalityEquivalenceKey(inputLocality)
	const inputEqBare = bareMunicipalKey(inputEq)

	const candidates: string[] = []

	if (apRecord.locality?.trim()) {
		candidates.push(apRecord.locality.trim())
	}

	for (const entry of apRecord.names) {
		if ((entry.level === "locality" || entry.level === "dependent_locality") && entry.value.trim()) {
			candidates.push(entry.value.trim())
		}
	}

	for (const candidate of candidates) {
		const candidateKey = normalizeLocalityForKey(candidate)

		if (!candidateKey) continue

		const candidateBase = rules.arrondissementAtBaseCity ? stripArrondissement(candidateKey) : candidateKey

		if (candidateKey === inputKey || candidateBase === inputBase) return true

		if (bareMunicipalKey(candidateBase) === inputBare) return true

		const candidateEq = foldLocalityEquivalenceKey(candidate)
		const candidateEqBare = bareMunicipalKey(candidateEq)

		if (candidateEq && (candidateEq === inputEq || candidateEqBare === inputEqBare)) return true
	}

	return false
}

/**
 * Reports whether `inputLocality` matches an attested locality name on `apRecord`.
 *
 * Includes arrondissement base-city equivalence and bare municipal-form equivalence.
 */
export function localityMatchesRecordNames(
	inputLocality: string,
	apRecord: AddressPointRecord,
	country: string
): boolean {
	if (localityStrictlyMatchesRecordNames(inputLocality, apRecord, country)) return true

	const inputEq = foldLocalityEquivalenceKey(inputLocality)

	if (!inputEq) return false

	const candidates: string[] = []

	if (apRecord.locality?.trim()) {
		candidates.push(apRecord.locality.trim())
	}

	for (const entry of apRecord.names) {
		if ((entry.level === "locality" || entry.level === "dependent_locality") && entry.value.trim()) {
			candidates.push(entry.value.trim())
		}
	}

	for (const candidate of candidates) {
		const candidateEq = foldLocalityEquivalenceKey(candidate)

		if (candidateEq && stripTrailingRegionOrSlashQualifier(inputEq, candidateEq)) return true
	}

	return false
}

/**
 * Reports whether `inputLocality` is a single-edit typo of an attested locality name on `apRecord`.
 *
 * Both folded keys must be at least {@link MIN_ADMIN_FUZZY_TYPO_LENGTH} characters long.
 */
function isEvidencedRegisterLocalityTypo(
	inputLocality: string,
	apRecord: AddressPointRecord,
	country: string
): boolean {
	const rules = streetKeyRulesOf(streetLocaleForCountry(country))

	const foldComparable = (value: string): string => {
		const eq = foldLocalityEquivalenceKey(value)

		if (rules.arrondissementAtBaseCity) {
			const stripped = stripArrondissement(normalizeLocalityForKey(value))

			return bareMunicipalKey(foldLocalityEquivalenceKey(stripped))
		}

		return bareMunicipalKey(eq)
	}

	const inputBare = foldComparable(inputLocality)

	if (inputBare.length < MIN_ADMIN_FUZZY_TYPO_LENGTH) return false

	const candidates: string[] = []

	if (apRecord.locality?.trim()) {
		candidates.push(apRecord.locality.trim())
	}

	for (const entry of apRecord.names) {
		if ((entry.level === "locality" || entry.level === "dependent_locality") && entry.value.trim()) {
			candidates.push(entry.value.trim())
		}
	}

	for (const candidate of candidates) {
		const candidateBare = foldComparable(candidate)

		if (candidateBare.length < MIN_ADMIN_FUZZY_TYPO_LENGTH) continue

		if (oneEditDistance(inputBare, candidateBare) === 1) return true
	}

	return false
}

/**
 * Reports whether the caller's written postcode and locality provide
 * conflicting evidence against accepting an automatic 1-edit postcode overwrite
 * (such as `Craftsbury Common, VT 05827` conflicting with a `05826` record in `CRAFTSBURY`).
 *
 * Permits an evidenced 1-edit locality typo (such as `Redmund` + invalid `98O52` -> `Redmond` + `98052`)
 * only when the written postcode didn't resolve to a valid postcode in the hierarchy or candidates.
 */
export function hasStatedPostcodeConflict(
	inputDict: ComponentDict,
	apRecord: AddressPointRecord | null,
	country: string,
	result: GeocodeResult,
	tree?: AddressTree | null
): boolean {
	const statedPostcode = inputDict.postcode?.trim()
	const recordPostcode = apRecord?.postcode?.trim()
	let writtenPostcodeResolved = false

	if (statedPostcode && recordPostcode) {
		const statedKey = normalizePostcodeForSemanticDiff(country, statedPostcode)
		const recordKey = normalizePostcodeForSemanticDiff(country, recordPostcode)

		if (statedKey && recordKey && statedKey !== recordKey) {
			const resolvedInHierarchy = result.hierarchy.some(
				(entry) =>
					entry.tag === "postcode" &&
					entry.placeID != null &&
					normalizePostcodeForSemanticDiff(country, entry.value || entry.name) === statedKey
			)

			const resolvedInCandidates = result.candidates.some(
				(cand) =>
					(cand.tag === "postcode" || cand.placetype === "postalcode" || cand.placetype === "postcode") &&
					cand.placeID != null &&
					normalizePostcodeForSemanticDiff(country, cand.value || cand.name) === statedKey
			)

			let resolvedInTree = false

			if (tree != null) {
				for (const node of walkNodes(tree.roots)) {
					if (node.tag !== "postcode") continue

					if (node.placeID == null && (node.lat == null || node.lon == null)) continue

					if (normalizePostcodeForSemanticDiff(country, node.value) === statedKey) {
						resolvedInTree = true

						break
					}
				}
			}

			writtenPostcodeResolved = resolvedInHierarchy || resolvedInCandidates || resolvedInTree

			if (writtenPostcodeResolved) return true
		}
	}

	const statedLocality = inputDict.locality?.trim()

	if (
		statedLocality &&
		apRecord?.locality?.trim() &&
		!localityStrictlyMatchesRecordNames(statedLocality, apRecord, country)
	) {
		if (!writtenPostcodeResolved && isEvidencedRegisterLocalityTypo(statedLocality, apRecord, country)) {
			return false
		}

		return true
	}

	return false
}

function hasCorroboratingAdminQualifier(result: GeocodeResult): boolean {
	return Boolean(
		result.region?.trim() ||
		result.postcode?.trim() ||
		result.hierarchy.some(
			(entry) =>
				(entry.tag === "region" || entry.tag === "postcode") &&
				entry.in_winner_lineage !== false &&
				Boolean(entry.name.trim() || entry.value.trim())
		)
	)
}

/**
 * Reports whether an admin locality change is a single-edit typo of at least
 * {@link MIN_ADMIN_FUZZY_TYPO_LENGTH} characters corroborated by a region or postcode qualifier.
 */
export function isEvidencedAdminLocalityRepair(
	inputLocality: string,
	canonicalLocality: string,
	result: GeocodeResult
): boolean {
	const left = foldLocalityEquivalenceKey(inputLocality)
	const right = foldLocalityEquivalenceKey(canonicalLocality)

	if (!left || !right || left === right) return false

	if (oneEditDistance(left, right) !== 1 || Math.min(left.length, right.length) < MIN_ADMIN_FUZZY_TYPO_LENGTH) {
		return false
	}

	return hasCorroboratingAdminQualifier(result)
}

/**
 * Reports whether a locality change from `inputLocality` to `canonicalLocality` has explicit
 * typo/fuzzy recovery evidence strong enough to authorize `FIX` rather than `CONFIRM`.
 *
 * Address-point matches allow 1-edit typos (such as `Redmund` -> `Redmond`) or corroborated fuzzy hits.
 * Admin-only matches require an explicit `resolver_fuzzy_match`, a corroborating region or postcode
 * qualifier, minimum length, and a single-edit difference so unindexed villages suggest `CONFIRM`.
 */
export function isEvidencedLocalityTypo(
	inputLocality: string,
	canonicalLocality: string,
	basis: StandardizationBasis,
	tree: AddressTree,
	result: GeocodeResult
): boolean {
	const left = foldLocalityEquivalenceKey(inputLocality)
	const right = foldLocalityEquivalenceKey(canonicalLocality)

	if (!left || !right || left === right) return false

	const editDist = oneEditDistance(left, right)

	if (basis === "address_point") {
		if (editDist === 1 && Math.min(left.length, right.length) >= MIN_ADMIN_FUZZY_TYPO_LENGTH) {
			return true
		}

		return localityWasRecoveredByFuzzy(tree, result) && editDist <= 1
	}

	if (!localityWasRecoveredByFuzzy(tree, result)) return false

	return isEvidencedAdminLocalityRepair(inputLocality, canonicalLocality, result)
}

/**
 * Reports whether the winning `locality` node in `tree` was recovered via typo-tolerant
 * fuzzy lookup rather than an exact primary, native-script, exonym, or alias match.
 */
export function localityWasRecoveredByFuzzy(tree: AddressTree, result: GeocodeResult): boolean {
	const winningLocality = result.hierarchy.find(
		(entry) => entry.tag === "locality" && entry.in_winner_lineage !== false
	)

	let matchedNode: AddressNode | null = null

	for (const node of walkNodes(tree.roots)) {
		if (node.tag !== "locality") continue

		if (winningLocality?.placeID && node.placeID === winningLocality.placeID) {
			matchedNode = node

			break
		}

		if (!matchedNode && node.placeID) {
			matchedNode = node
		}
	}

	if (!matchedNode?.metadata) return false

	if (matchedNode.metadata["resolver_fuzzy_match"] === true) return true

	return matchedNode.metadata["resolver_exact_match"] === false && !matchedNode.metadata["resolver_matched_alias"]
}

function normalizePostcodeForSemanticDiff(country: string, raw: string): string {
	const upperCountry = country.trim().toUpperCase()
	let value = raw.trim().toUpperCase()

	// Strip documented, ISO, canton (`SG 9630`, `VD 1260`), and repeated prefixes (`L-L - 1142`, `FI-FI-95300`).
	for (let pass = 0; pass < MAX_POSTCODE_PREFIX_STRIP_PASSES; pass++) {
		const before = value
		const documented = POSTCODE_PREFIX_RECORDS[upperCountry]

		if (documented) {
			for (const form of documented.forms) {
				const prefix = form.prefix.trim().toUpperCase()

				if (prefix && value.startsWith(prefix)) {
					value = value.slice(prefix.length).trim()

					break
				}
			}
		}

		if (upperCountry.length === 2) {
			const isoPrefix = new RegExp(`^${upperCountry}(?:\\s*-\\s*|\\s+)(?=[0-9A-Z])`, "u")

			value = value.replace(isoPrefix, "").trim()
		}

		value = value.replace(/^[A-Z]{1,2}\s*-\s*(?=[0-9A-Z])/u, "").trim()

		// country-branch: Swiss addresses may include a two-letter canton prefix before four digits.
		// Replace this branch with a codex table when other canton-prefixed countries are added.
		if (upperCountry === "CH") {
			value = value.replace(/^[A-Z]{2}\s+(?=\d{4}\b)/u, "").trim()
		}

		if (value === before) break
	}

	const keyed = addressPostcodeKey(upperCountry, value) ?? value

	return keyed.replaceAll(/[\s-]+/gu, "")
}

function isDirectionalReorderOnly(leftKey: string, rightKey: string): boolean {
	const leftSplit = splitStreetEdgeDirectionals(leftKey)
	const rightSplit = splitStreetEdgeDirectionals(rightKey)

	if (!leftSplit.base || leftSplit.base !== rightSplit.base) return false

	const leftDirs = [leftSplit.leading, leftSplit.trailing].filter((d): d is string => d != null).toSorted()
	const rightDirs = [rightSplit.leading, rightSplit.trailing].filter((d): d is string => d != null).toSorted()

	return leftDirs.length > 0 && leftDirs.length === rightDirs.length && leftDirs.every((d, i) => d === rightDirs[i])
}

function proposesOmittedThoroughfareClass(inputStreet: string, canonicalStreet: string, country: string): boolean {
	const baseLocale = streetLocaleForCountry(country)
	const cleanInput = foldLatinNonNFKD(inputStreet).replace(STREET_PAREN_QUALIFIER_RE, "").trim()
	const cleanCanon = foldLatinNonNFKD(canonicalStreet).replace(STREET_PAREN_QUALIFIER_RE, "").trim()
	const leftLocale = streetLocaleForSurface(cleanInput, baseLocale)
	const rightLocale = streetLocaleForSurface(cleanCanon, baseLocale)
	const leftCanon = canonicalStreetKey(cleanInput, leftLocale)
	const rightCanon = canonicalStreetKey(cleanCanon, rightLocale)

	if (leftCanon.thoroughfareClass !== null || rightCanon.thoroughfareClass === null) {
		return false
	}

	// A 1-edit typo inside a fused Germanic/Nordic thoroughfare suffix
	// (such as `Friedrichstrase` -> `Friedrichstraße`) leaves `leftKey` within 1 edit of
	// `rightKey` while differing from the stripped `rightCanon.core` by the suffix length.
	const leftKey = normalizeStreetForKeyLocale(cleanInput, leftLocale)
	const rightKey = normalizeStreetForKeyLocale(cleanCanon, rightLocale)

	if (
		leftKey &&
		rightKey &&
		oneEditDistance(leftKey, rightKey) === 1 &&
		Math.abs(leftCanon.core.length - rightCanon.core.length) > 1
	) {
		return false
	}

	return true
}

/**
 * Reports whether a semantic street change has explicit lookup recovery evidence.
 *
 * Corroborated recoveries include `fuzzy-edit1`, `canonical-alias`,
 * and `directional-relaxed` when the caller omitted a directional.
 * Matches that depend on adding an omitted thoroughfare
 * class (including `bare-core` and thoroughfare-less `fuzzy-edit1` hits) return `false` so
 * standardization emits non-mutating `CONFIRM` with the register expansion in `suggestions[]`.
 */
export function isEvidencedStreetRecovery(
	inputStreet: string,
	canonicalStreet: string,
	country: string,
	apMeta: AddressPointMetadataView | null
): boolean {
	const streetMatch = apMeta?.street_match

	if (streetMatch === "bare-core") {
		return false
	}

	if (proposesOmittedThoroughfareClass(inputStreet, canonicalStreet, country)) {
		return false
	}

	if (streetMatch === "fuzzy-edit1" || streetMatch === "canonical-alias") {
		return true
	}

	if (streetMatch === "directional-relaxed") {
		const baseLocale = streetLocaleForCountry(country)
		const cleanInput = foldLatinNonNFKD(inputStreet).replace(STREET_PAREN_QUALIFIER_RE, "").trim()
		const cleanCanon = foldLatinNonNFKD(canonicalStreet).replace(STREET_PAREN_QUALIFIER_RE, "").trim()
		const leftKey = normalizeStreetForKeyLocale(cleanInput, streetLocaleForSurface(cleanInput, baseLocale))
		const rightKey = normalizeStreetForKeyLocale(cleanCanon, streetLocaleForSurface(cleanCanon, baseLocale))

		if (!leftKey || !rightKey) return false

		const leftSplit = splitStreetEdgeDirectionals(leftKey)
		const rightSplit = splitStreetEdgeDirectionals(rightKey)
		const callerHadDirectional = leftSplit.leading != null || leftSplit.trailing != null
		const canonHasDirectional = rightSplit.leading != null || rightSplit.trailing != null

		return !callerHadDirectional && canonHasDirectional && leftSplit.base === rightSplit.base
	}

	return false
}

/**
 * Reports whether `inputValue` and `canonicalValue` differ semantically for `field`.
 *
 * Separates register edits from casing, spacing, prefix, diacritic/ligature, and abbreviation diffs.
 */
export function fieldsSemanticallyDiffer(
	field: ComponentTag,
	inputValue: string,
	canonicalValue: string,
	country: string,
	apMeta: AddressPointMetadataView | null
): boolean {
	if (inputValue === canonicalValue) return false

	switch (field) {
		case "street": {
			if (apMeta?.current_street) return true

			const baseLocale = streetLocaleForCountry(country)
			const cleanInput = foldLatinNonNFKD(inputValue).replace(STREET_PAREN_QUALIFIER_RE, "").trim()
			const cleanCanon = foldLatinNonNFKD(canonicalValue).replace(STREET_PAREN_QUALIFIER_RE, "").trim()
			const leftLocale = streetLocaleForSurface(cleanInput, baseLocale)
			const rightLocale = streetLocaleForSurface(cleanCanon, baseLocale)
			const leftKey = normalizeStreetForKeyLocale(cleanInput, leftLocale)
			const rightKey = normalizeStreetForKeyLocale(cleanCanon, rightLocale)

			if (leftKey && rightKey && leftKey === rightKey) return false

			const leftEqKey = foldStreetEquivalenceKey(inputValue, country, baseLocale)
			const rightEqKey = foldStreetEquivalenceKey(canonicalValue, country, baseLocale)

			if (leftEqKey && rightEqKey && leftEqKey === rightEqKey) return false

			// Check bilingual surface-order and hyphen-vs-space equivalence when both explicit
			// thoroughfare classes agree (such as `Marie-Victorin Boulevard` vs `boul. Marie-Victorin`).
			const leftCanon = canonicalStreetKey(cleanInput, leftLocale)
			const rightCanon = canonicalStreetKey(cleanCanon, rightLocale)

			if (canonicalStreetsEquivalent(leftCanon, rightCanon)) {
				return false
			}

			if (apMeta?.street_match === "directional-relaxed") {
				if (leftKey && rightKey && isDirectionalReorderOnly(leftKey, rightKey)) {
					return false
				}

				return true
			}

			if (apMeta?.street_match === "fuzzy-edit1" || apMeta?.street_match === "bare-core") {
				return true
			}

			if (apMeta?.street_match === "respelled") {
				const leftVariants = new Set(streetKeyVariants(cleanInput, leftLocale))

				if (streetKeyVariants(cleanCanon, rightLocale).some((variant) => leftVariants.has(variant))) {
					return false
				}
			}

			if (apMeta?.street_match === "canonical-alias") {
				if (leftCanon.key && rightCanon.key && leftCanon.key === rightCanon.key) return false

				return true
			}

			return Boolean(leftKey && rightKey && leftKey !== rightKey)
		}

		case "locality":
		case "dependent_locality": {
			const leftKey = foldLocalityEquivalenceKey(inputValue)
			const rightKey = foldLocalityEquivalenceKey(canonicalValue)

			if (leftKey === rightKey) return false

			if (bareMunicipalKey(leftKey) === bareMunicipalKey(rightKey)) return false

			if (stripTrailingRegionOrSlashQualifier(leftKey, rightKey)) return false

			return true
		}

		case "postcode": {
			const leftKey = normalizePostcodeForSemanticDiff(country, inputValue)
			const rightKey = normalizePostcodeForSemanticDiff(country, canonicalValue)

			if (leftKey && rightKey) {
				if (leftKey === rightKey) return false

				// Ignore trailing parsed locality token attached to a matching numeric postcode (e.g., `8624 Mo` vs `8624`).
				if (
					/^\d{4,6}$/u.test(rightKey) &&
					leftKey.startsWith(rightKey) &&
					/^[A-Z]+$/u.test(leftKey.slice(rightKey.length))
				) {
					return false
				}

				return true
			}

			return inputValue.trim().toLowerCase() !== canonicalValue.trim().toLowerCase()
		}

		case "region":
		case "country":
			return inputValue.trim().toLowerCase() !== canonicalValue.trim().toLowerCase()

		case "house_number":
			return (
				apMeta?.number_match === "respelled" &&
				normalizeHouseNumberRepetitionForDiff(inputValue) !== normalizeHouseNumberRepetitionForDiff(canonicalValue)
			)

		default:
			return inputValue.trim().toLowerCase() !== canonicalValue.trim().toLowerCase()
	}
}

/**
 * Selects the structured correction kind and reason code for a modified or enriched field.
 */
export function correctionReasonFor(
	field: ComponentTag,
	wasAbsent: boolean,
	basis: StandardizationBasis,
	apMeta: AddressPointMetadataView | null
): { kind: FieldCorrection["kind"]; reason: string } {
	if (wasAbsent) {
		return {
			kind: "enrichment",
			reason: basis === "address_point" ? `register_${field}_enrichment` : `${basis}_${field}_enrichment`,
		}
	}

	if (field === "street") {
		if (apMeta?.current_street) {
			return { kind: "alias", reason: "street_alias_superseded" }
		}

		if (apMeta?.street_match === "fuzzy-edit1") return { kind: "semantic", reason: "street_fuzzy_edit1" }

		if (apMeta?.street_match === "bare-core") return { kind: "semantic", reason: "street_bare_core" }

		if (apMeta?.street_match === "directional-relaxed")
			return { kind: "semantic", reason: "street_directional_relaxed" }

		if (apMeta?.street_match === "canonical-alias") return { kind: "semantic", reason: "street_canonical_alias" }

		return { kind: "semantic", reason: "register_street_correction" }
	}

	if (field === "postcode") {
		if (apMeta?.postcode_match === "edit1") return { kind: "semantic", reason: "postcode_edit1_recovered" }

		if (apMeta?.postcode_match === "unfollowed") return { kind: "semantic", reason: "postcode_unfollowed" }

		return { kind: "semantic", reason: "register_postcode_correction" }
	}

	if (field === "locality" || field === "dependent_locality") {
		if (apMeta?.neighbor_suburb) return { kind: "semantic", reason: "locality_neighbor_suburb" }

		return {
			kind: "semantic",
			reason: basis === "address_point" ? "register_locality_correction" : "gazetteer_locality_correction",
		}
	}

	if (field === "house_number" && apMeta?.number_match === "respelled") {
		return { kind: "semantic", reason: "house_number_respelled" }
	}

	return { kind: "semantic", reason: `${basis}_${field}_correction` }
}
