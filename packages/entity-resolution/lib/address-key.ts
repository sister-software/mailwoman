// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The address-id consumer for the matcher.
 *
 *   Derives a stable {@link PostalAddressID} from a resolved {@link SourceRecord}
 *   and exposes it as a blocking key, the deterministic exact-canonical-address
 *   complement to the fuzzy Fellegi-Sunter / GBT scoring.
 *   Two uses:
 *
 *   - **As a pre-dedup / join key:** `group BY recordPostalID(record)` collapses records
 *     that resolve to the same place and share a canonical address with no scoring at all.
 *     That's the cheap, certain part of dedup before the matcher does the fuzzy rest.
 *   - **As a blocking key:** {@link addressIDBlockingKey} adds the address-id to the
 *     blocking union, so records sharing one are guaranteed to be compared.
 */

import { createPostalAddressID, type PostalAddressID } from "@mailwoman/address-id"
import { type BlockingKey, exactKey } from "@mailwoman/match"

import type { SourceRecord } from "#types"

const COUNTRY_CODE_PATTERN = /^[a-z]{2}$/u
const REGION_CODE_PATTERN = /^[a-z0-9]{1,4}$/u

function normalizeScope(
	rawCountry: string | null | undefined,
	rawRegion: string | null | undefined
): { country?: string; region?: string } {
	const cc = rawCountry?.trim().toLowerCase()

	if (!cc || !COUNTRY_CODE_PATTERN.test(cc)) return {}

	const regionInput = rawRegion?.trim().toLowerCase()

	if (!regionInput) return { country: cc }

	const stripped = regionInput.startsWith(`${cc}-`) ? regionInput.slice(cc.length + 1) : regionInput

	if (!REGION_CODE_PATTERN.test(stripped)) return { country: cc }

	return { country: cc, region: stripped }
}

/**
 * The stable address primary key for a record, or null when it isn't geocoded
 * (no coordinate means no locality cell) or includes no canonical/raw address to hash.
 *
 * Prefers the resolved target-country `geocode.canonicalAddress` over caller-script `raw`
 * so cross-script queries resolving to the same target-register address produce the same key.
 * Validates `country` (ISO alpha-2) and `region` (`/^[a-z0-9]{1,4}$/`) before forwarding so
 * full region names like `"California"` or `"東京都"` never cause throws.
 */
export function recordPostalID(record: SourceRecord): PostalAddressID | null {
	const geocode = record.address?.geocode
	const coordinate = geocode?.coordinate
	const address = geocode?.canonicalAddress?.trim() || record.address?.raw?.trim()

	if (!coordinate || !address) return null

	const scope = normalizeScope(
		geocode?.country ?? record.address?.components.country,
		geocode?.region ?? record.address?.components.region
	)

	return createPostalAddressID({ coordinate, address, ...scope })
}

/**
 * A blocking key on the {@link recordPostalID}.
 *
 * Records that resolve to the same place with the same canonical address block together.
 *
 * Add it to {@link defaultBlockingKeys}'s union when an exact address join should never be missed.
 */
export function addressIDBlockingKey(): BlockingKey<SourceRecord> {
	return exactKey((record) => recordPostalID(record))
}
