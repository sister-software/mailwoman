// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `@mailwoman/address-id` builds a stable, content-addressed primary key
 *   from a normalized, geocoded address.
 *
 *   International keys use `<cc>[-<region>].<H3-cell>.<hash>`.
 *   Legacy US keys omit `country` and use `<state>.<H3-cell>.<hash>`.
 *
 *   Parts (see {@link createPostalAddressID}):
 *
 *   - **scope prefix** — ISO 3166-1 alpha-2 country code with optional
 *     alphanumeric subdivision (`fr`, `us-tx`, `jp-13`, `in-dl`, `br-sp`),
 *     or a legacy 2-letter US state prefix (`tx`, `ca`, `xx`).
 *   - **H3 cell** — coarse location from coordinates (`latLngToCell` at {@link ADDRESS_H3_RESOLUTION}).
 *   - **hash** — hash of the normalized address text.
 *     This part identifies the address.
 */

import { us } from "@mailwoman/codex"
import { normalize } from "@mailwoman/normalize"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import type { GeoCoordinate } from "@mailwoman/spatial"
import { latLngToCell } from "@sister.software/h3"

/**
 * H3 resolution for the location cell (~174 m edge).
 * Kept coarse so small geocode jitter stays in the same cell.
 */
export const ADDRESS_H3_RESOLUTION = 9

/**
 * A stable address primary key: `<cc>[-<region>].<H3-cell>.<hash>` or legacy `<state>.<H3-cell>.<hash>`.
 * Branded so it isn't confused with a plain string.
 */
export type PostalAddressID = string & { readonly __postalAddressID: unique symbol }

/**
 * Lowercase dot-delimited pattern for international `<cc>[-<region>].<hex-cell>.<hex-hash>`
 * and legacy `<2-letter-state>.<hex-cell>.<hex-hash>` keys.
 */
const POSTAL_ADDRESS_ID_PATTERN = /^([a-z]{2})(?:-([a-z0-9]{1,4}))?\.([0-9a-f]{1,15})\.([0-9a-f]{8,})$/

const COUNTRY_CODE_PATTERN = /^[a-z]{2}$/
const REGION_CODE_PATTERN = /^[a-z0-9]{1,4}$/

/**
 * Number of hex chars from the address hash to keep in the key (64 bits).
 */
const HASH_LENGTH = 16

/**
 * Inputs for {@link createPostalAddressID} and {@link createPostalAddressConcordance}.
 */
export interface CreatePostalAddressIDInput {
	/**
	 * Resolved coordinate from the geocoder.
	 */
	coordinate: GeoCoordinate
	/**
	 * Address string to hash (normalized first).
	 */
	address: string
	/**
	 * ISO 3166-1 alpha-2 country code (`"FR"`, `"US"`, `"JP"`, `"IN"`, `"BR"`).
	 *
	 * When supplied, formats the key as `<cc>.<H3-cell>.<hash>` or `<cc>-<region>.<H3-cell>.<hash>`.
	 * When omitted, preserves the legacy `<state>.<H3-cell>.<hash>` format.
	 */
	country?: string | null
	/**
	 * Optional subdivision or state code (`"TX"`, `"75"`, `"13"`, `"DL"`, `"SP"`, or `"US-TX"`),
	 * normalized to lowercase alphanumeric (`1`–`4` characters) when `country` is supplied.
	 */
	region?: string | null
	/**
	 * Legacy 2-letter US state prefix (`"TX"`, `"CA"`, …).
	 *
	 * Derived from a US ZIP Code when omitted without `country`, falling back to `xx`.
	 * When `country` is supplied and `region` is omitted, acts as a fallback subdivision code.
	 */
	state?: string | null
	/**
	 * H3 resolution for the cell.
	 *
	 * @defaultValue {@linkcode ADDRESS_H3_RESOLUTION}
	 */
	resolution?: number | null
	/**
	 * Optional authoritative external persistent identifier for concordance,
	 * such as a UK UPRN, French BAN `id`, Australian G-NAF PID, or NAD UUID.
	 *
	 * Stored by {@link createPostalAddressConcordance} without altering the
	 * content-addressed {@link PostalAddressID}.
	 */
	externalID?: string | null
	/**
	 * Optional wire source identifier for {@link externalID} (such as `"ban:fr"`, `"os:gb"`, `"usgov-nad"`).
	 */
	externalSource?: string | null
}

/**
 * The parsed parts of a {@link PostalAddressID}.
 *
 * For hyphenated international keys (`us-tx.<cell>.<hash>`), `country` is `"us"`,
 * `region` is `"tx"`, and `state` mirrors `"tx"` for backward compatibility.
 * For bare two-letter prefixes (`fr.<cell>.<hash>` or legacy `tx.<cell>.<hash>`), `country`
 * holds the prefix (or `null` for `xx`), `region` is `null`, and `state` holds the prefix.
 */
export interface ParsedPostalAddressID {
	country: string | null
	region: string | null
	state: string
	cell: string
	hash: string
}

/**
 * A content-addressed {@link PostalAddressID} paired with its parsed scope fields
 * and an optional authoritative external persistent identifier.
 *
 * @public
 */
export interface PostalAddressConcordance {
	id: PostalAddressID
	country: string | null
	region: string | null
	cell: string
	hash: string
	/**
	 * Authoritative external persistent identifier when supplied, or `null` when absent.
	 */
	externalID: string | null
	/**
	 * Wire source identifier for {@link externalID} when supplied, or `null` when absent.
	 */
	externalSource: string | null
}

/**
 * Canonicalize address text for hashing.
 *
 * The function normalizes and uppercases the text.
 * It then trims the ends.
 * These steps make common format differences hash the same.
 */
function canonicalizeForHash(address: string): string {
	return normalize(address).normalized.toUpperCase().trim()
}

/**
 * Best-effort US state from a full address.
 * Finds `ST ZIP` patterns and uses the last valid match.
 *
 * @returns the uppercase abbreviation or null.
 */
function deriveState(address: string): string | null {
	const candidates = [...address.matchAll(/\b([A-Za-z]{2})[ ,]+\d{5}(?:-\d{4})?\b/g)]

	for (let i = candidates.length - 1; i >= 0; i--) {
		const abbreviation = candidates[i]![1]!.toUpperCase()

		if (us.isUSStateAbbreviation(abbreviation)) return abbreviation
	}

	return null
}

function resolveScopePrefix(input: CreatePostalAddressIDInput): string {
	const rawCountry = input.country?.trim()

	if (rawCountry) {
		const country = rawCountry.toLowerCase()

		if (!COUNTRY_CODE_PATTERN.test(country)) {
			throw new Error(`Invalid ISO 3166-1 alpha-2 country code: "${input.country}"`)
		}

		const rawRegion = (input.region ?? input.state)?.trim()

		if (!rawRegion) return country

		const lowered = rawRegion.toLowerCase()
		const region = lowered.startsWith(`${country}-`) ? lowered.slice(country.length + 1) : lowered

		if (!REGION_CODE_PATTERN.test(region)) {
			throw new Error(`Invalid region code "${rawRegion}" for country "${country.toUpperCase()}"`)
		}

		return `${country}-${region}`
	}

	return (input.state ?? input.region ?? deriveState(input.address) ?? "xx").toLowerCase()
}

/**
 * Build a stable {@link PostalAddressID} from a geocoded, canonicalizable address.
 *
 * Same cell, canonical address, and scope prefix always give the same key.
 */
export function createPostalAddressID(input: CreatePostalAddressIDInput): PostalAddressID {
	const cell = latLngToCell(
		input.coordinate.latitude,
		input.coordinate.longitude,
		input.resolution ?? ADDRESS_H3_RESOLUTION
	)

	const hash = sha256Hex(canonicalizeForHash(input.address)).slice(0, HASH_LENGTH)
	const prefix = resolveScopePrefix(input)

	return `${prefix}.${cell}.${hash}` as PostalAddressID
}

/**
 * Build a {@link PostalAddressConcordance} pairing the content-addressed {@link PostalAddressID}
 * with its parsed scope fields and nullable external authoritative identifier.
 *
 * @public
 */
export function createPostalAddressConcordance(input: CreatePostalAddressIDInput): PostalAddressConcordance {
	const id = createPostalAddressID(input)
	const parsed = parsePostalAddressID(id)!
	const externalID = input.externalID?.trim() || null
	const externalSource = externalID ? input.externalSource?.trim() || null : null

	return {
		id,
		country: parsed.country,
		region: parsed.region,
		cell: parsed.cell,
		hash: parsed.hash,
		externalID,
		externalSource,
	}
}

/**
 * Parse a {@link PostalAddressID}, or return null if invalid.
 */
export function parsePostalAddressID(id: string): ParsedPostalAddressID | null {
	const match = POSTAL_ADDRESS_ID_PATTERN.exec(id)

	if (!match) return null

	const head = match[1]!
	const region = match[2] ?? null
	const cell = match[3]!
	const hash = match[4]!

	if (region !== null) {
		return { country: head, region, state: region, cell, hash }
	}

	return {
		country: head === "xx" ? null : head,
		region: null,
		state: head,
		cell,
		hash,
	}
}

/**
 * Type guard for a well-formed {@link PostalAddressID}.
 */
export function isPostalAddressID(value: string): value is PostalAddressID {
	return POSTAL_ADDRESS_ID_PATTERN.test(value)
}
