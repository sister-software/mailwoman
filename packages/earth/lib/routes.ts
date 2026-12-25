// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The app's three client routes, read from `location.pathname` with no router:
 * Cloudflare's SPA fallback serves `index.html` for every path, so an unknown path is
 * a not-found view rather than the geocoder and a stale link fails visibly.
 */

import { formatPlaceID, parsePlaceID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { PlaceTarget } from "@mailwoman/react/map"
import { isValidLatitude, isValidLongitude } from "@mailwoman/spatial/coordinate/bounds"
import { wrapLongitude } from "@mailwoman/spatial/position"

/**
 * The four views the app serves: the geocoder at `/`, the debug drawer at `/debug`,
 * the trace workbench at `/trace`, and the gazetteer explorer at `/gazette`.
 */
export const Route = {
	Geocoder: "geocoder",
	Debug: "debug",
	Trace: "trace",
	Gazette: "gazette",
} as const

export type Route = (typeof Route)[keyof typeof Route]

const ROUTES_BY_PATH: ReadonlyMap<string, Route> = new Map([
	["/", Route.Geocoder],
	["/debug", Route.Debug],
	["/trace", Route.Trace],
	["/gazette", Route.Gazette],
])

/**
 * A place permalink under the gazette, `/gazette/<spr_id>/<name_key>`,
 * or `/gazette/<spr_id>` for a place identified by id without a key.
 *
 * The path holds the key because the browser gazetteer indexes places by key first
 * and has no index on the id by itself.
 * Without the key the page reads the place's containment chain and not its row.
 */
const GAZETTE_PLACE = /^\/gazette\/(\d+)(?:\/([^/]+))?$/u

/**
 * The route a pathname names, with a trailing slash forgiven, or null for a path the app doesn't serve.
 */
export function routeForPath(pathname: string): Route | null {
	const normalized = pathname.replace(CAMERA_SEGMENTS, "").replace(/\/+$/u, "") || "/"

	if (GAZETTE_PLACE.test(normalized)) return Route.Gazette

	return ROUTES_BY_PATH.get(normalized) ?? null
}

/**
 * A place under the gazette: its Who's On First id and the name key it is filed under.
 */
export interface GazettePlaceRef {
	sprID: number
	/**
	 * The key the place is filed under, or `null` when the link holds the id without a key.
	 */
	nameKey: string | null
}

/**
 * The place a gazette permalink names, or null for the gazette's search page or another route.
 */
export function gazettePlaceFromPath(pathname: string): GazettePlaceRef | null {
	const match = GAZETTE_PLACE.exec(pathname.replace(/\/+$/u, ""))

	if (!match) return null

	const sprID = Number(match[1])

	if (!Number.isSafeInteger(sprID)) return null

	return { sprID, nameKey: match[2] ? decodeURIComponent(match[2]) : null }
}

/**
 * The permalink of a place under the gazette.
 */
export function gazettePlacePath(place: GazettePlaceRef): string {
	return place.nameKey === null
		? `/gazette/${place.sprID}`
		: `/gazette/${place.sprID}/${encodeURIComponent(place.nameKey)}`
}

/**
 * The current page's value for a query parameter, or null when the page URL lacks it
 * or the code runs outside a browser.
 * A bare flag such as `?no-model` reads as the empty string.
 */
export function pageSearchParam(name: string): string | null {
	return typeof location !== "undefined" ? new URLSearchParams(location.search).get(name) : null
}

/**
 * A tileset name on the tile worker, such as `tokyo-2026-10-25`.
 */
const TILESET_NAME = /^[a-z0-9][a-z0-9._-]*$/u

/**
 * The tile-worker tileset a page parameter such as `?basemap=` asks for, or `null`
 * when the page has no such parameter or its value isn't a tileset name.
 *
 * A build is served only as XYZ tiles through the tile worker, so the parameter takes a tileset name.
 * A URL to an archive is refused.
 */
export function pageTilesetParam(
	parameter: "basemap" | "streets" | "buildings" | "buildings3d" | "districts" | "nature" | "trees" | "land-texture"
): string | null {
	const name = pageSearchParam(parameter)

	if (name === null) return null

	if (!TILESET_NAME.test(name)) {
		console.warn(`[mailwoman earth] ?${parameter}= takes a tile-worker tileset name; ignoring ${stringifyJSON(name)}`)

		return null
	}

	return name
}

/**
 * Which runtime the page mounts: `fake` is the canned runtime the shell smoke and the stories use.
 * Any other value or no value selects the real geocoder.
 */
export type RuntimeMode = "real" | "fake"

export function runtimeModeFromSearch(search: string): RuntimeMode {
	return new URLSearchParams(search).get("runtime") === "fake" ? "fake" : "real"
}

/**
 * The `?q=` query, decoded, or null when absent or blank.
 *
 * Blank is null so a link carrying `?q=` with no value behaves like a link without it.
 */
export function queryFromSearch(search: string): string | null {
	const value = new URLSearchParams(search).get("q")

	if (!value) return null

	return value.trim() === "" ? null : value
}

/**
 * The initial camera that the page URL requests.
 */
export interface CameraParams {
	/**
	 * `[lon, lat]`.
	 */
	center: [number, number]
	zoom: number | null
}

/**
 * A trailing camera segment in Google Maps' form, `/@<lat>,<lon>,<zoom>z`, with the zoom optional.
 *
 * The pattern also accepts `%40` and `%2C` for `@` and `,`.
 * Cloudflare's static-asset server redirects a path that contains either character to its
 * percent-encoded form, so a reloaded page arrives at `/%4048.4%2C130.9%2C3.47z`.
 *
 * The zoom may be negative: the globe zooms out below 0, and MapLibre reports `-0.08` there.
 * A segment the pattern rejects stays in the path, and the next camera write appends a second one after it.
 */
const CAMERA_SEGMENT = /\/(?:@|%40)(-?[\d.]+)(?:,|%2C)(-?[\d.]+)(?:(?:,|%2C)(-?[\d.]+)z)?\/?$/iu

/**
 * One or more trailing camera segments, removed to recover the route.
 *
 * An address written before negative zooms were read can hold two, such as
 * `/%4079.36%2C-61.18%2C-0.08z/@33.73,138.62,8z`, and both are removed.
 */
const CAMERA_SEGMENTS = /(?:\/(?:@|%40)-?[\d.]+(?:,|%2C)-?[\d.]+(?:(?:,|%2C)-?[\d.]+z)?)+\/?$/iu

/**
 * Decimal places written for a coordinate.
 *
 * Seven places resolve within about 1 cm of Google Maps' links.
 */
const COORDINATE_DECIMALS = 7

/**
 * Decimal places written for a zoom level, enough for fractional zooms such as `16.5z`.
 */
const ZOOM_DECIMALS = 2

/**
 * The camera a path asks for, from a trailing `/@<lat>,<lon>,<zoom>z` segment.
 *
 * The segment follows Google Maps' order, latitude first.
 * Returns null when the path has no segment or its coordinates are out of range.
 */
export function cameraFromPath(pathname: string): CameraParams | null {
	const match = CAMERA_SEGMENT.exec(pathname)

	if (!match) return null

	const lat = Number(match[1])
	const lon = Number(match[2])

	if (!isValidLongitude(lon) || !isValidLatitude(lat)) return null

	const zoom = match[3] ? Number(match[3]) : Number.NaN

	return { center: [lon, lat], zoom: Number.isFinite(zoom) ? zoom : null }
}

/**
 * The camera a URL asks for: the path's `/@<lat>,<lon>,<zoom>z` segment,
 * or else the older `?center=<lon>,<lat>&zoom=<z>` parameters.
 */
export function cameraFromLocation(pathname: string, search: string): CameraParams | null {
	return cameraFromPath(pathname) ?? cameraFromSearch(search)
}

/**
 * The URL that records a camera, as `<route>/@<lat>,<lon>,<zoom>z` with the query string kept.
 *
 * The older `center` and `zoom` parameters are removed so the URL states one camera.
 * It returns a string rather than writing history so the caller chooses `pushState` or `replaceState`.
 */
export function pathWithCamera(url: URL, center: readonly [lon: number, lat: number], zoom: number): string {
	const next = new URL(url)
	const route = next.pathname.replace(CAMERA_SEGMENTS, "").replace(/\/+$/u, "")
	const [lon, lat] = center

	next.pathname = `${route}/@${decimalText(lat, COORDINATE_DECIMALS)},${decimalText(wrapLongitude(lon), COORDINATE_DECIMALS)},${decimalText(zoom, ZOOM_DECIMALS)}z`

	// The code removes a parameter and reserializes the query.
	// This percent-encodes a URL value such as `?basemap=`.
	if (next.searchParams.has("center") || next.searchParams.has("zoom")) {
		next.searchParams.delete("center")
		next.searchParams.delete("zoom")
	}

	return `${next.pathname}${next.search}${next.hash}`
}

/**
 * The URL with a percent-encoded camera segment written with `@` and `,`, or null
 * when the path has no encoded segment.
 *
 * It returns a string rather than writing history so the caller chooses `pushState` or `replaceState`.
 */
export function pathWithReadableCamera(url: URL): string | null {
	const match = CAMERA_SEGMENT.exec(url.pathname)

	if (!match || !/%40|%2C/iu.test(match[0])) return null

	const readable = match[0].replaceAll(/%40/giu, "@").replaceAll(/%2C/giu, ",")

	return `${url.pathname.slice(0, match.index)}${readable}${url.search}${url.hash}`
}

/**
 * A number in fixed-point notation with trailing zeroes dropped.
 *
 * `Number#toString` writes values below 1e-6 in exponent form, such as `1e-7`,
 * which the camera segment cannot read.
 */
function decimalText(value: number, decimals: number): string {
	const text = value
		.toFixed(decimals)
		.replace(/(\.\d*?)0+$/u, "$1")
		.replace(/\.$/u, "")

	return text === "-0" ? "0" : text
}

/**
 * The camera a link asks for: `?center=<lon>,<lat>` with an optional `&zoom=<z>`.
 *
 * Returns null when `center` is absent or isn't two finite numbers inside longitude and latitude range.
 * A malformed `zoom` leaves the zoom to the app default.
 */
export function cameraFromSearch(search: string): CameraParams | null {
	const params = new URLSearchParams(search)
	const parts = params.get("center")?.split(",").map(Number)

	if (parts?.length !== 2) return null

	const [lon, lat] = parts as [number, number]

	if (!isValidLongitude(lon) || !isValidLatitude(lat)) return null

	const zoomValue = params.get("zoom")
	const zoom = zoomValue === null ? Number.NaN : Number(zoomValue)

	return { center: [lon, lat], zoom: Number.isFinite(zoom) ? zoom : null }
}

/**
 * Serializes a {@link PlaceTarget}'s canonical id for `?place=` (`wof:<id>`, `wd:<QID>`, or `undersea:<id>`).
 */
export function placeRefFromTarget(target: PlaceTarget | null | undefined): string | null {
	if (!target) return null

	if (target.wofID != null && Number.isSafeInteger(target.wofID) && target.wofID > 0) {
		return formatPlaceID(target.wofID)
	}

	if (target.wikidataID && /^Q\d+$/u.test(target.wikidataID)) {
		return `wd:${target.wikidataID}`
	}

	if (target.underseaID) {
		return `undersea:${target.underseaID}`
	}

	return null
}

/**
 * Restores a {@link PlaceTarget} from `?place=` and `?q=` in a URL search string, or `null` when absent.
 */
export function placeTargetFromSearch(search: string): PlaceTarget | null {
	const params = new URLSearchParams(search)
	const ref = params.get("place")?.trim()

	if (!ref) return null

	const name = queryFromSearch(search)
	const parsedPlace = parsePlaceID(ref)

	if (parsedPlace) {
		return { name, placetype: null, lngLat: null, wofID: parsedPlace.id }
	}

	const wdMatch = /^wd:(Q\d+)$/u.exec(ref)

	if (wdMatch) {
		return { name, placetype: null, lngLat: null, wikidataID: wdMatch[1]! }
	}

	const underseaMatch = /^undersea:(.+)$/u.exec(ref)

	if (underseaMatch) {
		return { name, placetype: null, lngLat: null, underseaID: underseaMatch[1]! }
	}

	return null
}

/**
 * Returns whether `?lookdev=1` is active in `search` (or `location.search` in the browser).
 */
export function isLookDevMode(search?: string): boolean {
	const raw = search ?? (typeof location !== "undefined" ? location.search : "")

	return new URLSearchParams(raw).get("lookdev") === "1"
}

/**
 * The URL a search should leave behind — `q` (and optional `place`) set, or removed when the query is
 * blank — carrying every other parameter, including a viewport or runtime flag, through untouched.
 *
 * It returns a string rather than writing history so the caller chooses `pushState` or `replaceState`.
 */
export function searchWithQuery(url: URL, query: string, placeRef?: string | null): string {
	const next = new URL(url)

	if (query.trim() === "") {
		next.searchParams.delete("q")
		next.searchParams.delete("place")
	} else {
		next.searchParams.set("q", query)

		if (placeRef) {
			next.searchParams.set("place", placeRef)
		} else {
			next.searchParams.delete("place")
		}
	}

	return `${next.pathname}${next.search}${next.hash}`
}
