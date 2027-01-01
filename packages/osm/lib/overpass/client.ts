// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ResourceError } from "@mailwoman/sdk/errors/schema"
import type { PolygonLiteral } from "@mailwoman/spatial/geometries/polygon"
import { APIClient, pluckResponseData } from "@mailwoman/transport"

import { polygonToOSMFilter, type OSMOverpassElement, type OSMOverpassResponseBody } from "#overpass/nodes"

const overpassClient = new APIClient({ displayName: "overpass", retry: true })

export function fetchOSMElementViaOverpassAPI(input: PolygonLiteral): Promise<OSMOverpassElement[]> {
	const filter = polygonToOSMFilter(input)

	const url = new URL("http://overpass-api.de/api/interpreter")
	url.searchParams.set("data", `[out:json];(node['addr:housenumber'](${filter}););out body;>;out skel qt;`)

	// Overpass is a free shared endpoint that answers a throttle with 429 + `Retry-After`.
	// `retry: true` reads that header.
	// The server states its own limit rather than this file guessing one.
	// `ResourceError` now arrives from the client instead of being assembled here.
	return overpassClient
		.fetch<OSMOverpassResponseBody>({ url: url.toString() })
		.then(pluckResponseData)
		.then((body) => body.elements)
		.catch((error) => {
			throw ResourceError.wrap(error, "osm", "overpass-api", "fetch")
		})
}
