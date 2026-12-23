// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Backend wrapper that forwards `excludeOSMSources: true` and filters ODbL-1.0 place IDs.
 */

import { isODbLPlaceID, type ResolverBackend } from "@mailwoman/core/resolver"

/**
 * Wraps `backend` so every lookup excludes ODbL-1.0 synthetic gazetteer rows
 * (`overture`, `overture-postal`, and `ni-osm`) and filters ODbL place IDs from returned records.
 */
export function excludeOSMSourcesFromBackend(backend: ResolverBackend): ResolverBackend {
	return {
		async findPlace(query) {
			const hits = await backend.findPlace({ ...query, excludeOSMSources: true })

			return hits.filter((place) => !isODbLPlaceID(place.id))
		},
		...(backend.missingOutcomeTables ? { missingOutcomeTables: () => backend.missingOutcomeTables!() } : {}),
		...(backend.ancestors
			? {
					ancestors(id) {
						if (isODbLPlaceID(id)) return []

						return backend.ancestors!(id).filter((ancestor) => !isODbLPlaceID(ancestor.id))
					},
				}
			: {}),
		...(backend.place
			? {
					place(id) {
						if (isODbLPlaceID(id)) return null

						const found = backend.place!(id)

						return found != null && !isODbLPlaceID(found.id) ? found : null
					},
				}
			: {}),
		...(backend.countriesForName ? { countriesForName: backend.countriesForName.bind(backend) } : {}),
		artifactCoverage: backend.artifactCoverage ?? null,
	}
}
