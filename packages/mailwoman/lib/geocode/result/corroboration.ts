// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Dual-source address-point probing and cross-source corroboration assembly.
 *
 *   When corroboration is enabled or `sourceOrder` is an `osm-first` mode, the wrapper
 *   probes both the permissive register and OpenStreetMap for the same query key.
 *   It selects the winning coordinate per `sourceOrder` and records a {@link SourceCorroboration} entry.
 */

import {
	CORROBORATION_AGREEMENT_THRESHOLD_M,
	CORROBORATION_STATUS,
	type CorroborationEndpoint,
	type GeocodeResult,
	type SourceCorroboration,
} from "@mailwoman/core/geocode"
import type { AddressPointHit, AddressPointLookup } from "@mailwoman/core/resolver"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { isOSMFirstOrder, type SourceOrder, usesDesignatedRegisterPrecedence } from "#geocode/options/source-order"
import type { GeocodeSwitches } from "#geocode/options/switches"
import { epistemicStatusFor } from "#geocode/result/epistemic-status"

type AddressPointHitWithBasis = AddressPointHit & { basis?: string }

/**
 * Whether dual-source probing and corroboration reporting are active for the given switches.
 *
 * Returns `false` under `"registers-first"` with `corroborateSources: false`.
 * That keeps zero extra database reads on the default path.
 */
export function isCorroborationEnabled(switches: Pick<GeocodeSwitches, "sourceOrder" | "corroborateSources">): boolean {
	return switches.corroborateSources || isOSMFirstOrder(switches.sourceOrder)
}

/**
 * Key tying a recorded {@link SourceCorroboration} to the coordinate and source stamp that won.
 */
export function corroborationKey(lat: number, lon: number, source: string | null | undefined): string {
	return `${lat},${lon},${source ?? ""}`
}

function corroborationEndpointFor(hit: AddressPointHitWithBasis): CorroborationEndpoint {
	return {
		source: hit.source ? { source: hit.source, release: hit.release || null } : null,
		epistemic_status: epistemicStatusFor("address_point", hit.lat, hit.basis),
		lat: hit.lat,
		lon: hit.lon,
	}
}

function metersBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
	return Math.round(haversine(a.lat, a.lon, b.lat, b.lon) * 1000 * 100) / 100
}

/**
 * Inputs for {@linkcode createDualSourceAddressPointLookup}.
 */
export interface DualSourceAddressPointLookupOptions {
	registerLookup: AddressPointLookup | null
	osmLookup: AddressPointLookup | null
	sourceOrder: SourceOrder
	/**
	 * Whether the register lookup takes precedence over OpenStreetMap when both hold a key.
	 * Applies to `"osm-first"` and `"registers-first"`.
	 *
	 * @defaultValue `true`
	 */
	registerHasDesignatedPrecedence?: boolean
	/**
	 * Sink called whenever at least one source answers a query.
	 */
	onCorroboration: (record: SourceCorroboration) => void
}

/**
 * Composes a register lookup and an OpenStreetMap lookup into one {@link AddressPointLookup}
 * that records cross-source corroboration on every address-point hit.
 */
export function createDualSourceAddressPointLookup(options: DualSourceAddressPointLookupOptions): AddressPointLookup {
	const { registerLookup, osmLookup, sourceOrder, registerHasDesignatedPrecedence = true, onCorroboration } = options

	const osmFirst = isOSMFirstOrder(sourceOrder)

	const orderedLookups = osmFirst
		? [osmLookup, registerLookup].filter((lookup): lookup is AddressPointLookup => lookup != null)
		: [registerLookup, osmLookup].filter((lookup): lookup is AddressPointLookup => lookup != null)

	const hasAnyStreetNear = orderedLookups.some((lookup) => typeof lookup.hasStreetNear === "function")
	const hasAnyStreetCentroid = orderedLookups.some((lookup) => typeof lookup.findStreetCentroid === "function")

	const composed: AddressPointLookup = {
		async find(query) {
			let registerHit: AddressPointHitWithBasis | null
			let osmHit: AddressPointHitWithBasis | null

			if (osmFirst) {
				osmHit = osmLookup ? ((await osmLookup.find(query)) as AddressPointHitWithBasis | null) : null
				registerHit = registerLookup ? ((await registerLookup.find(query)) as AddressPointHitWithBasis | null) : null
			} else {
				registerHit = registerLookup ? ((await registerLookup.find(query)) as AddressPointHitWithBasis | null) : null
				osmHit = osmLookup ? ((await osmLookup.find(query)) as AddressPointHitWithBasis | null) : null
			}

			if (!registerHit && !osmHit) return null

			if (registerHit && !osmHit) {
				onCorroboration({
					status: CORROBORATION_STATUS.RegisterOnly,
					agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
					distance_m: null,
					primary: corroborationEndpointFor(registerHit),
					secondary: null,
				})

				return registerHit
			}

			if (!registerHit && osmHit) {
				onCorroboration({
					status: CORROBORATION_STATUS.ObservedOnly,
					agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
					distance_m: null,
					primary: corroborationEndpointFor(osmHit),
					secondary: null,
				})

				return osmHit
			}

			const distanceM = metersBetween(registerHit!, osmHit!)

			const status =
				distanceM <= CORROBORATION_AGREEMENT_THRESHOLD_M
					? CORROBORATION_STATUS.Corroborated
					: CORROBORATION_STATUS.Disputed

			const registerWins = usesDesignatedRegisterPrecedence(sourceOrder) && registerHasDesignatedPrecedence
			const primaryHit = registerWins ? registerHit! : osmHit!
			const secondaryHit = registerWins ? osmHit! : registerHit!

			onCorroboration({
				status,
				agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
				distance_m: distanceM,
				primary: corroborationEndpointFor(primaryHit),
				secondary: corroborationEndpointFor(secondaryHit),
			})

			return primaryHit
		},
	}

	if (hasAnyStreetNear) {
		composed.hasStreetNear = (query) => orderedLookups.some((lookup) => lookup.hasStreetNear?.(query) ?? false)
	}

	if (hasAnyStreetCentroid) {
		composed.findStreetCentroid = async (query) => {
			for (const lookup of orderedLookups) {
				const hit = await lookup.findStreetCentroid?.(query)

				if (hit) return hit
			}

			return null
		}
	}

	return composed
}

/**
 * Attaches the matching {@link SourceCorroboration} record onto `result` when the final
 * answer still comes from the `address_point` tier at the corroborated coordinate.
 */
export function attachCorroboration(result: GeocodeResult, records: ReadonlyMap<string, SourceCorroboration>): void {
	if (result.resolution_tier !== "address_point" || result.lat == null || result.lon == null) return

	const matched = records.get(corroborationKey(result.lat, result.lon, result.coordinate_source?.source))

	if (matched) {
		result.corroboration = matched
	}
}
