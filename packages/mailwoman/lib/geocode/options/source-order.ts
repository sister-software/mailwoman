// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The source-order table for every resolver tier, held as data in one module.
 *
 *   A country without a built OpenStreetMap layer falls through to the next source.
 *   That behavior follows the layer interface's meaning-of-zero rule.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"

/**
 * The supported source-order modes for geocode retrieval.
 *
 * - `registers-first`: national and regional permissive registers answer ahead of OpenStreetMap.
 * - `osm-first`: probes OpenStreetMap alongside registers, keeping register precedence on ties.
 * - `osm-first-strict`: lets OpenStreetMap answer whenever it holds the key and records any register row.
 */
export const SOURCE_ORDER = {
	RegistersFirst: "registers-first",
	OSMFirst: "osm-first",
	OSMFirstStrict: "osm-first-strict",
} as const

/**
 * One of the {@link SOURCE_ORDER} modes.
 */
export type SourceOrder = (typeof SOURCE_ORDER)[keyof typeof SOURCE_ORDER]

/**
 * Ordered list of every {@link SourceOrder} mode, for CLI choices and schema validation.
 */
export const SOURCE_ORDERS: readonly [SourceOrder, ...SourceOrder[]] = [
	SOURCE_ORDER.RegistersFirst,
	SOURCE_ORDER.OSMFirst,
	SOURCE_ORDER.OSMFirstStrict,
]

/**
 * The five resolver tiers governed by {@link SOURCE_ORDER_TABLE}.
 */
export interface TierSourceOrder {
	readonly addressPoint: readonly ("national-register" | "us-region-register" | "osm-address-points")[]
	readonly interpolation: readonly ("tiger-ranges" | "osm-interpolation")[]
	readonly street: readonly ("national-street-centroids" | "gb-street-table" | "osm-streets")[]
	readonly venue: readonly ("overture-poi" | "landmarks" | "osm-places" | "osm-poi")[]
	readonly placeName: readonly ("candidate-gazetteer" | "osm-places")[]
}

const OSM_FIRST_TIER_ORDER: TierSourceOrder = {
	addressPoint: ["osm-address-points", "national-register", "us-region-register"],
	interpolation: ["osm-interpolation", "tiger-ranges"],
	street: ["osm-streets", "national-street-centroids", "gb-street-table"],
	venue: ["osm-poi", "overture-poi", "landmarks"],
	placeName: ["osm-places", "candidate-gazetteer"],
}

/**
 * Per-tier retrieval source order for every {@link SourceOrder} setting.
 */
export const SOURCE_ORDER_TABLE: Readonly<Record<SourceOrder, TierSourceOrder>> = {
	[SOURCE_ORDER.RegistersFirst]: {
		addressPoint: ["national-register", "us-region-register", "osm-address-points"],
		interpolation: ["tiger-ranges", "osm-interpolation"],
		street: ["national-street-centroids", "gb-street-table", "osm-streets"],
		venue: ["overture-poi", "landmarks", "osm-places", "osm-poi"],
		placeName: ["candidate-gazetteer", "osm-places"],
	},
	[SOURCE_ORDER.OSMFirst]: OSM_FIRST_TIER_ORDER,
	[SOURCE_ORDER.OSMFirstStrict]: OSM_FIRST_TIER_ORDER,
}

/**
 * Whether `order` probes OpenStreetMap ahead of registers.
 */
export function isOSMFirstOrder(order: SourceOrder): boolean {
	return order === SOURCE_ORDER.OSMFirst || order === SOURCE_ORDER.OSMFirstStrict
}

/**
 * Whether `order` gives a national or designated register precedence over OpenStreetMap
 * when both sources hold the queried address-point key.
 */
export function usesDesignatedRegisterPrecedence(order: SourceOrder): boolean {
	return order !== SOURCE_ORDER.OSMFirstStrict
}

/**
 * Returns `value` as a {@link SourceOrder} after trimming whitespace, or `null` when absent or unrecognized.
 */
export function parseSourceOrder(value: string | null | undefined): SourceOrder | null {
	if (value == null) return null

	const trimmed = value.trim()

	if (
		trimmed === SOURCE_ORDER.RegistersFirst ||
		trimmed === SOURCE_ORDER.OSMFirst ||
		trimmed === SOURCE_ORDER.OSMFirstStrict
	) {
		return trimmed
	}

	return null
}

/**
 * Parses `MAILWOMAN_SOURCE_ORDER` from an environment variable or Worker binding.
 *
 * Returns `undefined` when absent or blank.
 * Throws an explicit error on any unrecognized non-empty value rather than silently falling back.
 */
export function parseSourceOrderEnv(
	raw: string | null | undefined,
	envName = "MAILWOMAN_SOURCE_ORDER"
): SourceOrder | undefined {
	if (raw == null) return undefined

	const trimmed = raw.trim()

	if (!trimmed) return undefined

	const parsed = parseSourceOrder(trimmed)

	if (!parsed) {
		throw new Error(`Invalid ${envName} value ${stringifyJSON(raw)}: expected one of ${SOURCE_ORDERS.join(", ")}.`)
	}

	return parsed
}

/**
 * Inputs for {@linkcode resolveDefaultSourceOrder}.
 */
export interface ResolveSourceOrderOptions {
	/**
	 * Per-request or per-call override (highest precedence).
	 */
	explicit?: SourceOrder | null
	/**
	 * Raw `MAILWOMAN_SOURCE_ORDER` value from the environment or Worker binding.
	 */
	env?: string | null
	/**
	 * Optional config fallback used when both `explicit` and `env` are unset.
	 */
	config?: SourceOrder | null
	/**
	 * Final fallback when `explicit`, `env`, and `config` are all unset.
	 *
	 * @defaultValue `SOURCE_ORDER.RegistersFirst`
	 */
	fallback?: SourceOrder
}

/**
 * Resolves the active {@link SourceOrder} across the shared precedence chain:
 * per-call option, `MAILWOMAN_SOURCE_ORDER`, config fallback, then `registers-first`.
 *
 * @throws When `env` is a non-empty unrecognized value and `explicit` is absent.
 */
export function resolveDefaultSourceOrder(options: ResolveSourceOrderOptions = {}): SourceOrder {
	if (options.explicit != null) return options.explicit

	const fromEnv = parseSourceOrderEnv(options.env)

	if (fromEnv != null) return fromEnv

	if (options.config != null) return options.config

	return options.fallback ?? SOURCE_ORDER.RegistersFirst
}
