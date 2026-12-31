// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The one registry of synthetic place-id ranges, and of the range `mailwoman` mints WOF records from.
 *
 *   An upstream WOF id is below {@link WOF_ID_CEILING}, and a WOF record minted in a `mailwoman` fork takes an id from
 *   {@link MAILWOMAN_WOF_ID_BASE}. Every other source whose places a gazetteer artifact adds mints ids from a higher base.
 *   The bases must be pairwise distinct. The candidate table's `candidate_ancestor` and
 *   `candidate_interval` sidecars are keyed only by `spr_id`, a result's `placeID` labels each id by its source
 *   through {@link formatPlaceID}, and the backend's `ancestors(id)` answers whichever row wrote last. Two builders that
 *   pick the same base give two places one id — which happened twice while each builder kept its own list of the ranges
 *   it believed were taken (NZ localities and Code-Point Open both at 9.7e12, 3,033 shared ids in the served table. CZ
 *   districts and the NI OSM postcodes both at 9.8e12). A docstring cannot enforce distinctness. This module and its
 *   test do.
 *
 *   Add a range here, never at the builder. Each holds at least 5e10 ids against a largest occupancy of 1.75 M
 *   (Code-Point Open), so spacing isn't the constraint. The registry is.
 */

/**
 * Upstream Who's On First ids sit strictly below this ceiling.
 *
 * Every `mailwoman`-minted WOF id and every synthetic base sit above it.
 */
export const WOF_ID_CEILING = 2_000_000_000

/**
 * Smallest id admitted as an upstream Who's On First postalcode in `candidate.db`.
 *
 * Upstream WOF postalcode repositories start well above this floor
 * (`postalcode-gb.db` at 38,104,326, `postalcode-intl.db` at 421,229,545, `postalcode-us.db` at
 * 421,385,675, and `postalcode-jp.db` at 538,103,783), and Null Island is the only WOF record below it.
 * Sequential `1..N` ids from a non-WOF extract sit below this floor and are refused
 * unless assigned into a declared synthetic postcode range.
 */
export const WOF_POSTAL_ID_FLOOR = 1_000_000

/**
 * The first id of the WOF records minted in the `mailwoman` forks, `989 5xx xxxx`.
 *
 * 9895 is the integer code point of `⚧`, so a record's id identifies it as one of ours.
 * The range holds one million ids, above every upstream WOF id and below every synthetic base.
 */
export const MAILWOMAN_WOF_ID_BASE = 9_895_000_000

/**
 * The first id past the `mailwoman` WOF range.
 */
export const MAILWOMAN_WOF_ID_END = 9_896_000_000

/**
 * Reports whether an id was minted in the `mailwoman` WOF range.
 */
export function isMailwomanWOFID(id: number): boolean {
	return Number.isInteger(id) && id >= MAILWOMAN_WOF_ID_BASE && id < MAILWOMAN_WOF_ID_END
}

/**
 * What an id of the `mailwoman` WOF range identifies when no fork record holds it.
 */
export interface ReservedWOFID {
	/**
	 * The `mailwoman` fork whose definition file states the id.
	 */
	repository: "whosonfirst-properties" | "whosonfirst-sources"
	/**
	 * The definition the id identifies: a property such as `ovtr:id`, or a source's prefix.
	 */
	definition: string
}

/**
 * Each id of the `mailwoman` WOF range that identifies a property or source
 * definition, with what it identifies.
 *
 * A fork holds no record under one of these ids, so {@link nextMailwomanWOFID}
 * can't learn it from the forks and passes over it here.
 * Each id was drawn at random from the range, above the largest record id the forks held at the time.
 *
 * To reserve another, draw one the same way and add its entry in the change that adds the definition file.
 */
export const MAILWOMAN_RESERVED_WOF_IDS: ReadonlyMap<number, ReservedWOFID> = new Map([
	[9_895_173_981, { repository: "whosonfirst-properties", definition: "gn:admin2_code" }],
	[9_895_257_979, { repository: "whosonfirst-properties", definition: "mailwoman:sources" }],
	[9_895_370_366, { repository: "whosonfirst-properties", definition: "uscensus:cbsafp" }],
	[9_895_383_830, { repository: "whosonfirst-properties", definition: "ovtr:id" }],
	[9_895_877_104, { repository: "whosonfirst-sources", definition: "ovtr" }],
])

/**
 * The next free id in the `mailwoman` WOF range: one past the largest id already
 * minted there, or the range's first id when none is.
 *
 * An id of {@link MAILWOMAN_RESERVED_WOF_IDS} is passed over.
 * Ids outside the range are ignored.
 *
 * @throws When the range is exhausted.
 */
export function nextMailwomanWOFID(minted: Iterable<number>): number {
	let largest = MAILWOMAN_WOF_ID_BASE - 1

	for (const id of minted) {
		if (isMailwomanWOFID(id) && id > largest) {
			largest = id
		}
	}

	let next = largest + 1

	while (MAILWOMAN_RESERVED_WOF_IDS.has(next)) {
		next++
	}

	if (next >= MAILWOMAN_WOF_ID_END) throw new Error(`the mailwoman WOF id range ends at ${MAILWOMAN_WOF_ID_END - 1}`)

	return next
}

/**
 * Overture-sourced admin rows (`add-overture`).
 *
 * Above any real WOF id.
 */
export const OVERTURE_ID_BASE = 8_000_000_000_000

/**
 * The places and aliases the GeoNames step adds (`@mailwoman/resolver-wof-sqlite/geonames`).
 */
export const GEONAMES_ID_BASE = 9_000_000_000_000

/**
 * Reports whether an id belongs to the Overture Divisions part of an admin or candidate gazetteer.
 *
 * The part is ODbL-1.0 and the rest of the file isn't, so a pass that reads one part's rows to
 * change the other's needs this test, and the Overture part's offer selects its rows with it.
 */
export function isOverturePartID(id: number): boolean {
	return id >= OVERTURE_ID_BASE && id < GEONAMES_ID_BASE
}

/**
 * GeoNames postal rows (`@mailwoman/resolver-wof-sqlite/geonames`).
 */
export const GEONAMES_POSTAL_ID_BASE = 9_500_000_000_000

/**
 * The id the GeoNames step gives the place GeoNames numbers `geonameid`:
 * {@link GEONAMES_ID_BASE} plus that number.
 *
 * The id is computed from the GeoNames record's own number.
 * A place keeps its id whichever other countries a build adds, and every build of
 * one GeoNames dump numbers its places the same way.
 *
 * @throws When `geonameid` isn't a positive integer below the GeoNames range's width.
 */
export function geonamesPlaceID(geonameid: number): number {
	if (!Number.isInteger(geonameid) || geonameid <= 0 || geonameid >= GEONAMES_POSTAL_ID_BASE - GEONAMES_ID_BASE) {
		throw new RangeError(`geonameid ${geonameid} falls outside the GeoNames id range`)
	}

	return GEONAMES_ID_BASE + geonameid
}

/**
 * The Dutch PC6 postcode database (`gazetteer build nl-pc6`).
 */
export const NL_PC6_ID_BASE = 9_600_000_000_000

/**
 * The linz-derived New Zealand locality database (`gazetteer build nz-localities`).
 */
export const NZ_LOCALITY_ID_BASE = 9_650_000_000_000

/**
 * Code-Point Open, the GB postcode database (`gazetteer build postcode-codepoint`).
 */
export const CODEPOINT_ID_BASE = 9_700_000_000_000

/**
 * The Northern Ireland OSM postcode database (`gazetteer build postcode-ni-osm`).
 */
export const NI_OSM_ID_BASE = 9_800_000_000_000

/**
 * The Prague municipal districts (`gazetteer build cz-districts`).
 */
export const CZ_DISTRICT_ID_BASE = 9_850_000_000_000

/**
 * Taiwan's 鄉鎮市區 from the civil-affairs register (`gazetteer build tw-districts`).
 */
export const TW_DISTRICT_ID_BASE = 9_900_000_000_000

/**
 * French communes absent from Who's On First, built from Base Adresse
 * Nationale (`gazetteer build fr-communes`).
 */
export const FR_BAN_LOCALITY_ID_BASE = 9_950_000_000_000

/**
 * Offsets for Corsican INSEE commune codes (`2Axxx` and `2Bxxx`) inside
 * {@link FR_BAN_LOCALITY_ID_BASE}, sitting above the five-digit numeric range `00000`–`99999`.
 */
const FR_BAN_CORSICA_2A_OFFSET = 200_000
const FR_BAN_CORSICA_2B_OFFSET = 210_000

/**
 * Computes the deterministic synthetic id for a French commune identified by its five-character INSEE code.
 *
 * Five-digit numeric codes (`01001`–`98833`) map to {@link FR_BAN_LOCALITY_ID_BASE}
 * plus their numeric value, while Corsican codes (`2Axxx`, `2Bxxx`) map to
 * disjoint bands starting at +200,000 and +210,000.
 * Every build assigns the same id to a commune regardless of which other communes are emitted.
 *
 * @throws When `codeInsee` isn't a five-character INSEE commune code (`\d{5}` or `2[AB]\d{3}`).
 */
export function frBANCommuneID(codeInsee: string): number {
	const code = codeInsee.trim().toUpperCase()

	if (/^\d{5}$/.test(code)) {
		return FR_BAN_LOCALITY_ID_BASE + Number(code)
	}

	const corsica = /^2([AB])(\d{3})$/.exec(code)

	if (corsica) {
		const offset = corsica[1] === "A" ? FR_BAN_CORSICA_2A_OFFSET : FR_BAN_CORSICA_2B_OFFSET

		return FR_BAN_LOCALITY_ID_BASE + offset + Number(corsica[2])
	}

	throw new RangeError(`INSEE commune code "${codeInsee}" cannot be mapped into the fr-ban-locality id range`)
}

/**
 * Overture-derived postcode centroids (`postalcode-<cc>-overture.db`).
 *
 * Holds a 1e12 span partitioned into 1e9-wide per-country bands so countries built
 * separately never share an id and never collide with Who's On First records.
 */
export const OVERTURE_POSTAL_ID_BASE = 10_000_000_000_000

/**
 * GeoNames international postcode extracts (`mailwoman gazetteer postcode-intl`).
 *
 * Replaces the unregistered `8_000_000_000` base that previously sat below {@link MAILWOMAN_WOF_ID_BASE}.
 */
export const GEONAMES_INTL_POSTAL_ID_BASE = 11_000_000_000_000

/**
 * First id past {@link GEONAMES_INTL_POSTAL_ID_BASE}.
 */
export const GEONAMES_INTL_POSTAL_ID_END = 12_000_000_000_000

/**
 * India Post PIN code centroids and bounding boxes (`postalcode-in-indiapost.db`).
 *
 * Six-digit numeric PIN codes (`100000`–`899999`) map deterministically to
 * {@link INDIA_POST_POSTAL_ID_BASE} plus their numeric value.
 */
export const INDIA_POST_POSTAL_ID_BASE = 12_000_000_000_000

/**
 * First id past {@link INDIA_POST_POSTAL_ID_BASE}.
 */
export const INDIA_POST_POSTAL_ID_END = 12_100_000_000_000

/**
 * Computes the deterministic synthetic id for an Indian six-digit PIN code
 * inside {@link INDIA_POST_POSTAL_ID_BASE}.
 *
 * @throws When `pincode` isn't a six-digit Indian PIN (`[1-8]\d{5}`).
 */
export function indiaPostPINID(pincode: string): number {
	const cleaned = pincode.replaceAll(/\s+/gu, "")

	if (!/^[1-8]\d{5}$/u.test(cleaned)) {
		throw new RangeError(`India Post PIN "${pincode}" cannot be mapped into the indiapost-postal id range`)
	}

	return INDIA_POST_POSTAL_ID_BASE + Number(cleaned)
}

/**
 * Width of the partitioned country-hashed postcode ranges
 * ({@link OVERTURE_POSTAL_ID_BASE} and {@link GEONAMES_INTL_POSTAL_ID_BASE}).
 */
export const SYNTHETIC_POSTCODE_RANGE_WIDTH = 1_000_000_000_000

/**
 * Per-country stride inside a partitioned synthetic postcode range: 1e9 ids per ISO-2 code.
 *
 * 676 two-letter ASCII codes plus one fallback bucket use 677e9 ids, leaving
 * headroom inside {@link SYNTHETIC_POSTCODE_RANGE_WIDTH}.
 */
export const SYNTHETIC_POSTCODE_COUNTRY_STRIDE = 1_000_000_000

/**
 * Legacy unregistered base once written by `mailwoman gazetteer postcode-intl`.
 *
 * `stageExtractRows` remaps rows in `[LEGACY_GEONAMES_INTL_ID_BASE, LEGACY_GEONAMES_INTL_ID_END)`
 * into {@link GEONAMES_INTL_POSTAL_ID_BASE} so un-rebuilt extracts cannot leak
 * unregistered ids into `candidate.db`.
 */
export const LEGACY_GEONAMES_INTL_ID_BASE = 8_000_000_000

/**
 * Exclusive upper bound of the legacy unregistered `postcode-intl` id range.
 */
export const LEGACY_GEONAMES_INTL_ID_END = 9_000_000_000

/**
 * Every synthetic range, ascending.
 *
 * The test over this table is what keeps the bases distinct and spaced.
 * A builder reads its own constant above and never this list.
 */
export const SYNTHETIC_ID_RANGES = [
	{ name: "overture", base: OVERTURE_ID_BASE },
	{ name: "geonames", base: GEONAMES_ID_BASE },
	{ name: "geonames-postal", base: GEONAMES_POSTAL_ID_BASE },
	{ name: "nl-pc6", base: NL_PC6_ID_BASE },
	{ name: "nz-locality", base: NZ_LOCALITY_ID_BASE },
	{ name: "codepoint", base: CODEPOINT_ID_BASE },
	{ name: "ni-osm", base: NI_OSM_ID_BASE },
	{ name: "cz-district", base: CZ_DISTRICT_ID_BASE },
	{ name: "tw-district", base: TW_DISTRICT_ID_BASE },
	{ name: "fr-ban-locality", base: FR_BAN_LOCALITY_ID_BASE },
	{ name: "overture-postal", base: OVERTURE_POSTAL_ID_BASE },
	{ name: "geonames-intl-postal", base: GEONAMES_INTL_POSTAL_ID_BASE },
	{ name: "indiapost-postal", base: INDIA_POST_POSTAL_ID_BASE },
] as const satisfies ReadonlyArray<{ readonly name: string; readonly base: number }>

/**
 * A registered synthetic range name from {@link SYNTHETIC_ID_RANGES}.
 */
export type SyntheticIDRangeName = (typeof SYNTHETIC_ID_RANGES)[number]["name"]

/**
 * One synthetic range entry with its exclusive upper bound.
 */
export interface SyntheticIDRangeBound {
	readonly name: SyntheticIDRangeName
	readonly base: number
	readonly end: number
}

/**
 * The smallest room any range is given before the next base.
 *
 * Code-Point Open, the largest occupant, holds 1.75 M ids.
 */
export const SYNTHETIC_ID_RANGE_MIN_WIDTH = 50_000_000_000

/**
 * Synthetic ranges that hold postcode places rather than administrative places.
 */
const SYNTHETIC_POSTCODE_RANGE_NAMES: ReadonlySet<SyntheticIDRangeName> = new Set([
	"geonames-postal",
	"nl-pc6",
	"codepoint",
	"ni-osm",
	"overture-postal",
	"geonames-intl-postal",
	"indiapost-postal",
])

/**
 * Synthetic ranges backed by ODbL-1.0 sources (`overture` divisions, `ni-osm` postcodes,
 * and `overture-postal` centroids).
 */
const ODBL_SYNTHETIC_RANGE_NAMES: ReadonlySet<SyntheticIDRangeName> = new Set(["overture", "ni-osm", "overture-postal"])

/**
 * Range bounds derived from {@link SYNTHETIC_ID_RANGES} in ascending base order.
 */
const SYNTHETIC_ID_BOUNDS: readonly SyntheticIDRangeBound[] = SYNTHETIC_ID_RANGES.map((range, index) => ({
	name: range.name,
	base: range.base,
	end: SYNTHETIC_ID_RANGES[index + 1]?.base ?? INDIA_POST_POSTAL_ID_END,
}))

/**
 * Registered synthetic place-id ranges carrying an ODbL-1.0 obligation in `candidate.db`.
 */
export const ODBL_SYNTHETIC_ID_RANGES: readonly SyntheticIDRangeBound[] = SYNTHETIC_ID_BOUNDS.filter((bound) =>
	ODBL_SYNTHETIC_RANGE_NAMES.has(bound.name)
)

const ODBL_EXPLICIT_PLACE_ID_PREFIX_RE = /^(?:osm|openstreetmap|overture-divisions|overture-postal|ni-osm):/iu

/**
 * All valid prefixes of a gazetteer place identifier (`wof`, every synthetic range name, and `place`).
 */
const KNOWN_PLACE_ID_PREFIXES: ReadonlySet<string> = new Set([
	"wof",
	"place",
	...SYNTHETIC_ID_RANGES.map((range) => range.name),
])

/**
 * Returns the registered synthetic range containing `id`, or `null` when `id` isn't in any synthetic range.
 */
export function syntheticIDRangeOf(id: number): SyntheticIDRangeBound | null {
	if (!Number.isInteger(id) || id < OVERTURE_ID_BASE) return null

	for (const bound of SYNTHETIC_ID_BOUNDS) {
		if (id >= bound.base && id < bound.end) return bound
	}

	return null
}

/**
 * Reports whether `id` is a real Who's On First id
 * (upstream below {@link WOF_ID_CEILING} or minted in the `mailwoman` WOF range).
 */
export function isWOFPlaceID(id: number): boolean {
	return Number.isInteger(id) && id > 0 && (id < WOF_ID_CEILING || isMailwomanWOFID(id))
}

/**
 * Reports whether `id` falls in any registered synthetic place-id range.
 */
export function isSyntheticPlaceID(id: number): boolean {
	return syntheticIDRangeOf(id) !== null
}

/**
 * Reports whether `id` falls in a registered synthetic postcode range.
 *
 * Synthetic postcode records are point-only rows from postcode extracts.
 * They have neither polygon geometry nor Wikidata concordances, and they have zero
 * rows in `candidate_ancestor` or `candidate_interval`.
 */
export function isSyntheticPostcodeID(id: number): boolean {
	const range = syntheticIDRangeOf(id)

	return range !== null && SYNTHETIC_POSTCODE_RANGE_NAMES.has(range.name)
}

/**
 * Reports whether `id` is an Overture postcode centroid id
 * inside `[OVERTURE_POSTAL_ID_BASE, GEONAMES_INTL_POSTAL_ID_BASE)`.
 */
export function isOverturePostalID(id: number): boolean {
	return Number.isInteger(id) && id >= OVERTURE_POSTAL_ID_BASE && id < GEONAMES_INTL_POSTAL_ID_BASE
}

/**
 * Reports whether `id` belongs to an ODbL-1.0 synthetic range in `candidate.db`
 * (`overture`, `ni-osm`, or `overture-postal`).
 */
export function isODbLSyntheticPlaceID(id: number): boolean {
	const range = syntheticIDRangeOf(id)

	return range !== null && ODBL_SYNTHETIC_RANGE_NAMES.has(range.name)
}

/**
 * Reports whether a numeric `spr_id` or formatted place identifier has ODbL or OpenStreetMap provenance.
 *
 * Matches ODbL `overture:<spr_id>` division rows (ids in `[OVERTURE_ID_BASE, GEONAMES_ID_BASE)`),
 * `overture-postal:` and `ni-osm:` synthetic ranges, and `osm:` / `openstreetmap:` identifiers.
 * Leaves permissive Overture Places (`overture:places`) and address layers unaffected.
 */
export function isODbLPlaceID(placeID: number | string | null | undefined): boolean {
	if (placeID == null) return false

	if (typeof placeID === "number") {
		return isODbLSyntheticPlaceID(placeID)
	}

	const trimmed = placeID.trim()

	if (!trimmed) return false

	if (/^\d+$/u.test(trimmed)) {
		const numeric = Number(trimmed)

		return Number.isSafeInteger(numeric) && isODbLSyntheticPlaceID(numeric)
	}

	const parsed = parsePlaceID(trimmed)

	if (parsed != null) {
		return isODbLSyntheticPlaceID(parsed.id)
	}

	return ODBL_EXPLICIT_PLACE_ID_PREFIX_RE.test(trimmed)
}

/**
 * Reports whether `id` is admitted as a postcode `spr_id` in `candidate.db`: either an upstream
 * WOF postalcode id (`[WOF_POSTAL_ID_FLOOR, WOF_ID_CEILING)` or `mailwoman`-minted WOF)
 * or a registered synthetic postcode id.
 */
export function isValidPostcodePlaceID(id: number): boolean {
	if (!Number.isInteger(id) || id <= 0) return false

	if (isSyntheticPostcodeID(id)) return true

	return (id >= WOF_POSTAL_ID_FLOOR && id < WOF_ID_CEILING) || isMailwomanWOFID(id)
}

/**
 * Returns the canonical source prefix for a gazetteer `spr_id`: `"wof"` for real
 * WOF ids, the registered synthetic range name for a synthetic id, or `null`
 * when `id` falls outside every registered range.
 */
export function placeIDSource(id: number): SyntheticIDRangeName | "wof" | null {
	if (!Number.isInteger(id) || id <= 0) return null

	if (isWOFPlaceID(id)) return "wof"

	return syntheticIDRangeOf(id)?.name ?? null
}

/**
 * Formats a gazetteer `spr_id` as `<source>:<id>`, labeling each synthetic range
 * by its own source instead of assuming Who's On First.
 *
 * Real WOF ids format as `wof:<id>`.
 * Registered synthetic ids format as `<range>:<id>`
 * (such as `overture-postal:10052...` or `geonames-postal:9500000088047`).
 *
 * An unregistered id formats as `place:<id>` so it never impersonates a WOF record.
 */
export function formatPlaceID(id: number): string {
	const source = placeIDSource(id) ?? "place"

	return `${source}:${id}`
}

/**
 * Parses a gazetteer place ID (`wof:<id>`, `<synthetic-source>:<id>`, or `place:<id>`)
 * into its source label and numeric `spr_id`.
 *
 * Returns `null` for non-gazetteer identifiers (such as `wikidata:Q160409`, `openstreetmap:W123`, or a
 * GeoNames landmark id like `geonames:5820753` whose number sits outside the synthetic `geonames` range).
 */
export function parsePlaceID(placeID: string | null | undefined): { source: string; id: number } | null {
	if (!placeID) return null

	const match = /^([a-z0-9-]+):(\d+)$/.exec(placeID)

	if (!match) return null

	const source = match[1]!

	if (!KNOWN_PLACE_ID_PREFIXES.has(source)) return null

	const id = Number(match[2])

	if (!Number.isSafeInteger(id) || id <= 0) return null

	if (source === "wof") return { source, id }

	if (source === "place") return placeIDSource(id) === null ? { source, id } : null

	return syntheticIDRangeOf(id)?.name === source ? { source, id } : null
}

/**
 * Parses a gazetteer place ID back to its numeric `spr_id`, returning `null` for non-gazetteer identifiers.
 */
export function sprIDFromPlaceID(placeID: string | null | undefined): number | null {
	return parsePlaceID(placeID)?.id ?? null
}

/**
 * Character code of uppercase ASCII `A`, used to index two-letter ISO country codes.
 */
const ASCII_UPPER_A = 65

/**
 * Count of uppercase ASCII letters (`A` through `Z`) in one position of an ISO-2 country code.
 */
const ASCII_LETTER_COUNT = 26

/**
 * Maps an ISO-2 country code to a deterministic band index in `[0, 676]`.
 */
function countryBandIndex(country: string): number {
	const upper = country.trim().toUpperCase()

	if (upper.length === 2) {
		const a = upper.charCodeAt(0) - ASCII_UPPER_A
		const b = upper.charCodeAt(1) - ASCII_UPPER_A

		if (a >= 0 && a < ASCII_LETTER_COUNT && b >= 0 && b < ASCII_LETTER_COUNT) {
			return a * ASCII_LETTER_COUNT + b
		}
	}

	return ASCII_LETTER_COUNT * ASCII_LETTER_COUNT
}

/**
 * Pure platform-neutral 48-bit hash of a UTF-16 string mapped into `[0, SYNTHETIC_POSTCODE_COUNTRY_STRIDE)`.
 */
function hashPostcodeOffset(key: string): number {
	let h1 = 0x81_1c_9d_c5
	let h2 = 0x9e_37_79_b9

	for (let i = 0; i < key.length; i++) {
		const code = key.charCodeAt(i)

		h1 = Math.imul(h1 ^ code, 0x01_00_01_93) >>> 0
		h2 = Math.imul(h2 ^ (code + i * 31), 0x85_eb_ca_6b) >>> 0
	}

	h1 = Math.imul(h1 ^ (h1 >>> 16), 0x85_eb_ca_6b) >>> 0
	h2 = Math.imul(h2 ^ (h2 >>> 13), 0xc2_b2_ae_35) >>> 0

	const combined = (h1 >>> 8) * 0x1_00_00_00 + (h2 >>> 8)

	return combined % SYNTHETIC_POSTCODE_COUNTRY_STRIDE
}

/**
 * Assigns deterministic, collision-free synthetic ids for one country's postcodes inside
 * a partitioned 1e12 range (`OVERTURE_POSTAL_ID_BASE` or `GEONAMES_INTL_POSTAL_ID_BASE`).
 *
 * Each ISO-2 country occupies a disjoint 1e9 band, so separately built country
 * extracts cannot collide with each other.
 * Postcodes are sorted in code-unit order before hashing and linear probing,
 * so the mapping doesn't depend on input scan order.
 */
export function assignSyntheticPostcodeIDs(
	country: string,
	postcodes: Iterable<string>,
	base: number = OVERTURE_POSTAL_ID_BASE
): Map<string, number> {
	const cc = country.trim().toUpperCase() || "??"
	const bandBase = base + countryBandIndex(cc) * SYNTHETIC_POSTCODE_COUNTRY_STRIDE
	const sorted = [...new Set(postcodes)].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
	const taken = new Set<number>()
	const assigned = new Map<string, number>()

	for (const postcode of sorted) {
		let offset = hashPostcodeOffset(`${cc}\0${postcode}`)

		while (taken.has(offset)) {
			offset = (offset + 1) % SYNTHETIC_POSTCODE_COUNTRY_STRIDE
		}

		taken.add(offset)
		assigned.set(postcode, bandBase + offset)
	}

	return assigned
}
