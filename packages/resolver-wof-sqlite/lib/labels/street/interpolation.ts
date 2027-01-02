// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * House-number interpolation: when the exact address-point tier misses,
 * estimate the coordinate from tiger street-segment ranges by parity-aware range match
 * and linear interpolation along the segment polyline.
 */

import type { InterpolationLookup, StreetMatchKind } from "@mailwoman/core/resolver"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"

import {
	interpolateSegmentRows,
	SEGMENTS_BY_POSTCODE_SQL,
	SEGMENTS_BY_STREET_SQL,
	type SegmentRow,
} from "#labels/street/interpolation/select"
import { streetLocaleForCountry } from "#labels/street/locale"
import {
	canonicalizeRouteKey,
	directionalRelaxedKeys,
	type RouteKey,
	type StreetKey,
	streetKeyVariants,
} from "#labels/street/normalize"
import type { StreetSegmentDatabase } from "#labels/street/segment-schema"
import { hasTable, layerSnapshotDate, prepareAll, type PreparedAll } from "#sqlite-utils"

// country-branch: the segment databases are built from TIGER, the United States' street network.
// A street locale passed by the provider that opens a database would replace the constant.
/**
 * The street locale the segment databases' keys are built under.
 */
const SEGMENT_STREET_LOCALE = streetLocaleForCountry("US")

/**
 * How an interpolated answer was computed, `address_point` for bracketed neighbor points
 * and `tiger_range` for linear position within a tiger segment.
 */
export type InterpolationMethod = "address_point" | "tiger_range"

/**
 * One interpolated coordinate estimate, never an exact situs point.
 */
export interface InterpolatedHit {
	lat: number
	lon: number

	interpolated: true

	method: InterpolationMethod
	/**
	 * True when the matched segment side's parity agrees with the house number
	 * (or the side is `mixed`); false is an opposite-side fallback.
	 */
	parityMatched: boolean | null
	/**
	 * `both` sits between two known neighbor numbers; `single` is extrapolated from one side only.
	 */
	bracket: "both" | "single" | null
	/**
	 * Uncertainty radius in meters: half the matched segment length for `tiger_range`, half the
	 * bracket span for `address_point`/`both`, or a larger extrapolation penalty for `single`.
	 */
	uncertaintyM: number

	source: string

	release: string

	/**
	 * Input dataset snapshot date (`YYYY-MM-DD`) read from `layer_manifest.source_snapshot_date`,
	 * omitted when the manifest records none.
	 */
	sourceSnapshotDate?: string | null

	/**
	 * The stored street key that answered.
	 */
	matchedStreet: string

	/**
	 * How {@link matchedStreet} relates to the query's primary normalized street key.
	 */
	streetMatch: StreetMatchKind
}

export interface InterpolationQuery {
	street: string
	number: string
	/**
	 * ZIP scope.
	 * Without it common street names abstain.
	 */
	postcode?: string
	/**
	 * The resolved locality's coordinate, tie-breaking when no postcode was given
	 * and several postcodes survive parity.
	 */
	near?: { lat: number; lon: number }
}

export class StreetInterpolator<
	DB extends StreetSegmentDatabase = StreetSegmentDatabase,
> implements InterpolationLookup {
	readonly #db: DatabaseClient<DB>
	/**
	 * Resources this instance opened.
	 *
	 * A caller-supplied connection isn't in here, so disposal cannot reach it.
	 */
	readonly #resources: DisposableStack
	readonly #byPostcode:
		| PreparedAll<[postcode: string, street: RouteKey, minNumber: number, maxNumber: number], SegmentRow>
		| undefined
	readonly #byStreet: PreparedAll<[street: RouteKey, minNumber: number, maxNumber: number], SegmentRow> | undefined
	/**
	 * The distinct stored keys in one postcode among a JSON array of candidates,
	 * whatever numbers their segments cover.
	 */
	readonly #storedKeys: PreparedAll<[postcode: string, keys: string], { street_norm: string }> | undefined
	readonly #radiusCalibration: number | null = null
	readonly #sourceSnapshotDate: string | null = null

	constructor(opts: { dbPath?: string; database?: DatabaseClient<DB> }) {
		using resources = new DisposableStack()

		if (opts.database) {
			this.#db = opts.database
		} else if (opts.dbPath) {
			this.#db = resources.use(new DatabaseClient<DB>(opts.dbPath, { readOnly: true }))
		} else {
			throw new Error("StreetInterpolator: one of dbPath or database is required")
		}

		// A tableless extract degrades to a no-op miss rather than a crash.
		if (hasTable(this.#db, "street_segment")) {
			this.#byPostcode = prepareAll(this.#db, SEGMENTS_BY_POSTCODE_SQL)
			this.#byStreet = prepareAll(this.#db, SEGMENTS_BY_STREET_SQL)

			this.#storedKeys = prepareAll(
				this.#db,
				`SELECT DISTINCT street_norm FROM street_segment
				 WHERE postcode = ? AND street_norm IN (SELECT value FROM json_each(?))`
			)
		}

		// The conformal radius multiplier ships in the extract's `interp_calibration` table
		// and is read once at open time.
		// Extracts without that table leave it null.
		if (hasTable(this.#db, "interp_calibration")) {
			const row = this.#db.prepare("SELECT radius_multiplier FROM interp_calibration LIMIT 1").get() as
				| { radius_multiplier: unknown }
				| undefined

			const value = row?.radius_multiplier

			if (typeof value === "number" && Number.isFinite(value) && value > 0) {
				this.#radiusCalibration = value
			}
		}

		this.#sourceSnapshotDate = layerSnapshotDate(this.#db)
		this.#resources = resources.move()
	}

	/**
	 * The artifact's own conformal radius multiplier, read from the extract at construction;
	 * `null` when the extract predates the table or contains no valid row.
	 */
	get radiusCalibration(): number | null {
		return this.#radiusCalibration
	}

	find(query: InterpolationQuery): InterpolatedHit | null {
		if (!this.#byPostcode || !this.#byStreet) return null
		const numberRaw = query.number.trim()

		// Strictly-numeric house numbers only.
		// The ranges do not model hyphenated or alphanumeric schemes.
		if (!/^\d+$/.test(numberRaw)) return null
		const n = Number(numberRaw)

		const variants = streetKeyVariants(query.street, SEGMENT_STREET_LOCALE)

		// A variant advances the ladder when it produces no answer rather than merely no rows.
		for (let i = 0; i < variants.length; i++) {
			const streetNorm = canonicalizeRouteKey(variants[i]!)

			// A ZIP that scopes to no candidate is a miss rather than a statewide guess.
			const rows = query.postcode
				? this.#byPostcode(query.postcode.trim(), streetNorm, n, n)
				: this.#byStreet(streetNorm, n, n)

			const hit = this.#answerFromRows(rows, n, query, streetNorm, i === 0 ? "written" : "respelled")

			if (hit) return hit
		}

		return this.#directionalRelaxed(variants[0], n, query)
	}

	/**
	 * Answers from the one stored key that differs from the query's key by a leading
	 * or trailing directional, after every written variant missed: TIGER may store
	 * `main street` where a writer adds `N`, or the reverse.
	 *
	 * Runs only with a postcode, and abstains when the postcode holds two or more
	 * such keys at any number, because `east broad street` and `west broad street`
	 * are different streets numbered from one origin.
	 */
	#directionalRelaxed(key: StreetKey | undefined, n: number, query: InterpolationQuery): InterpolatedHit | null {
		if (!key || !query.postcode || !this.#storedKeys || !this.#byPostcode) return null

		const candidates = directionalRelaxedKeys(key).map((candidate) => canonicalizeRouteKey(candidate))

		if (!candidates.length) return null

		const postcode = query.postcode.trim()
		const stored = this.#storedKeys(postcode, stringifyJSON(candidates))

		if (stored.length !== 1) return null

		const matchedStreet = stored[0]!.street_norm as RouteKey

		return this.#answerFromRows(
			this.#byPostcode(postcode, matchedStreet, n, n),
			n,
			query,
			matchedStreet,
			"directional-relaxed"
		)
	}

	/**
	 * Resolve one key variant's covering rows to an answer, or null when the rows do not support one.
	 */
	#answerFromRows(
		rows: SegmentRow[],
		n: number,
		query: InterpolationQuery,
		matchedStreet: string,
		streetMatch: StreetMatchKind
	): InterpolatedHit | null {
		const hit = interpolateSegmentRows(rows, n, { hasPostcode: Boolean(query.postcode), near: query.near })

		if (!hit) return null

		return {
			lat: hit.lat,
			lon: hit.lon,
			interpolated: true,
			method: "tiger_range",
			parityMatched: hit.parityMatched,
			bracket: null,
			uncertaintyM: hit.uncertaintyM,
			source: hit.best.source,
			release: hit.best.release,
			...(this.#sourceSnapshotDate ? { sourceSnapshotDate: this.#sourceSnapshotDate } : {}),
			matchedStreet,
			streetMatch,
		}
	}

	[Symbol.dispose](): void {
		this.#resources[Symbol.dispose]()
	}
}
