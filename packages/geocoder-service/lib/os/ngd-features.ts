// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Minimal OGC API Features client for Ordnance Survey `OS NGD API - Features`
 *   (`/features/ngd/ofa/v1/collections/{collectionId}/items`), modeled from public `docs.os.uk/os-apis` specifications.
 */

import { isPlainObject } from "@mailwoman/core/values/objects"
import { APIClient } from "@mailwoman/transport"

import {
	attachOSQueryAuth,
	buildOSAPIClientConfig,
	mapOSAPIClientError,
	type OSAPIClientConfig,
	OSAPIError,
	OSAPIErrorCode,
	type OSClientOptions,
	type OSRequestOptions,
	readOSNumberField,
	readOSStringField,
} from "#os/errors"

/**
 * Default page limit when iterating `rel="next"` links with {@linkcode OSNGDFeaturesClient.collectItems}.
 */
const DEFAULT_MAX_PAGES = 10

/**
 * One OGC API Features hypermedia link returned on a FeatureCollection page.
 *
 * @public
 */
export interface OSNGDLink {
	href: string
	rel: string
	type: string | null
	title: string | null
}

/**
 * GeoJSON geometry returned on an `OS NGD API - Features` item.
 *
 * @public
 */
export interface OSNGDGeometry {
	type: string
	coordinates: unknown
}

/**
 * One GeoJSON Feature returned by `OS NGD API - Features`.
 *
 * @public
 */
export interface OSNGDFeature<Properties extends Record<string, unknown> = Record<string, unknown>> {
	type: "Feature"
	id: string | number | null
	geometry: OSNGDGeometry | null
	properties: Properties
}

/**
 * One GeoJSON FeatureCollection page returned by `OS NGD API - Features`.
 *
 * @public
 */
export interface OSNGDFeatureCollection<Properties extends Record<string, unknown> = Record<string, unknown>> {
	type: "FeatureCollection"
	features: readonly OSNGDFeature<Properties>[]
	links: readonly OSNGDLink[]
	numberReturned: number | null
	numberMatched: number | null
	timeStamp: string | null
	/**
	 * Resolved `href` of the `rel="next"` pagination link, or `null` on the last page.
	 */
	nextHref: string | null
}

/**
 * Query parameters for `GET /features/ngd/ofa/v1/collections/{collectionId}/items`.
 *
 * @public
 */
export interface OSNGDItemsQuery {
	/**
	 * The WGS84 bounding box `[minLon, minLat, maxLon, maxLat]` or a raw comma-separated string.
	 */
	bbox?: readonly [number, number, number, number] | string
	/**
	 * Maximum features per page (`1` to `100` in OS NGD API - Features).
	 */
	limit?: number
	/**
	 * Zero-based pagination offset.
	 */
	offset?: number
	/**
	 * CQL2 attribute or spatial filter expression.
	 */
	filter?: string
	/**
	 * Filter language identifier sent as `filter-lang` (for example `"cql2-text"` or `"cql2-json"`).
	 */
	filterLang?: string
	/**
	 * Output coordinate reference system URI.
	 */
	crs?: string
	/**
	 * The coordinate reference system URI for `bbox` (`bbox-crs`).
	 */
	bboxCRS?: string
}

/**
 * Pagination controls for {@linkcode OSNGDFeaturesClient.collectItems}.
 *
 * @public
 */
export interface OSNGDPaginationOptions extends OSRequestOptions {
	/**
	 * Maximum number of pages to request before stopping.
	 *
	 * @defaultValue `10`
	 */
	maxPages?: number
	/**
	 * Optional cap on total features collected across pages.
	 */
	maxFeatures?: number
}

function parseLinks(rawLinks: unknown, endpoint: string): OSNGDLink[] {
	if (rawLinks == null) return []

	if (!Array.isArray(rawLinks)) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS NGD Features response from ${endpoint} returned a non-array links field.`,
			endpoint,
		})
	}

	const links: OSNGDLink[] = []

	for (const entry of rawLinks) {
		if (!isPlainObject(entry)) {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS NGD Features response from ${endpoint} contains a non-object link entry.`,
				endpoint,
			})
		}

		const href = readOSStringField(entry, "href")
		const rel = readOSStringField(entry, "rel")

		if (!href || !rel) continue

		links.push({
			href,
			rel,
			type: readOSStringField(entry, "type"),
			title: readOSStringField(entry, "title"),
		})
	}

	return links
}

function parseGeometry(rawGeometry: unknown, endpoint: string): OSNGDGeometry | null {
	if (rawGeometry == null) return null

	if (!isPlainObject(rawGeometry)) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS NGD Features item from ${endpoint} has a non-object geometry.`,
			endpoint,
		})
	}

	const type = readOSStringField(rawGeometry, "type")

	if (!type || !("coordinates" in rawGeometry)) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS NGD Features geometry from ${endpoint} is missing type or coordinates.`,
			endpoint,
		})
	}

	return {
		type,
		coordinates: rawGeometry["coordinates"],
	}
}

function parseFeatureCollection<Properties extends Record<string, unknown>>(
	payload: unknown,
	endpoint: string
): OSNGDFeatureCollection<Properties> {
	if (!isPlainObject(payload) || payload["type"] !== "FeatureCollection" || !Array.isArray(payload["features"])) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS NGD Features response from ${endpoint} is not a valid GeoJSON FeatureCollection.`,
			endpoint,
		})
	}

	const features: Array<OSNGDFeature<Properties>> = []

	for (const entry of payload["features"]) {
		if (!isPlainObject(entry) || entry["type"] !== "Feature") {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS NGD Features response from ${endpoint} contains a malformed GeoJSON Feature.`,
				endpoint,
			})
		}

		const rawID = entry["id"]
		const id = typeof rawID === "string" || typeof rawID === "number" ? rawID : null
		const rawProps = entry["properties"]

		if (rawProps != null && !isPlainObject(rawProps)) {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS NGD Features item from ${endpoint} has non-object properties.`,
				endpoint,
			})
		}

		features.push({
			type: "Feature",
			id,
			geometry: parseGeometry(entry["geometry"], endpoint),
			properties: (rawProps ?? {}) as Properties,
		})
	}

	const links = parseLinks(payload["links"], endpoint)
	const nextHref = links.find((link) => link.rel === "next")?.href ?? null

	return {
		type: "FeatureCollection",
		features,
		links,
		numberReturned: readOSNumberField(payload, "numberReturned"),
		numberMatched: readOSNumberField(payload, "numberMatched"),
		timeStamp: readOSStringField(payload, "timeStamp"),
		nextHref,
	}
}

/**
 * Minimal OGC API Features HTTP client for Ordnance Survey `OS NGD API - Features`.
 *
 * Supports bounding-box queries, CQL2 filtering, and same-origin `rel="next"` pagination.
 *
 * @public
 */
export class OSNGDFeaturesClient extends APIClient<OSAPIClientConfig> {
	constructor(options: OSClientOptions) {
		super(buildOSAPIClientConfig("OS NGD API - Features", options))
	}

	/**
	 * Fetches a single GeoJSON FeatureCollection page for `collectionID`.
	 */
	public async fetchPage<Properties extends Record<string, unknown> = Record<string, unknown>>(
		collectionID: string,
		query: OSNGDItemsQuery = {},
		options: OSRequestOptions = {}
	): Promise<OSNGDFeatureCollection<Properties>> {
		const trimmedCollection = collectionID.trim()

		if (!trimmedCollection) {
			throw new OSAPIError({
				code: OSAPIErrorCode.BadRequest,
				message: "OS NGD Features query requires a non-empty collectionID.",
				endpoint: "/features/ngd/ofa/v1/collections",
			})
		}

		const path = `/features/ngd/ofa/v1/collections/${encodeURIComponent(trimmedCollection)}/items`
		const searchParams = new URLSearchParams()

		if (query.bbox != null) {
			searchParams.set("bbox", Array.isArray(query.bbox) ? query.bbox.join(",") : String(query.bbox))
		}

		if (query.limit != null) {
			searchParams.set("limit", String(query.limit))
		}

		if (query.offset != null) {
			searchParams.set("offset", String(query.offset))
		}

		if (query.filter != null && query.filter.trim().length) {
			searchParams.set("filter", query.filter.trim())
		}

		if (query.filterLang != null && query.filterLang.trim().length) {
			searchParams.set("filter-lang", query.filterLang.trim())
		}

		if (query.crs != null && query.crs.trim().length) {
			searchParams.set("crs", query.crs.trim())
		}

		if (query.bboxCRS != null && query.bboxCRS.trim().length) {
			searchParams.set("bbox-crs", query.bboxCRS.trim())
		}

		const authParams = attachOSQueryAuth({}, this.config)

		if (typeof authParams["key"] === "string") {
			searchParams.set("key", authParams["key"])
		}

		const url = searchParams.size ? `${path}?${searchParams.toString()}` : path

		try {
			const response = await this.fetch<unknown>({
				method: "GET",
				url,
				signal: options.signal,
			})

			return parseFeatureCollection<Properties>(response.data, path)
		} catch (error) {
			throw mapOSAPIClientError(error, `${this.config.baseURL}${path}`, options.signal)
		}
	}

	/**
	 * Fetches a subsequent page referenced by a GeoJSON `rel="next"` link.
	 *
	 * Refuses cross-origin `next` URLs so customer API keys are never transmitted to another host.
	 */
	public async fetchPageByURL<Properties extends Record<string, unknown> = Record<string, unknown>>(
		nextURL: string,
		options: OSRequestOptions = {}
	): Promise<OSNGDFeatureCollection<Properties>> {
		const base = new URL(this.config.baseURL)
		let resolved: URL

		try {
			resolved = new URL(nextURL, `${this.config.baseURL}/`)
		} catch (error) {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS NGD Features pagination link "${nextURL}" is not a valid URL.`,
				endpoint: nextURL,
				cause: error,
			})
		}

		if (resolved.origin !== base.origin) {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS NGD Features pagination link "${resolved.origin}" does not match configured origin "${base.origin}".`,
				endpoint: resolved.pathname,
			})
		}

		const authParams = attachOSQueryAuth({}, this.config)

		if (typeof authParams["key"] === "string" && !resolved.searchParams.has("key")) {
			resolved.searchParams.set("key", authParams["key"])
		}

		const requestPath = `${resolved.pathname}${resolved.search}`

		try {
			const response = await this.fetch<unknown>({
				method: "GET",
				url: requestPath,
				signal: options.signal,
			})

			return parseFeatureCollection<Properties>(response.data, resolved.pathname)
		} catch (error) {
			throw mapOSAPIClientError(error, `${this.config.baseURL}${resolved.pathname}`, options.signal)
		}
	}

	/**
	 * Fetches and concatenates GeoJSON features across `rel="next"` pagination links.
	 */
	public async collectItems<Properties extends Record<string, unknown> = Record<string, unknown>>(
		collectionID: string,
		query: OSNGDItemsQuery = {},
		options: OSNGDPaginationOptions = {}
	): Promise<Array<OSNGDFeature<Properties>>> {
		const maxPages = Math.max(1, options.maxPages ?? DEFAULT_MAX_PAGES)
		const maxFeatures = options.maxFeatures
		const collected: Array<OSNGDFeature<Properties>> = []
		const visitedNext = new Set<string>()

		let page = await this.fetchPage<Properties>(collectionID, query, options)
		let pagesFetched = 1

		for (;;) {
			for (const feature of page.features) {
				collected.push(feature)

				if (maxFeatures != null && collected.length >= maxFeatures) {
					return collected
				}
			}

			if (!page.nextHref || pagesFetched >= maxPages) {
				return collected
			}

			if (visitedNext.has(page.nextHref)) {
				return collected
			}

			visitedNext.add(page.nextHref)
			page = await this.fetchPageByURL<Properties>(page.nextHref, options)
			pagesFetched += 1
		}
	}
}

/**
 * Constructs an {@linkcode OSNGDFeaturesClient}.
 *
 * @public
 */
export function createOSNGDFeaturesClient(options: OSClientOptions): OSNGDFeaturesClient {
	return new OSNGDFeaturesClient(options)
}
