// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Multi-source street and crossing selection across permissive GB OS Open Roads
 *   and global OpenStreetMap street tables, honoring `#3515` `sourceOrder` and corroboration.
 */

import {
	CORROBORATION_AGREEMENT_THRESHOLD_M,
	CORROBORATION_STATUS,
	type CorroborationEndpoint,
	type SourceCorroboration,
} from "@mailwoman/core/geocode"
import type { StreetRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/street"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { OSM_RELEASE } from "mailwoman/browser-runtime/resources"
import {
	isOSMFirstOrder,
	SOURCE_ORDER,
	type SourceOrder,
	usesDesignatedRegisterPrecedence,
} from "mailwoman/geocode/options/source-order"

/**
 * The credit OS Open Roads requires beside its answers.
 */
export const OS_OPEN_ROADS_LICENSE = {
	attribution: "Contains OS data © Crown copyright and database right 2026",
	license: "OGL-UK-3.0",
} as const

/**
 * The credit OpenStreetMap requires beside its answers.
 */
export const OPENSTREETMAP_LICENSE = {
	attribution: "© OpenStreetMap contributors",
	license: "ODbL-1.0",
} as const

/**
 * Release identifier recorded in corroboration metadata for the permissive GB OS Open Roads table.
 */
export const OS_OPEN_ROADS_RELEASE = "gb-os-open-roads-2026-11-07b"

/**
 * Returns `value` as a {@link SourceOrder}, or `null` when unrecognized.
 */
export function parseSourceOrder(value: string | null): SourceOrder | null {
	if (value === null) return SOURCE_ORDER.RegistersFirst

	if (
		value === SOURCE_ORDER.RegistersFirst ||
		value === SOURCE_ORDER.OSMFirst ||
		value === SOURCE_ORDER.OSMFirstStrict
	) {
		return value
	}

	return null
}

/**
 * Result of resolving one street or crossing query across permissive and OpenStreetMap tables.
 */
export interface MultiSourceStreetResult<Hit> {
	response: StreetRouteResponse<Hit>
	/**
	 * True whenever OpenStreetMap supplied either the winning hits or a corroboration endpoint,
	 * signaling that HTTP responses must emit ODbL attribution and `X-OSM-Release` headers.
	 */
	usesOSM: boolean
}

function buildStreetCorroboration(options: {
	registerHit: { lat: number; lon: number } | null
	osmHit: { lat: number; lon: number } | null
	registerWins: boolean
}): SourceCorroboration | undefined {
	const { registerHit, osmHit, registerWins } = options

	if (!registerHit && !osmHit) return undefined

	const registerEndpoint: CorroborationEndpoint | null = registerHit
		? {
				source: { source: "os-open-roads:gb", release: OS_OPEN_ROADS_RELEASE },
				epistemic_status: "designated",
				lat: registerHit.lat,
				lon: registerHit.lon,
			}
		: null

	const osmEndpoint: CorroborationEndpoint | null = osmHit
		? {
				source: { source: "openstreetmap:planet", release: OSM_RELEASE },
				epistemic_status: "observed",
				lat: osmHit.lat,
				lon: osmHit.lon,
			}
		: null

	if (registerEndpoint && !osmEndpoint) {
		return {
			status: CORROBORATION_STATUS.RegisterOnly,
			agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
			distance_m: null,
			primary: registerEndpoint,
			secondary: null,
		}
	}

	if (!registerEndpoint && osmEndpoint) {
		return {
			status: CORROBORATION_STATUS.ObservedOnly,
			agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
			distance_m: null,
			primary: osmEndpoint,
			secondary: null,
		}
	}

	const distanceM =
		Math.round(
			haversine(registerEndpoint!.lat, registerEndpoint!.lon, osmEndpoint!.lat, osmEndpoint!.lon, "meters") * 100
		) / 100

	const status =
		distanceM <= CORROBORATION_AGREEMENT_THRESHOLD_M ? CORROBORATION_STATUS.Corroborated : CORROBORATION_STATUS.Disputed

	return {
		status,
		agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
		distance_m: distanceM,
		primary: registerWins ? registerEndpoint! : osmEndpoint!,
		secondary: registerWins ? osmEndpoint! : registerEndpoint!,
	}
}

/**
 * Selects between permissive OS Open Roads and OpenStreetMap street tables per `sourceOrder`.
 *
 * Under `registers-first` without `corroborate`, OpenStreetMap opens only after a register miss.
 * That keeps zero OSM reads on GB hits and returns an empty permissive answer when OSM is absent.
 *
 * Under `osm-first`, `osm-first-strict`, or explicit `corroborate`, both tables are probed.
 * Corroboration metadata is then attached matching `#3515`.
 */
export async function resolveMultiSourceStreetQuery<Hit extends { lat: number; lon: number }>(options: {
	sourceOrder: SourceOrder
	corroborate?: boolean
	readRegister: () => Promise<Hit[] | null>
	readOSM: () => Promise<Hit[] | null>
}): Promise<MultiSourceStreetResult<Hit>> {
	const { sourceOrder, corroborate = false, readRegister, readOSM } = options
	const dualProbe = corroborate || isOSMFirstOrder(sourceOrder)

	if (!dualProbe) {
		const registerHits = await readRegister()

		if (registerHits?.length) {
			return {
				usesOSM: false,
				response: {
					hits: registerHits,
					source: "os-open-roads",
					sourceOrder,
					...OS_OPEN_ROADS_LICENSE,
				},
			}
		}

		const osmHits = await readOSM()

		if (registerHits === null && osmHits === null) {
			throw new Error("No street table is available in R2")
		}

		if (osmHits?.length) {
			return {
				usesOSM: true,
				response: {
					hits: osmHits,
					source: "openstreetmap",
					sourceOrder,
					osmRelease: OSM_RELEASE,
					...OPENSTREETMAP_LICENSE,
				},
			}
		}

		return {
			usesOSM: false,
			response: {
				hits: [],
				source: "os-open-roads",
				sourceOrder,
				...OS_OPEN_ROADS_LICENSE,
			},
		}
	}

	const [registerHits, osmHits] = await Promise.all([readRegister(), readOSM()])

	if (registerHits === null && osmHits === null) {
		throw new Error("No street table is available in R2")
	}

	const registerList = registerHits ?? []
	const osmList = osmHits ?? []
	const registerWins = usesDesignatedRegisterPrecedence(sourceOrder)

	const corroboration = buildStreetCorroboration({
		registerHit: registerList[0] ?? null,
		osmHit: osmList[0] ?? null,
		registerWins,
	})

	const osmWins = osmList.length > 0 && (!registerList.length || !registerWins)
	const winningHits = osmWins ? osmList : registerList
	const usesOSM = osmList.length > 0

	if (osmWins) {
		return {
			usesOSM,
			response: {
				hits: winningHits,
				source: "openstreetmap",
				sourceOrder,
				...(corroboration ? { corroboration } : {}),
				osmRelease: OSM_RELEASE,
				...OPENSTREETMAP_LICENSE,
			},
		}
	}

	return {
		usesOSM,
		response: {
			hits: winningHits,
			source: "os-open-roads",
			sourceOrder,
			...(corroboration ? { corroboration } : {}),
			...(usesOSM ? { osmRelease: OSM_RELEASE } : {}),
			...OS_OPEN_ROADS_LICENSE,
		},
	}
}
