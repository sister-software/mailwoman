// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Street-level resolution helpers over a range-read database.
 *
 * Exact address-point lookups run through `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup`'s
 * `AddressKeyPointLookup` directly over a {@link RangeDatabase} (which satisfies `AddressStatementRunner`).
 * Segment range interpolation runs through {@link HTTPVFSInterpolator}, keeping parity
 * preference and range scoping in lockstep with `StreetInterpolator`.
 */

import type {
	AddressLifecycleStatus,
	AddressPointLookup,
	AddressPointRecord,
	NumberMatchKind,
	PostcodeMatchKind,
	StreetMatchKind,
} from "@mailwoman/core/resolver"
import {
	interpolateSegmentRows,
	SEGMENTS_BY_POSTCODE_SQL,
	SEGMENTS_BY_STREET_SQL,
	type SegmentRow,
} from "@mailwoman/resolver-wof-sqlite/labels/street/interpolation/select"
import { canonicalizeRouteKey, normalizeStreetForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { memoizeResettable } from "@mailwoman/sdk/async/memoize"
import { type LatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"

import { type RangeDatabase, tableExists } from "#httpvfs/database"

const MANIFEST_PROVENANCE = "SELECT * FROM layer_manifest LIMIT 1"

export interface StreetInterpHit {
	lat: number
	lon: number
	interpolated: true
	method: "range_interpolation"
	parityMatched: boolean
	uncertaintyM: number
	source: string
	release: string
	sourceSnapshotDate?: string | null
}

/**
 * Options for {@linkcode HTTPVFSInterpolator}.
 */
export interface HTTPVFSInterpolatorOptions {
	/**
	 * Fallback source identifier used when a row omits `source` and `layer_manifest` is absent.
	 */
	source?: string
	/**
	 * Fallback release identifier used when a row omits `release` and `layer_manifest` is absent.
	 */
	release?: string
}

/**
 * Segment range interpolation over a byte-range SQLite database, the async twin of `StreetInterpolator`.
 *
 * Postcode-scoped, abstaining on cross-postcode ambiguity, and reading provenance
 * defaults from `layer_manifest` when present.
 */
export class HTTPVFSInterpolator {
	readonly #database: RangeDatabase
	readonly #defaultSource: string
	readonly #defaultRelease: string
	/**
	 * One memoized query to confirm the extract includes `street_segment`.
	 */
	readonly #hasTable: () => Promise<boolean>
	/**
	 * One memoized query reading fallback `source` and `version` from `layer_manifest` when present.
	 */
	readonly #manifestProvenance: () => Promise<{
		source: string
		release: string
		sourceSnapshotDate: string | null
	} | null>

	constructor(database: RangeDatabase, options: HTTPVFSInterpolatorOptions = {}) {
		this.#database = database
		this.#defaultSource = options.source ?? ""
		this.#defaultRelease = options.release ?? ""
		this.#hasTable = memoizeResettable(() => tableExists(database, "street_segment"))

		this.#manifestProvenance = memoizeResettable(async () => {
			if (!(await tableExists(database, "layer_manifest"))) return null

			const rows = await database.query(MANIFEST_PROVENANCE)
			const row = rows[0]

			if (!row) return null

			return {
				source: typeof row.source === "string" ? row.source : "",
				release: typeof row.version === "string" ? row.version : "",
				sourceSnapshotDate:
					typeof row.source_snapshot_date === "string" && row.source_snapshot_date.trim()
						? row.source_snapshot_date.trim()
						: null,
			}
		})
	}

	async find(query: { street: string; number: string; postcode?: string | null }): Promise<StreetInterpHit | null> {
		if (!(await this.#hasTable())) return null
		const streetNorm = canonicalizeRouteKey(normalizeStreetForKey(query.street))
		const numberRaw = query.number.trim()

		if (!streetNorm || !/^\d+$/.test(numberRaw)) return null
		const n = Number(numberRaw)

		const rows = query.postcode
			? await this.#database.query<SegmentRow>(SEGMENTS_BY_POSTCODE_SQL, [query.postcode.trim(), streetNorm, n, n])
			: await this.#database.query<SegmentRow>(SEGMENTS_BY_STREET_SQL, [streetNorm, n, n])

		const hit = interpolateSegmentRows(rows, n, { hasPostcode: Boolean(query.postcode) })

		if (!hit) return null

		const manifest = await this.#manifestProvenance()
		const rowSource = typeof hit.best.source === "string" && hit.best.source.trim() ? hit.best.source.trim() : ""
		const rowRelease = typeof hit.best.release === "string" && hit.best.release.trim() ? hit.best.release.trim() : ""

		return {
			lat: hit.lat,
			lon: hit.lon,
			interpolated: true,
			method: "range_interpolation",
			parityMatched: hit.parityMatched,
			uncertaintyM: hit.uncertaintyM,
			source: manifest?.source || rowSource || this.#defaultSource,
			release: manifest?.release || rowRelease || this.#defaultRelease,
			...(manifest?.sourceSnapshotDate ? { sourceSnapshotDate: manifest.sourceSnapshotDate } : {}),
		}
	}
}

/**
 * A street-level coordinate, its producing tier and an uncertainty radius.
 */
export interface StreetResolution {
	lat: number
	lon: number
	tier: "address_point" | "interpolated"
	/**
	 * Calibrated uncertainty radius in meters, 10 m on the situs floor
	 * and `uncertaintyM` times the region factor for interpolation.
	 */
	uncertaintyM: number
	/**
	 * Wire source identifier of the winning row, when reported.
	 */
	source?: string
	/**
	 * Maximum cross-source distance in meters when multiple sources answered the same key.
	 */
	sourceDisagreementM?: number | null
	/**
	 * Publisher canonical record identifier (for example UK `UPRN`) when stored by the layer.
	 */
	sourceRecordID?: string | null
	/**
	 * Structured publisher external identifiers (for example `{ uprn, usrn, toid }`) when stored.
	 */
	externalIDs?: Readonly<Record<string, string>> | null
	/**
	 * When a unit was queried, whether the chosen row's stored unit matched it.
	 */
	unitMatched?: boolean
	/**
	 * Publisher certification flag (`true` / `false`) when present on `detail.db`.
	 */
	certified?: boolean
	/**
	 * Key-match and lifecycle provenance forwarded from {@link AddressPointHit}.
	 */
	matchedNumber?: string
	numberMatch?: NumberMatchKind
	matchedStreet?: string
	streetMatch?: StreetMatchKind
	matchedStatus?: AddressLifecycleStatus
	currentStreet?: string
	postcodeMatch?: PostcodeMatchKind
	neighborSuburb?: boolean
	neighborSuburbDistanceKm?: number
	/**
	 * Full canonical register record read from `detail.db` when `includeRecord: true`.
	 */
	record?: AddressPointRecord
}

/**
 * Inputs for {@linkcode resolveStreet}.
 */
export interface StreetResolveQuery {
	street: string | null
	houseNumber: string | null
	unit?: string | null
	postcode?: string | null
	locality?: string | null
	localities?: readonly string[]
	region?: string | null
	subregion?: string | null
	placeIDs?: readonly number[]
	bbox?: LatLonBounds | null
	near?: { lat: number; lon: number } | null
	/**
	 * Ancestor settlement names (nearest first) retried when the stated locality misses
	 * and `extent` bounds the resolved locality so a namesake street elsewhere is refused.
	 */
	ancestorLocalities?: readonly string[]
	extent?: LatLonBounds | null
	/**
	 * Requests full canonical `detail.db` columns so the caller can build a standardized projection.
	 *
	 * Defaults to `false` so single-hit lookups read zero `detail.db` chunks.
	 */
	includeRecord?: boolean
}

interface InterpLike {
	find(q: {
		street: string
		number: string
		postcode?: string | null
	}): Promise<{ lat: number; lon: number; uncertaintyM: number; source?: string } | null>
}

/**
 * Street tier: exact address point first (10 m floor), with ancestor-locality retry
 * when `ancestorLocalities` and `extent` are supplied, then TIGER interpolation
 * (calibrated radius), else `null` so the caller falls back to the admin cascade.
 *
 * The tier order and ancestor-locality retry mirror `applyAddressPoint` in `@mailwoman/resolver`,
 * running async over the shared `AddressKeyPointLookup` on the browser or Worker runtime.
 */
export async function resolveStreet(
	query: StreetResolveQuery,
	situs: Pick<AddressPointLookup, "find"> | null,
	interp: InterpLike | null,
	interpRadiusCalibration = 1.95
): Promise<StreetResolution | null> {
	const st = (query.street ?? "").trim()
	const num = (query.houseNumber ?? "").trim()

	if (!st || !num) return null

	if (situs) {
		const hit = await situs.find({
			street: st,
			number: num,
			...(query.unit ? { unit: query.unit } : {}),
			postcode: query.postcode ?? null,
			locality: query.locality ?? null,
			...(query.localities?.length ? { localities: query.localities } : {}),
			...(query.region ? { region: query.region } : {}),
			...(query.subregion ? { subregion: query.subregion } : {}),
			...(query.placeIDs?.length ? { placeIDs: query.placeIDs } : {}),
			...(query.near ? { near: query.near } : {}),
			bbox: query.bbox ?? null,
			...(query.extent ? { extent: query.extent } : {}),
			...(query.includeRecord ? { includeRecord: true } : {}),
		})

		if (hit && !(hit.lat === 0 && hit.lon === 0)) {
			return {
				lat: hit.lat,
				lon: hit.lon,
				tier: "address_point",
				uncertaintyM: 10,
				source: hit.source,
				...(hit.sourceDisagreementM !== undefined ? { sourceDisagreementM: hit.sourceDisagreementM } : {}),
				...(hit.sourceRecordID ? { sourceRecordID: hit.sourceRecordID } : {}),
				...(hit.externalIDs && Object.keys(hit.externalIDs).length ? { externalIDs: hit.externalIDs } : {}),
				...(hit.unitMatched !== undefined ? { unitMatched: hit.unitMatched } : {}),
				...(hit.certified !== undefined ? { certified: hit.certified } : {}),
				...(hit.matchedNumber != null ? { matchedNumber: hit.matchedNumber } : {}),
				...(hit.numberMatch != null ? { numberMatch: hit.numberMatch } : {}),
				...(hit.matchedStreet != null ? { matchedStreet: hit.matchedStreet } : {}),
				...(hit.streetMatch != null ? { streetMatch: hit.streetMatch } : {}),
				...(hit.matchedStatus != null ? { matchedStatus: hit.matchedStatus } : {}),
				...(hit.currentStreet != null ? { currentStreet: hit.currentStreet } : {}),
				...(hit.postcodeMatch != null ? { postcodeMatch: hit.postcodeMatch } : {}),
				...(hit.neighborSuburb ? { neighborSuburb: true } : {}),
				...(hit.neighborSuburbDistanceKm != null ? { neighborSuburbDistanceKm: hit.neighborSuburbDistanceKm } : {}),
				...(hit.record ? { record: hit.record } : {}),
			}
		}

		if (query.extent && query.ancestorLocalities?.length) {
			for (const ancestorName of query.ancestorLocalities) {
				const candidate = await situs.find({
					street: st,
					number: num,
					...(query.unit ? { unit: query.unit } : {}),
					postcode: query.postcode ?? null,
					locality: ancestorName,
					...(query.region ? { region: query.region } : {}),
					...(query.subregion ? { subregion: query.subregion } : {}),
					...(query.near ? { near: query.near } : {}),
					bbox: query.bbox ?? null,
					extent: query.extent,
					...(query.includeRecord ? { includeRecord: true } : {}),
				})

				if (
					candidate &&
					!(candidate.lat === 0 && candidate.lon === 0) &&
					latLonBoundsContain(query.extent, candidate.lat, candidate.lon)
				) {
					return {
						lat: candidate.lat,
						lon: candidate.lon,
						tier: "address_point",
						uncertaintyM: 10,
						source: candidate.source,
						...(candidate.sourceDisagreementM !== undefined
							? { sourceDisagreementM: candidate.sourceDisagreementM }
							: {}),
						...(candidate.sourceRecordID ? { sourceRecordID: candidate.sourceRecordID } : {}),
						...(candidate.externalIDs && Object.keys(candidate.externalIDs).length
							? { externalIDs: candidate.externalIDs }
							: {}),
						...(candidate.unitMatched !== undefined ? { unitMatched: candidate.unitMatched } : {}),
						...(candidate.certified !== undefined ? { certified: candidate.certified } : {}),
						...(candidate.matchedNumber != null ? { matchedNumber: candidate.matchedNumber } : {}),
						...(candidate.numberMatch != null ? { numberMatch: candidate.numberMatch } : {}),
						...(candidate.matchedStreet != null ? { matchedStreet: candidate.matchedStreet } : {}),
						...(candidate.streetMatch != null ? { streetMatch: candidate.streetMatch } : {}),
						...(candidate.matchedStatus != null ? { matchedStatus: candidate.matchedStatus } : {}),
						...(candidate.currentStreet != null ? { currentStreet: candidate.currentStreet } : {}),
						...(candidate.postcodeMatch != null ? { postcodeMatch: candidate.postcodeMatch } : {}),
						...(candidate.neighborSuburb ? { neighborSuburb: true } : {}),
						...(candidate.neighborSuburbDistanceKm != null
							? { neighborSuburbDistanceKm: candidate.neighborSuburbDistanceKm }
							: {}),
						...(candidate.record ? { record: candidate.record } : {}),
					}
				}
			}
		}
	}

	if (interp) {
		const hit = await interp.find({ street: st, number: num, postcode: query.postcode ?? null })

		if (hit && !(hit.lat === 0 && hit.lon === 0)) {
			return {
				lat: hit.lat,
				lon: hit.lon,
				tier: "interpolated",
				uncertaintyM: Math.round(hit.uncertaintyM * interpRadiusCalibration),
				...(hit.source ? { source: hit.source } : {}),
			}
		}
	}

	return null
}
