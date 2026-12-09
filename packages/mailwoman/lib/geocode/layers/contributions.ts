// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   How a data layer adds its services to a geocode session's generation scope.
 *
 *   A layer contributes one function.
 *   The function defines the layer's services on the scope, and tells the registrar
 *   which role each one serves.
 *
 *   An entry file lists the contributions of one environment, in the order the session consults them.
 */

import type { RegionDatabaseProvider, RegionDatabases } from "@mailwoman/core/resolver"
import type { ServiceRegistry, ServiceToken } from "async-init"

import type { GeocodeSessionOptions } from "#geocode/options"

/**
 * A rooftop source that answers for one country at a time, such as the national open registers.
 *
 * The scope disposes it with the session.
 */
export interface NationalDatabaseSource extends Disposable, Pick<RegionDatabaseProvider, "layerDatabases"> {
	for(country: string): RegionDatabases
}

/**
 * The street-tier databases of a region inside a country, keyed by the region's ISO 3166-2 code.
 *
 * A session reads it for an address whose tree states a region, such as `US-TX`.
 * A `null` code answers an empty bundle, and so does a region the source has no file for.
 */
export interface RegionDatabaseSource extends Disposable, Pick<RegionDatabaseProvider, "layerDatabases"> {
	readonly for: (subdivision: string | null) => RegionDatabases

	/**
	 * The codes of the regions the source has a file for.
	 */
	regions(): readonly string[]
}

/**
 * What a contribution reads and writes while it registers a layer.
 */
export interface LayerRegistrar {
	/**
	 * The generation scope the layer defines its services on.
	 */
	readonly registry: ServiceRegistry
	readonly options: GeocodeSessionOptions

	/**
	 * Adds a national rooftop source the layer defined on the scope.
	 *
	 * The session consults the sources in the order they were added.
	 * A source that fails to open is left out, and the session reports it as unavailable.
	 */
	nationalSource(token: ServiceToken<NationalDatabaseSource>): void
}

/**
 * Registers one layer's services on a generation scope.
 */
export type LayerContribution = (registrar: LayerRegistrar) => void

/**
 * A layer whose service failed to build, read by a service that declares it optional.
 */
export interface UnavailableLayer {
	/**
	 * The description of the layer's service token.
	 */
	layer: string
	/**
	 * What the layer's build threw.
	 */
	error: unknown
}

/**
 * Merges the first available lookup for each tier (`addressPoints`, `interpolation`, `streetCentroids`)
 * across `sources` in priority order for one country.
 *
 * Returns `{}` when no source covers the country or when `sources` is empty.
 */
export function firstCoveringSource(sources: readonly NationalDatabaseSource[]): (country: string) => RegionDatabases {
	return (country) => {
		const merged: RegionDatabases = {}

		for (const source of sources) {
			const candidate = source.for(country)

			if (!merged.addressPoints && candidate.addressPoints) {
				merged.addressPoints = candidate.addressPoints
			}

			if (!merged.interpolation && candidate.interpolation) {
				merged.interpolation = candidate.interpolation
			}

			if (!merged.streetCentroids && candidate.streetCentroids) {
				merged.streetCentroids = candidate.streetCentroids
			}

			if (merged.addressPoints && merged.interpolation && merged.streetCentroids) {
				return merged
			}
		}

		return merged
	}
}
