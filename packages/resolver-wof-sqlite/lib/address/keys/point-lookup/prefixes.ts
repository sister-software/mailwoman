// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Scoped prefix completion helper for `AddressKeyPointLookup.findAddressPrefixes`.
 */

import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import type { AddressStatementRunner } from "#address/keys/lookup"
import type { AddressPrefixHit, AddressPrefixQuery } from "#address/keys/point-lookup"
import { addressPostcodeKey } from "#address/keys/postcode"
import type { AddressSourceInfo } from "#address/keys/ranking"
import { streetLocaleForCountry } from "#labels/street/locale"
import { normalizeLocalityForKeyLocale, normalizeStreetForKey } from "#labels/street/normalize"

interface PrefixKeyRow {
	street: string
	number: string
	lat: number
	lon: number
	source_id: number
}

/**
 * Completes `"1600 Penn..."` or `"10 Down..."` against `lookup.db` tables without opening `detail.db`.
 */
export async function queryAddressPrefixes(
	runner: AddressStatementRunner,
	country: string,
	readSources: () => Promise<ReadonlyMap<number, AddressSourceInfo>>,
	query: AddressPrefixQuery
): Promise<AddressPrefixHit[]> {
	const numberKey = query.houseNumber.trim().toLowerCase()
	const streetKey = String(normalizeStreetForKey(query.streetPrefix))

	if (!numberKey || !streetKey) return []

	const limit = Math.min(20, Math.max(1, Math.trunc(query.limit ?? 8)))
	const scanLimit = limit * 4

	let rows: PrefixKeyRow[] = []

	if (query.postcode) {
		const pc = addressPostcodeKey(query.postcode, country)

		if (pc) {
			rows = await runner.query<PrefixKeyRow>(
				"SELECT street, number, lat, lon, source_id FROM key_postcode WHERE scope = ? AND street >= ? AND street < ? AND number >= ? AND number < ? LIMIT ?",
				[pc, streetKey, `${streetKey}\uFFFD`, numberKey, `${numberKey}\uFFFD`, scanLimit]
			)
		}
	}

	if (!rows.length && query.placeIDs?.length) {
		const placeholders = query.placeIDs.map(() => "?").join(", ")

		rows = await runner.query<PrefixKeyRow>(
			`SELECT street, number, lat, lon, source_id FROM key_place WHERE wof_id IN (${placeholders}) AND street >= ? AND street < ? AND number >= ? AND number < ? LIMIT ?`,
			[...query.placeIDs, streetKey, `${streetKey}\uFFFD`, numberKey, `${numberKey}\uFFFD`, scanLimit]
		)
	}

	if (!rows.length && query.locality) {
		const locKey = normalizeLocalityForKeyLocale(query.locality, streetLocaleForCountry(country))

		if (locKey) {
			rows = await runner.query<PrefixKeyRow>(
				"SELECT street, number, lat, lon, source_id FROM key_locality WHERE scope = ? AND street >= ? AND street < ? AND number >= ? AND number < ? LIMIT ?",
				[locKey, streetKey, `${streetKey}\uFFFD`, numberKey, `${numberKey}\uFFFD`, scanLimit]
			)
		}
	}

	if (!rows.length && query.near) {
		rows = await runner.query<PrefixKeyRow>(
			"SELECT street, number, lat, lon, source_id FROM key_region WHERE street >= ? AND street < ? AND number >= ? AND number < ? LIMIT ?",
			[streetKey, `${streetKey}\uFFFD`, numberKey, `${numberKey}\uFFFD`, scanLimit * 2]
		)
	}

	if (!rows.length) return []

	const sources = await readSources().catch(() => new Map<number, AddressSourceInfo>())
	const deduped = new Map<string, AddressPrefixHit>()

	for (const row of rows) {
		const key = `${row.number}\u0000${row.street}`

		const hit: AddressPrefixHit = {
			number: String(row.number),
			street: String(row.street),
			lat: Number(row.lat),
			lon: Number(row.lon),
			source: sources.get(Number(row.source_id))?.name ?? "address-layer",
			...(query.postcode ? { postcode: query.postcode } : {}),
			...(query.locality ? { locality: query.locality } : {}),
		}

		const existing = deduped.get(key)

		if (!existing) {
			deduped.set(key, hit)
		} else if (query.near) {
			const dOld = haversine(query.near.lat, query.near.lon, existing.lat, existing.lon)
			const dNew = haversine(query.near.lat, query.near.lon, hit.lat, hit.lon)

			if (dNew < dOld) {
				deduped.set(key, hit)
			}
		}
	}

	const out = [...deduped.values()]

	if (query.near && out.length > 1) {
		const near = query.near

		out.sort(
			(a, b) =>
				(a.number.toLowerCase() === numberKey ? 0 : 1) - (b.number.toLowerCase() === numberKey ? 0 : 1) ||
				haversine(near.lat, near.lon, a.lat, a.lon) - haversine(near.lat, near.lon, b.lat, b.lon)
		)
	} else {
		out.sort(
			(a, b) =>
				(a.number.toLowerCase() === numberKey ? 0 : 1) - (b.number.toLowerCase() === numberKey ? 0 : 1) ||
				a.street.localeCompare(b.street) ||
				a.number.localeCompare(b.number)
		)
	}

	return out.slice(0, limit)
}
