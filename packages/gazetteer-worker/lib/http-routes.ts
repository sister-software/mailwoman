// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Public HTTP route matching and `/.well-known/*` responses for `places.mailwoman.post`.
 */

import { AUTOCOMPLETE_ROUTE } from "@mailwoman/resolver-wof-wasm/remote/autocomplete"
import { PLACE_GEOMETRY_ROUTE_PREFIX, PLACE_GEOMETRY_ROUTE_SUFFIX } from "@mailwoman/resolver-wof-wasm/remote/geometry"
import { LANDMARK_ROUTE } from "@mailwoman/resolver-wof-wasm/remote/landmark"
import { HIGHLIGHTS_ROUTE, PLACE_SUMMARY_ROUTE } from "@mailwoman/resolver-wof-wasm/remote/place-info"
import { POI_ROUTE } from "@mailwoman/resolver-wof-wasm/remote/poi"
import { CROSSING_ROUTE, STREET_ROUTE } from "@mailwoman/resolver-wof-wasm/remote/street"

const CANONICAL_SECURITY_TXT_URL = "https://mailwoman.post/.well-known/security.txt"
const GAZETTEER_TDM_RESERVATION = [{ location: "/", "tdm-reservation": 1 }] as const

const KNOWN_GET_ROUTES = new Set<string>([
	PLACE_SUMMARY_ROUTE,
	HIGHLIGHTS_ROUTE,
	LANDMARK_ROUTE,
	STREET_ROUTE,
	CROSSING_ROUTE,
	POI_ROUTE,
	AUTOCOMPLETE_ROUTE,
])

/**
 * Extracts the place ID segment from `/v1/place/:id/geometry`, or returns `null`.
 */
export function matchPlaceGeometryPath(pathname: string): string | null {
	if (!pathname.startsWith(PLACE_GEOMETRY_ROUTE_PREFIX) || !pathname.endsWith(PLACE_GEOMETRY_ROUTE_SUFFIX)) {
		return null
	}

	const segment = pathname.slice(PLACE_GEOMETRY_ROUTE_PREFIX.length, -PLACE_GEOMETRY_ROUTE_SUFFIX.length)

	return segment && !segment.includes("/") ? segment : null
}

/**
 * Reports whether `pathname` is a recognized public GET route on the gazetteer Worker.
 */
export function isKnownGazetteerRoute(pathname: string, placeGeometrySegment: string | null): boolean {
	return KNOWN_GET_ROUTES.has(pathname) || placeGeometrySegment !== null
}

/**
 * Returns a response for supported `/.well-known/*` routes, or `null` for all other paths.
 */
export function answerWellKnownRoute(pathname: string, crossOrigin: Readonly<Record<string, string>>): Response | null {
	if (pathname === "/.well-known/tdmrep.json") {
		return Response.json(GAZETTEER_TDM_RESERVATION, {
			headers: { ...crossOrigin, "Cache-Control": "public, max-age=3600" },
		})
	}

	if (pathname === "/.well-known/security.txt") {
		return new Response(null, {
			status: 301,
			headers: {
				Location: CANONICAL_SECURITY_TXT_URL,
				...crossOrigin,
			},
		})
	}

	return null
}
