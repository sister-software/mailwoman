// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Uniform response provenance headers for Mailwoman HTTP surfaces.
 *
 * Every response includes `X-Data-License` and `X-Data-Vintage`.
 * `X-Data-Attribution` is emitted only when the answering data source requires attribution.
 */

import { OSM_ATTRIBUTION_HEADER, OSM_RELEASE_HEADER } from "@mailwoman/api-kit/osm"
import type { MiddlewareHandler } from "hono"

/**
 * SPDX license header stamped uniformly on Mailwoman HTTP responses.
 */
export const DATA_LICENSE_HEADER = "X-Data-License"

/**
 * Data vintage or engine version header stamped uniformly on Mailwoman HTTP responses.
 */
export const DATA_VINTAGE_HEADER = "X-Data-Vintage"

/**
 * Third-party attribution header stamped only when the answering source requires attribution.
 */
export const DATA_ATTRIBUTION_HEADER = OSM_ATTRIBUTION_HEADER

/**
 * Provenance headers exposed to browser clients through `Access-Control-Expose-Headers`.
 */
export const PROVENANCE_EXPOSE_HEADERS = [DATA_LICENSE_HEADER, DATA_VINTAGE_HEADER, DATA_ATTRIBUTION_HEADER] as const

/**
 * Default provenance header values configured at app creation time.
 */
export interface ProvenanceHeaderOptions {
	/**
	 * Default SPDX license identifier when a route doesn't declare a stricter data license.
	 */
	license?: string | null
	/**
	 * Default dataset vintage or release identifier.
	 */
	vintage?: string | null
	/**
	 * Optional deployment-wide attribution string.
	 *
	 * Omitted unless a served source requires credit.
	 */
	attribution?: string | null
}

/**
 * Middleware that ensures `X-Data-License` and `X-Data-Vintage` are present on every response
 * while emitting `X-Data-Attribution` only when the answering source requires attribution.
 */
export function provenanceHeaders(options: ProvenanceHeaderOptions = {}): MiddlewareHandler {
	const defaultLicense = options.license?.trim() || "AGPL-3.0-only"
	const defaultVintage = options.vintage?.trim() || "unknown"
	const defaultAttribution = options.attribution?.trim() || null

	return async (c, next) => {
		await next()

		const headers = c.res.headers
		const hasAttribution = headers.get(DATA_ATTRIBUTION_HEADER) != null
		const osmRelease = headers.get(OSM_RELEASE_HEADER)

		if (headers.get(DATA_LICENSE_HEADER) == null) {
			headers.set(DATA_LICENSE_HEADER, hasAttribution || osmRelease != null ? "ODbL-1.0" : defaultLicense)
		}

		if (headers.get(DATA_VINTAGE_HEADER) == null) {
			headers.set(DATA_VINTAGE_HEADER, osmRelease ?? defaultVintage)
		}

		if (defaultAttribution != null && !hasAttribution) {
			headers.set(DATA_ATTRIBUTION_HEADER, defaultAttribution)
		}
	}
}
