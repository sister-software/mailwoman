// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared read-only SQLite query and text-comparison helpers for Mailwoman-free
 * register auto-triage and zero-ODbL real-filing typo mining.
 */

import { foldLatinNonNFKD } from "@mailwoman/codex/names/script-folds"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { oneEditDistance } from "@mailwoman/match/comparators"
import {
	canonicalStreetKey,
	type CanonicalStreetKey,
	FUZZY_SCOPE_ROW_LIMIT,
	MIN_FUZZY_CORE_LENGTH,
	parseCanonicalStreetKey,
	PIGEONHOLE_RANGE_ROW_CAP,
	pigeonholeCorePrefixes,
} from "@mailwoman/resolver-wof-sqlite/labels/street/canonical"
import { normalizeLocalityForKey, type StreetLocale } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"

import {
	type AddressRegionHandleMeta,
	BlindedAddressMatchBasis,
	type BlindedAddressRegisterCandidate,
	type BlindedRegisterLookup,
	type OpenAddressRegionDBs,
} from "#tools/eval-harness/correction/adjudicate/register/lookup"

/**
 * Minimum folded character length required before 1-edit locality typo matching activates.
 */
export const MIN_LOCALITY_EDIT1_LENGTH = 5

/**
 * Maximum distinct candidate streets scanned at one `(postcode, house_number)` pair.
 */
export const MAX_SAME_PREMISE_STREETS = 200

const ALIAS_STREET_SCAN_LIMIT = 30
const SCOPE_EXISTS_PROBE_LIMIT = 10
const OVERLAP_PROBE_LIMIT = 5
const DEFAULT_KEY_QUERY_LIMIT = 15

const CP1252_HIGH_PAIRS: ReadonlyArray<readonly [char: string, byte: number]> = [
	["€", 0x80],
	["‚", 0x82],
	["ƒ", 0x83],
	["„", 0x84],
	["…", 0x85],
	["†", 0x86],
	["‡", 0x87],
	["ˆ", 0x88],
	["‰", 0x89],
	["Š", 0x8a],
	["‹", 0x8b],
	["Œ", 0x8c],
	["Ž", 0x8e],
	["‘", 0x91],
	["’", 0x92],
	["“", 0x93],
	["”", 0x94],
	["•", 0x95],
	["–", 0x96],
	["—", 0x97],
	["˜", 0x98],
	["™", 0x99],
	["š", 0x9a],
	["›", 0x9b],
	["œ", 0x9c],
	["ž", 0x9e],
	["Ÿ", 0x9f],
]

const CP1252_REVERSE_BYTE_MAP: ReadonlyMap<number, number> = new Map(
	CP1252_HIGH_PAIRS.map(([ch, byte]) => [ch.charCodeAt(0), byte])
)

const MOJIBAKE_CANDIDATE_CHAR_RE =
	/[\u0080-\u00FF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013-\u203A\u20AC\u2122]/u

const UTF8_STRICT_DECODER = new TextDecoder("utf-8", { fatal: true })

/**
 * Re-decodes a string corrupted by reading UTF-8 bytes as Latin-1 or Windows-1252
 * (such as `MONDOVÃŒ` → `MONDOVÌ`, `FORLÃŒ` → `FORLÌ`, `ValÃ©rie` → `Valérie`, `CittÃ ` → `Città`).
 *
 * Returns `null` when `value` contains no valid multi-byte UTF-8 mojibake sequence.
 */
export function repairUTF8Mojibake(value: string): string | null {
	if (!MOJIBAKE_CANDIDATE_CHAR_RE.test(value)) return null

	const bytes = new Uint8Array(value.length)

	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i)

		if (code <= 0xff) {
			bytes[i] = code
		} else {
			const mapped = CP1252_REVERSE_BYTE_MAP.get(code)

			if (mapped == null) return null

			bytes[i] = mapped
		}
	}

	const tryDecode = (buf: Uint8Array): string | null => {
		try {
			const decoded = UTF8_STRICT_DECODER.decode(buf)

			return decoded !== value && decoded.length < value.length ? decoded : null
		} catch {
			return null
		}
	}

	const direct = tryDecode(bytes)

	if (direct != null) return direct

	// Recover `Ã ` (`0xC3 0x20`) when a UTF-8 `à` (`0xC3 0xA0`) had its non-breaking space normalized to ASCII space.
	let patchedSpace = false
	const patched = bytes.slice()

	for (let i = 0; i < patched.length - 1; i++) {
		if (patched[i] === 0xc3 && patched[i + 1] === 0x20) {
			patched[i + 1] = 0xa0
			patchedSpace = true
		}
	}

	return patchedSpace ? tryDecode(patched) : null
}

const REGION_TABLE_CACHE = new WeakMap<object, Set<string>>()

function regionHasTable(handle: OpenAddressRegionDBs, tableName: string): boolean {
	let cached = REGION_TABLE_CACHE.get(handle.lookupDB)

	if (cached == null) {
		const rows = handle.lookupDB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
			name: string
		}>

		cached = new Set(rows.map((row) => String(row.name ?? "")))
		REGION_TABLE_CACHE.set(handle.lookupDB, cached)
	}

	return cached.has(tableName)
}

/**
 * Normalizes a locality string for equality and edit-distance checks.
 *
 * Applies non-NFKD Latin folding (`ø` -> `o`, `ł` -> `l`, `ß` -> `ss`, `æ` -> `ae`).
 * Prevents ASCII transliterations of Nordic and European names from counting as typos.
 */
export function normalizeLocalityForComparison(value: string): string {
	const folded = foldLatinNonNFKD(value)

	return foldKeyText(normalizeLocalityForKey(folded)) || foldKeyText(folded)
}

const PUNCTUATION_AND_WHITESPACE_RE = /[\s\-–—/'’‘`ʻʼ.]+/gu
const NUMERIC_SPECIAL_POSTCODE_RE = /^\d{4,5}$/u

const PREPOSITION_CONTRACTION_PAIRS: ReadonlySet<string> = new Set([
	"a|al",
	"da|de",
	"das|de",
	"de|del",
	"de|den",
	"de|des",
	"de|do",
	"de|dos",
	"de|du",
	"del|dels",
	"el|els",
	"la|las",
	"le|les",
])

/**
 * Reports whether two strings differ only by whitespace boundaries (`lasalle` vs `la salle`).
 */
export function isWhitespaceOnlyDifference(left: string, right: string): boolean {
	return left.replaceAll(/\s+/gu, "") === right.replaceAll(/\s+/gu, "")
}

/**
 * Reports whether two strings agree after collapsing hyphens, slashes, apostrophes, periods, and whitespace.
 *
 * Prevents punctuation and spacing differences (`west i 35 frontage` vs `west i-35 frontage`)
 * from being classified as spelling typos.
 */
export function isPunctuationOrWhitespaceOnlyDifference(left: string, right: string): boolean {
	return left.replaceAll(PUNCTUATION_AND_WHITESPACE_RE, "") === right.replaceAll(PUNCTUATION_AND_WHITESPACE_RE, "")
}

/**
 * Reports whether two folded locality names differ solely by one Romance or Dutch preposition
 * or article contraction (`cornella del llobregat` vs `cornella de llobregat`,
 * `alphen aan de rijn` vs `alphen aan den rijn`).
 */
export function isPrepositionOrContractionOnlyDifference(left: string, right: string): boolean {
	const leftTokens = left.split(PUNCTUATION_AND_WHITESPACE_RE).filter((token) => token.length > 0)
	const rightTokens = right.split(PUNCTUATION_AND_WHITESPACE_RE).filter((token) => token.length > 0)

	if (leftTokens.length < 2 || leftTokens.length !== rightTokens.length) return false

	let differingIndex = -1

	for (let i = 0; i < leftTokens.length; i++) {
		if (leftTokens[i] !== rightTokens[i]) {
			if (differingIndex !== -1) return false

			differingIndex = i
		}
	}

	if (differingIndex === -1) return false

	const leftToken = leftTokens[differingIndex]!
	const rightToken = rightTokens[differingIndex]!
	const pairKey = leftToken < rightToken ? `${leftToken}|${rightToken}` : `${rightToken}|${leftToken}`

	return PREPOSITION_CONTRACTION_PAIRS.has(pairKey)
}

/**
 * Reports whether two 4- or 5-digit numeric postcodes match a postal-box or special-code convention.
 *
 * Matches same-stem pairs differing only in the trailing digit with one side ending in `0`
 * (such as `21006 -> 21000`, `4021 -> 4020`, `1015 -> 1010`, `44101 -> 44100`, or `4200 -> 4201`).
 */
export function isPostalBoxOrSpecialPostcodeConvention(compactWrittenPC: string, compactRegPC: string): boolean {
	if (
		compactWrittenPC.length !== compactRegPC.length ||
		!NUMERIC_SPECIAL_POSTCODE_RE.test(compactWrittenPC) ||
		!NUMERIC_SPECIAL_POSTCODE_RE.test(compactRegPC)
	) {
		return false
	}

	if (compactWrittenPC.slice(0, -1) !== compactRegPC.slice(0, -1)) return false

	const writtenLast = compactWrittenPC.at(-1)
	const regLast = compactRegPC.at(-1)

	return (regLast === "0" && writtenLast !== "0") || (writtenLast === "0" && regLast !== "0")
}

/**
 * Reports whether two folded strings agree after collapsing Germanic and Nordic digraphs.
 *
 * Collapses `ae` -> `a`, `oe` -> `o`, `ue` -> `u`, and `aa` -> `a`.
 */
export function isGermanicNordicDigraphVariant(left: string, right: string): boolean {
	const foldDigraphs = (value: string): string =>
		value.replaceAll("ae", "a").replaceAll("oe", "o").replaceAll("ue", "u").replaceAll("aa", "a")

	return foldDigraphs(left) === foldDigraphs(right)
}

/**
 * Reports whether `(localityScope, streetKey)` exists in `street_locality` or `key_locality`.
 */
export function streetExistsInLocalityScope(
	handle: OpenAddressRegionDBs,
	localityScope: string,
	streetKey: string
): boolean {
	if (!localityScope.length || !streetKey.length) return false

	if (regionHasTable(handle, "street_locality")) {
		return (
			handle.lookupDB
				.prepare("SELECT 1 FROM street_locality WHERE scope = ? AND street = ? LIMIT 1")
				.get(localityScope, streetKey) != null
		)
	}

	const rows = handle.lookupDB
		.prepare("SELECT source_id FROM key_locality WHERE scope = ? AND street = ? LIMIT ?")
		.all(localityScope, streetKey, SCOPE_EXISTS_PROBE_LIMIT) as Array<{ source_id: number }>

	return rows.some((entry) => handle.allowedSourcesByID.has(Number(entry.source_id)))
}

/**
 * Reports whether two edit-distance-1 strings differ solely on ASCII digits.
 *
 * Prevents numbered streets (`14th` vs `15th`) or numbered districts (`paris 08` vs `paris 09`)
 * from being classified as letter spelling typos.
 */
export function isNumericOnlySingleEdit(left: string, right: string): boolean {
	const a = Array.from(left)
	const b = Array.from(right)
	let prefix = 0

	while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
		prefix += 1
	}

	let suffixA = a.length - 1
	let suffixB = b.length - 1

	while (suffixA >= prefix && suffixB >= prefix && a[suffixA] === b[suffixB]) {
		suffixA -= 1
		suffixB -= 1
	}

	const diffA = a.slice(prefix, suffixA + 1).join("")
	const diffB = b.slice(prefix, suffixB + 1).join("")
	const combined = `${diffA}${diffB}`

	return combined.length > 0 && /^\d+$/u.test(combined)
}

/**
 * Escapes one field value for RFC 4180 CSV output.
 */
export function escapeCSVCell(value: string): string {
	if (/[",\r\n]/u.test(value)) {
		return `"${value.replaceAll('"', '""')}"`
	}

	return value
}

/**
 * Escapes pipe characters and line breaks for Markdown table cells.
 */
export function escapeMarkdownCell(value: string): string {
	return value.replaceAll("|", "\\|").replaceAll(/\r?\n/gu, " ").trim()
}

/**
 * Lists stored normalized streets in `street_alias_postcode` or `street_alias_locality`
 * matching one canonical street key.
 */
export function lookupAliasStreetsByCanon(
	handle: OpenAddressRegionDBs,
	table: "street_alias_postcode" | "street_alias_locality",
	scope: string,
	streetCanon: string
): string[] {
	if (!scope.length || !streetCanon.length || !regionHasTable(handle, table)) return []

	const rows = handle.lookupDB
		.prepare(`SELECT street FROM ${table} WHERE scope = ? AND street_canon = ? LIMIT ?`)
		.all(scope, streetCanon, ALIAS_STREET_SCAN_LIMIT) as Array<{ street: string }>

	return rows.map((row) => String(row.street ?? "")).filter((value) => value.length > 0)
}

/**
 * Collects zero-ODbL `address_id` values matching `(scope, street, number)`.
 *
 * Queries either `key_postcode` or `key_locality`.
 */
export function queryKeyTableAddressIDs(
	handle: OpenAddressRegionDBs,
	table: "key_postcode" | "key_locality",
	scope: string,
	streetKeys: readonly string[],
	numberKey: string,
	limit = DEFAULT_KEY_QUERY_LIMIT
): number[] {
	const ids: number[] = []
	const seen = new Set<number>()

	const stmt = handle.lookupDB.prepare(
		`SELECT address_id, source_id FROM ${table} WHERE scope = ? AND street = ? AND number = ? LIMIT ?`
	)

	for (const streetKey of streetKeys) {
		if (!streetKey.length || ids.length >= limit) continue

		const rows = stmt.all(scope, streetKey, numberKey, limit) as Array<{ address_id: number; source_id: number }>

		for (const row of rows) {
			const addressID = Number(row.address_id)
			const sourceID = Number(row.source_id)

			if (!handle.allowedSourcesByID.has(sourceID) || seen.has(addressID)) continue

			seen.add(addressID)
			ids.push(addressID)

			if (ids.length >= limit) break
		}
	}

	return ids
}

/**
 * Returns all distinct streets in `postcodeScope` up to {@link FUZZY_SCOPE_ROW_LIMIT},
 * or `null` when the scope exceeds the cap and cannot prove uniqueness.
 */
export function distinctStreetsInPostcodeScope(handle: OpenAddressRegionDBs, postcodeScope: string): string[] | null {
	return distinctStreetsInScope(handle, "postcode", postcodeScope)
}

function distinctStreetsInScope(
	handle: OpenAddressRegionDBs,
	scopeKind: "postcode" | "locality",
	scopeValue: string
): string[] | null {
	const streetTable = scopeKind === "postcode" ? "street_postcode" : "street_locality"
	const keyTable = scopeKind === "postcode" ? "key_postcode" : "key_locality"

	if (regionHasTable(handle, streetTable)) {
		const rows = handle.lookupDB
			.prepare(`SELECT street FROM ${streetTable} WHERE scope = ? LIMIT ?`)
			.all(scopeValue, FUZZY_SCOPE_ROW_LIMIT + 1) as Array<{ street: string }>

		if (rows.length > FUZZY_SCOPE_ROW_LIMIT) return null

		return rows.map((row) => String(row.street ?? "")).filter((value) => value.length > 0)
	}

	const rows = handle.lookupDB
		.prepare(`SELECT DISTINCT street FROM ${keyTable} WHERE scope = ? LIMIT ?`)
		.all(scopeValue, FUZZY_SCOPE_ROW_LIMIT + 1) as Array<{ street: string }>

	if (rows.length > FUZZY_SCOPE_ROW_LIMIT) return null

	return rows.map((row) => String(row.street ?? "")).filter((value) => value.length > 0)
}

/**
 * Reports whether `postcodeScope` contains at least one zero-ODbL address row in `handle`.
 */
export function postcodeScopeExistsInRegion(handle: OpenAddressRegionDBs, postcodeScope: string): boolean {
	if (!postcodeScope.length) return false

	const rows = handle.lookupDB
		.prepare("SELECT source_id FROM key_postcode WHERE scope = ? LIMIT ?")
		.all(postcodeScope, SCOPE_EXISTS_PROBE_LIMIT) as Array<{ source_id: number }>

	return rows.some((row) => handle.allowedSourcesByID.has(Number(row.source_id)))
}

/**
 * Reports whether `localityScope` contains at least one zero-ODbL address row in `handle`.
 */
export function localityScopeExistsInRegion(handle: OpenAddressRegionDBs, localityScope: string): boolean {
	if (!localityScope.length) return false

	const rows = handle.lookupDB
		.prepare("SELECT source_id FROM key_locality WHERE scope = ? LIMIT ?")
		.all(localityScope, SCOPE_EXISTS_PROBE_LIMIT) as Array<{ source_id: number }>

	return rows.some((row) => handle.allowedSourcesByID.has(Number(row.source_id)))
}

/**
 * Reports whether at least one zero-ODbL address row shares both `postcodeScope` and `localityScope`.
 */
export function postcodeAndLocalityOverlapInRegion(
	handle: OpenAddressRegionDBs,
	postcodeScope: string,
	localityScope: string
): boolean {
	if (!postcodeScope.length || !localityScope.length) return false

	const rows = handle.lookupDB
		.prepare(
			"SELECT kp.source_id FROM key_postcode kp " +
				"JOIN key_locality kl ON kp.address_id = kl.address_id " +
				"WHERE kp.scope = ? AND kl.scope = ? LIMIT ?"
		)
		.all(postcodeScope, localityScope, OVERLAP_PROBE_LIMIT) as Array<{ source_id: number }>

	return rows.some((row) => handle.allowedSourcesByID.has(Number(row.source_id)))
}

/**
 * Reports whether any of `streetKeys` exists inside `postcodeScope`.
 */
export function streetExistsInPostcodeScope(
	handle: OpenAddressRegionDBs,
	postcodeScope: string,
	streetKeys: readonly string[]
): boolean {
	if (!postcodeScope.length) return false

	const useStreetTable = regionHasTable(handle, "street_postcode")

	const stmt = useStreetTable
		? handle.lookupDB.prepare("SELECT 1 FROM street_postcode WHERE scope = ? AND street = ? LIMIT 1")
		: handle.lookupDB.prepare("SELECT source_id FROM key_postcode WHERE scope = ? AND street = ? LIMIT ?")

	for (const streetKey of streetKeys) {
		if (!streetKey.length) continue

		if (useStreetTable) {
			if (stmt.get(postcodeScope, streetKey) != null) return true
		} else {
			const rows = stmt.all(postcodeScope, streetKey, SCOPE_EXISTS_PROBE_LIMIT) as Array<{ source_id: number }>

			if (rows.some((entry) => handle.allowedSourcesByID.has(Number(entry.source_id)))) return true
		}
	}

	return false
}

/**
 * Result of searching for 1-edit street candidates at `(scope, numberKey)`.
 */
export interface ScopedEdit1StreetSearchResult {
	readonly edit1AtPremiseByCanon: ReadonlyMap<string, BlindedAddressRegisterCandidate[]>
	readonly scopeCompetingCanons: ReadonlySet<string>
	readonly scopeTruncated: boolean
}

function candidateComparisonTarget(
	writtenCanon: CanonicalStreetKey,
	candCanon: CanonicalStreetKey,
	regStreet: string
): string | null {
	if (writtenCanon.thoroughfareClass != null) {
		return candCanon.thoroughfareClass === writtenCanon.thoroughfareClass ? candCanon.core : null
	}

	if (candCanon.thoroughfareClass == null) {
		return candCanon.core
	}

	return foldKeyText(foldLatinNonNFKD(regStreet)) || null
}

function collectCompetingScopeCanons(
	handle: OpenAddressRegionDBs,
	scopeKind: "postcode" | "locality",
	scopeValue: string,
	writtenCanon: CanonicalStreetKey,
	locale: StreetLocale,
	scopeCompetingCanons: Set<string>
): boolean {
	const scopeStreets = distinctStreetsInScope(handle, scopeKind, scopeValue)

	if (scopeStreets == null) return true

	for (const scopeStreet of scopeStreets) {
		const candCanon = canonicalStreetKey(scopeStreet, locale)
		const target = candidateComparisonTarget(writtenCanon, candCanon, scopeStreet)

		if (target == null) continue

		if (Math.abs(target.length - writtenCanon.core.length) > 1) continue

		if (oneEditDistance(writtenCanon.core, target) <= 1) {
			scopeCompetingCanons.add(candCanon.key)
		}
	}

	return false
}

function scanPigeonholeRange(
	handle: OpenAddressRegionDBs,
	coreTable: "street_core_postcode" | "street_core_locality",
	scopeValue: string,
	revFlag: 0 | 1,
	prefix: string,
	upper: string | null
): Array<{ street_canon: string; street: string }> | null {
	const rows = (
		upper != null
			? handle.lookupDB
					.prepare(
						`SELECT street_canon, street FROM ${coreTable} ` +
							"WHERE scope = ? AND rev_flag = ? AND core_key >= ? AND core_key < ? LIMIT ?"
					)
					.all(scopeValue, revFlag, prefix, upper, PIGEONHOLE_RANGE_ROW_CAP + 1)
			: handle.lookupDB
					.prepare(
						`SELECT street_canon, street FROM ${coreTable} ` +
							"WHERE scope = ? AND rev_flag = ? AND core_key >= ? LIMIT ?"
					)
					.all(scopeValue, revFlag, prefix, PIGEONHOLE_RANGE_ROW_CAP + 1)
	) as Array<{ street_canon: string; street: string }>

	if (rows.length > PIGEONHOLE_RANGE_ROW_CAP) return null

	return rows
}

function searchEdit1ViaStreetCoreIndex(params: {
	readonly session: BlindedRegisterLookup
	readonly handle: OpenAddressRegionDBs
	readonly country: string
	readonly scopeKind: "postcode" | "locality"
	readonly scopeValue: string
	readonly numberKey: string
	readonly writtenCanon: CanonicalStreetKey
	readonly rejectNumericOnlyDiff: boolean
	readonly edit1AtPremiseByCanon: Map<string, BlindedAddressRegisterCandidate[]>
	readonly scopeCompetingCanons: Set<string>
}): boolean {
	const {
		session,
		handle,
		country,
		scopeKind,
		scopeValue,
		numberKey,
		writtenCanon,
		rejectNumericOnlyDiff,
		edit1AtPremiseByCanon,
		scopeCompetingCanons,
	} = params

	const coreTable = scopeKind === "postcode" ? "street_core_postcode" : "street_core_locality"
	const keyTable = scopeKind === "postcode" ? "key_postcode" : "key_locality"

	const matchBasis =
		scopeKind === "postcode" ? BlindedAddressMatchBasis.KeyPostcode : BlindedAddressMatchBasis.KeyLocality

	const bounds = pigeonholeCorePrefixes(writtenCanon.core)

	if (bounds == null) return false

	const forwardRows = scanPigeonholeRange(handle, coreTable, scopeValue, 0, bounds.forwardPrefix, bounds.forwardUpper)
	const reverseRows = scanPigeonholeRange(handle, coreTable, scopeValue, 1, bounds.reversePrefix, bounds.reverseUpper)

	if (forwardRows == null || reverseRows == null) return true

	const seenStreets = new Set<string>()

	for (const row of [...forwardRows, ...reverseRows]) {
		const regStreet = String(row.street ?? "")

		if (!regStreet.length || seenStreets.has(regStreet)) continue

		seenStreets.add(regStreet)

		const candCanon = parseCanonicalStreetKey(String(row.street_canon ?? ""))

		if (candCanon.thoroughfareClass !== writtenCanon.thoroughfareClass) continue

		if (Math.abs(candCanon.core.length - writtenCanon.core.length) > 1) continue

		const dist = oneEditDistance(writtenCanon.core, candCanon.core)

		if (dist > 1) continue

		scopeCompetingCanons.add(candCanon.key)

		if (dist !== 1) continue

		if (rejectNumericOnlyDiff && isNumericOnlySingleEdit(writtenCanon.core, candCanon.core)) continue

		const ids = queryKeyTableAddressIDs(handle, keyTable, scopeValue, [regStreet], numberKey, SCOPE_EXISTS_PROBE_LIMIT)

		for (const addressID of ids) {
			const detail = session.readAddressDetail(handle, addressID, matchBasis, country)

			if (detail == null) continue

			const existing = edit1AtPremiseByCanon.get(candCanon.key)

			if (existing != null) {
				existing.push(detail)
			} else {
				edit1AtPremiseByCanon.set(candCanon.key, [detail])
			}
		}
	}

	return false
}

function searchEdit1InScope(params: {
	readonly session: BlindedRegisterLookup
	readonly regions: readonly AddressRegionHandleMeta[]
	readonly country: string
	readonly scopeKind: "postcode" | "locality"
	readonly scopeValue: string
	readonly numberKey: string
	readonly writtenCanon: CanonicalStreetKey
	readonly locale: StreetLocale
	readonly rejectNumericOnlyDiff: boolean
}): ScopedEdit1StreetSearchResult {
	const edit1AtPremiseByCanon = new Map<string, BlindedAddressRegisterCandidate[]>()
	const scopeCompetingCanons = new Set<string>()
	let scopeTruncated = false

	const { session, regions, country, scopeKind, scopeValue, numberKey, writtenCanon, locale, rejectNumericOnlyDiff } =
		params

	const coreTable = scopeKind === "postcode" ? "street_core_postcode" : "street_core_locality"
	const keyTable = scopeKind === "postcode" ? "key_postcode" : "key_locality"

	const matchBasis =
		scopeKind === "postcode" ? BlindedAddressMatchBasis.KeyPostcode : BlindedAddressMatchBasis.KeyLocality

	for (const meta of regions) {
		const handle = session.openRegion(meta)

		if (!handle.allowedSourcesByID.size) continue

		if (regionHasTable(handle, coreTable)) {
			const truncated = searchEdit1ViaStreetCoreIndex({
				session,
				handle,
				country,
				scopeKind,
				scopeValue,
				numberKey,
				writtenCanon,
				rejectNumericOnlyDiff,
				edit1AtPremiseByCanon,
				scopeCompetingCanons,
			})

			if (truncated) {
				scopeTruncated = true
			}

			continue
		}

		const premiseRows = handle.lookupDB
			.prepare(`SELECT street, address_id, source_id FROM ${keyTable} WHERE scope = ? AND number = ? LIMIT ?`)
			.all(scopeValue, numberKey, MAX_SAME_PREMISE_STREETS) as Array<{
			street: string
			address_id: number
			source_id: number
		}>

		for (const entry of premiseRows) {
			if (!handle.allowedSourcesByID.has(Number(entry.source_id))) continue

			const regStreet = String(entry.street ?? "")
			const candCanon = canonicalStreetKey(regStreet, locale)
			const target = candidateComparisonTarget(writtenCanon, candCanon, regStreet)

			if (target == null) continue

			if (Math.abs(target.length - writtenCanon.core.length) > 1) continue

			if (oneEditDistance(writtenCanon.core, target) !== 1) continue

			if (rejectNumericOnlyDiff && isNumericOnlySingleEdit(writtenCanon.core, target)) continue

			const detail = session.readAddressDetail(handle, Number(entry.address_id), matchBasis, country)

			if (detail == null) continue

			const existing = edit1AtPremiseByCanon.get(candCanon.key)

			if (existing != null) {
				existing.push(detail)
			} else {
				edit1AtPremiseByCanon.set(candCanon.key, [detail])
			}
		}

		if (edit1AtPremiseByCanon.size) {
			const truncated = collectCompetingScopeCanons(
				handle,
				scopeKind,
				scopeValue,
				writtenCanon,
				locale,
				scopeCompetingCanons
			)

			if (truncated) {
				scopeTruncated = true
			}
		}
	}

	return { edit1AtPremiseByCanon, scopeCompetingCanons, scopeTruncated }
}

/**
 * Finds zero-ODbL register streets at `(postcodeScope, numberKey)` within edit distance 1.
 *
 * Falls back to `(localityScope, numberKey)` when postcode lookup yields no candidates
 * (such as registers with `postcode IS NULL` or inputs without a postcode).
 *
 * When `writtenCanon.thoroughfareClass` is set, restricts matches to that class.
 * Otherwise compares the full folded street name (at least {@link MIN_FUZZY_CORE_LENGTH} characters).
 */
export function findScopedEdit1StreetCandidates(params: {
	readonly session: BlindedRegisterLookup
	readonly regions: readonly AddressRegionHandleMeta[]
	readonly country: string
	readonly postcodeScope: string
	readonly localityScope?: string
	readonly numberKey: string
	readonly writtenCanon: CanonicalStreetKey
	readonly locale: StreetLocale
	readonly rejectNumericOnlyDiff?: boolean
}): ScopedEdit1StreetSearchResult {
	const empty: ScopedEdit1StreetSearchResult = {
		edit1AtPremiseByCanon: new Map(),
		scopeCompetingCanons: new Set(),
		scopeTruncated: false,
	}

	const {
		session,
		regions,
		country,
		postcodeScope,
		localityScope = "",
		numberKey,
		writtenCanon,
		locale,
		rejectNumericOnlyDiff = false,
	} = params

	if (
		writtenCanon.core.length < MIN_FUZZY_CORE_LENGTH ||
		!numberKey.length ||
		(!postcodeScope.length && !localityScope.length)
	) {
		return empty
	}

	if (postcodeScope.length) {
		const postcodeResult = searchEdit1InScope({
			session,
			regions,
			country,
			scopeKind: "postcode",
			scopeValue: postcodeScope,
			numberKey,
			writtenCanon,
			locale,
			rejectNumericOnlyDiff,
		})

		if (postcodeResult.edit1AtPremiseByCanon.size || postcodeResult.scopeTruncated || !localityScope.length) {
			return postcodeResult
		}
	}

	if (localityScope.length) {
		return searchEdit1InScope({
			session,
			regions,
			country,
			scopeKind: "locality",
			scopeValue: localityScope,
			numberKey,
			writtenCanon,
			locale,
			rejectNumericOnlyDiff,
		})
	}

	return empty
}
