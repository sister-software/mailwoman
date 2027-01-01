// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { cfRequestToGeoFeature, type CloudflareRequestGeo } from "@mailwoman/api-kit/cloudflare-geo"
import { ResourceError } from "@mailwoman/sdk/errors/schema"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import type { Context } from "hono"

import type { TileWorkerHono } from "#caching"

/**
 * Returns the caller's approximate location from Cloudflare's request geo headers,
 * so the map can open somewhere useful without asking for permission.
 *
 * Responses are marked `private, no-store` so per-caller IP geolocation is never shared across callers.
 * Outside Cloudflare, as under a unit test, the request has no `cf` field and the route answers 424.
 */
export function serveGeolocation(c: Context<TileWorkerHono>): Response {
	const { cf } = c.req.raw

	if (!cf) throw ResourceError.from(424, "Cannot geolocate without Cloudflare data.")

	return new Response(prettyJSON(cfRequestToGeoFeature(cf as CloudflareRequestGeo)), {
		headers: {
			"Content-Type": "application/json",
			"Cache-Control": "private, no-store",
		},
	})
}
