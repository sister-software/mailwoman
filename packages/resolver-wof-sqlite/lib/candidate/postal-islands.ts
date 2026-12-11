// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Stages postal island region records absent from Who's On First and GeoNames admin ingests.
 *
 *   Cayman Post and UPU S42 place the island name (`Grand Cayman`, `Cayman Brac`, `Little Cayman`)
 *   on the region line alongside `KY1`/`KY2`/`KY3` postcodes. GeoNames classifies those islands under
 *   feature class `T.ISL` rather than `A.ADM1`, so the admin ingest imports only the six district
 *   records and omits the postal islands.
 */

import { geonamesPlaceID, isOverturePartID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { EpistemicStatus, NameKind } from "@mailwoman/evidence"

import type { PlaceAttrs, StageRow } from "#candidate/place-attrs"
import { normalizeLocalityForKey } from "#labels/street/normalize"
import { detectNameScript } from "#schema/name-variant"

/**
 * One GeoNames island record staged as a postal region when its country is present in the admin DB.
 */
export interface PostalIslandSupplement {
	/**
	 * GeoNames numeric feature identifier, mapped into {@link geonamesPlaceID}.
	 */
	geonameID: number
	/**
	 * ISO 3166-1 alpha-2 country code.
	 */
	country: string
	/**
	 * Primary display name on postal mail.
	 */
	name: string
	/**
	 * Additional GeoNames aliases staged as non-primary keys.
	 */
	aliases: readonly string[]
	lat: number
	lon: number
	mnLat: number
	mnLon: number
	mxLat: number
	mxLon: number
	/**
	 * Population from GeoNames or the Cayman Islands ESO 2021 Census.
	 */
	population: number
}

/**
 * Postal island regions supplemented during candidate build when the admin database holds their country.
 */
export const POSTAL_ISLAND_SUPPLEMENTS: readonly PostalIslandSupplement[] = [
	{
		geonameID: 3_580_656,
		country: "KY",
		name: "Grand Cayman",
		aliases: [],
		lat: 19.32281,
		lon: -81.2487,
		mnLat: 19.26,
		mnLon: -81.43,
		mxLat: 19.4,
		mxLon: -81.08,
		population: 69_175,
	},
	{
		geonameID: 3_580_720,
		country: "KY",
		name: "Cayman Brac",
		aliases: ["Cayman Brac Island"],
		lat: 19.71667,
		lon: -79.81667,
		mnLat: 19.68,
		mnLon: -79.9,
		mxLat: 19.76,
		mxLon: -79.72,
		population: 1955,
	},
	{
		geonameID: 3_580_614,
		country: "KY",
		name: "Little Cayman",
		aliases: [],
		lat: 19.69146,
		lon: -80.04303,
		mnLat: 19.65,
		mnLon: -80.12,
		mxLat: 19.72,
		mxLon: -79.96,
		population: 161,
	},
]

/**
 * Stages supplemental postal island `region` rows into `cand_stage` and registers them in `attrs`.
 *
 * The subsequent ancestors sidecar pass links each registered island to its country row.
 * A supplement activates only when the source admin database already holds a non-Overture
 * `country` row for that country code and doesn't already hold the GeoNames place id.
 *
 * @returns The count of island places staged.
 */
export function stagePostalIslandRegions(ctx: {
	attrs: Map<number, PlaceAttrs>
	ccodes: ReadonlyMap<string, number>
	countryPtID: number
	regionPtID: number
	stageRow: StageRow
	tx: { exec(sql: string): void }
}): number {
	const presentCountries = new Set<number>()

	for (const [sid, place] of ctx.attrs) {
		if (place.ptid === ctx.countryPtID && !isOverturePartID(sid)) {
			presentCountries.add(place.cid)
		}
	}

	let staged = 0
	ctx.tx.exec("BEGIN")

	for (const island of POSTAL_ISLAND_SUPPLEMENTS) {
		const cid = ctx.ccodes.get(island.country)

		if (typeof cid !== "number" || !presentCountries.has(cid)) continue

		const sid = geonamesPlaceID(island.geonameID)

		if (ctx.attrs.has(sid)) continue

		const pkey = normalizeLocalityForKey(island.name)

		if (!pkey) continue

		const neg = -Math.log10(island.population + 1)

		const place: PlaceAttrs = {
			cid,
			rid: 0,
			ptid: ctx.regionPtID,
			name: island.name,
			lat: island.lat,
			lon: island.lon,
			mnLat: island.mnLat,
			mnLon: island.mnLon,
			mxLat: island.mxLat,
			mxLon: island.mxLon,
			pop: island.population,
			neg,
			pkey,
			imp: null,
		}

		ctx.attrs.set(sid, place)

		ctx.stageRow(pkey, place, sid, 1, {
			script: detectNameScript(island.name),
			kind: NameKind.Preferred,
			attestation: EpistemicStatus.Designated,
		})

		for (const alias of island.aliases) {
			const aliasKey = normalizeLocalityForKey(alias)

			if (!aliasKey || aliasKey === pkey) continue

			ctx.stageRow(aliasKey, place, sid, 0, {
				script: detectNameScript(alias),
				kind: NameKind.Variant,
				attestation: EpistemicStatus.Designated,
			})
		}

		staged++
	}

	ctx.tx.exec("COMMIT")

	return staged
}
