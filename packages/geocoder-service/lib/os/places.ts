// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Typed HTTP client for the Ordnance Survey `OS Places API` (`/search/places/v1/*`),
 *   modeled from public `docs.os.uk/os-apis` specifications.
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
 * AddressBase datasets served by the Ordnance Survey `OS Places API`.
 *
 * @public
 */
export const OSPlacesDataset = {
	/**
	 * Delivery Point Address records.
	 */
	DPA: "DPA",
	/**
	 * Land and Property Identifier records.
	 */
	LPI: "LPI",
} as const

/**
 * Dataset union for `OS Places API` queries and records.
 *
 * @public
 */
export type OSPlacesDataset = (typeof OSPlacesDataset)[keyof typeof OSPlacesDataset]

/**
 * Default datasets requested when a caller omits `dataset`.
 */
const DEFAULT_DATASETS: readonly OSPlacesDataset[] = [OSPlacesDataset.DPA, OSPlacesDataset.LPI]

/**
 * Default coordinate reference system requested from `OS Places API`.
 */
const DEFAULT_OUTPUT_SRS = "WGS84"

const MIN_LATITUDE = -90
const MAX_LATITUDE = 90
const MIN_LONGITUDE = -180
const MAX_LONGITUDE = 180

/**
 * Common query parameters shared across `OS Places API` endpoints.
 *
 * @public
 */
export interface OSPlacesCommonParams {
	/**
	 * Datasets to search (`DPA`, `LPI`, or both).
	 *
	 * @defaultValue `["DPA", "LPI"]`
	 */
	dataset?: OSPlacesDataset | readonly OSPlacesDataset[]
	/**
	 * Output spatial reference system.
	 *
	 * @defaultValue `"WGS84"`
	 */
	outputSRS?: string
	/**
	 * Optional filter queries (`fq` parameter), for example `CLASSIFICATION_CODE:RD`.
	 */
	fq?: string | readonly string[]
	/**
	 * Optional language code (`EN` or `CY`).
	 */
	lr?: "EN" | "CY"
	/**
	 * Optional abort signal cancelling the request.
	 */
	signal?: AbortSignal
}

/**
 * Parameters for `GET /search/places/v1/find`.
 *
 * @public
 */
export interface OSPlacesFindRequest extends OSPlacesCommonParams {
	/**
	 * Free-form address or place search string.
	 */
	query: string
	/**
	 * Maximum number of results to return (`1` to `100`).
	 */
	maxResults?: number
	/**
	 * Minimum match score in `[0.1, 1.0]`.
	 */
	minMatch?: number
	/**
	 * Zero-based pagination offset.
	 */
	offset?: number
	/**
	 * Match precision in `[1, 10]`.
	 */
	matchPrecision?: number
}

/**
 * Parameters for `GET /search/places/v1/postcode`.
 *
 * @public
 */
export interface OSPlacesPostcodeRequest extends OSPlacesCommonParams {
	/**
	 * UK postcode to resolve.
	 */
	postcode: string
	/**
	 * Maximum number of results to return.
	 */
	maxResults?: number
	/**
	 * Zero-based pagination offset.
	 */
	offset?: number
}

/**
 * Parameters for `GET /search/places/v1/uprn`.
 *
 * @public
 */
export interface OSPlacesUPRNRequest extends OSPlacesCommonParams {
	/**
	 * Unique Property Reference Number to look up.
	 */
	uprn: string
}

/**
 * Parameters for `GET /search/places/v1/nearest`.
 *
 * @public
 */
export interface OSPlacesNearestRequest extends OSPlacesCommonParams {
	/**
	 * Coordinate point in WGS84 (`{ lat, lon }`) or a raw `"lat,lon"` string matching `srs`.
	 */
	point: { lat: number; lon: number } | string
	/**
	 * Search radius in meters (default is set by OS Places API, up to `1000`).
	 */
	radius?: number
	/**
	 * Input spatial reference system for `point`.
	 *
	 * @defaultValue `"WGS84"`
	 */
	srs?: string
	/**
	 * Maximum number of results to return.
	 */
	maxResults?: number
}

/**
 * Parsed metadata from the `header` object of an `OS Places API` response.
 *
 * @public
 */
export interface OSPlacesHeader {
	uri: string | null
	query: string | null
	offset: number
	totalResults: number
	maxResults: number | null
	dataset: string | null
	epoch: string | null
	lastUpdate: string | null
	outputSRS: string | null
}

/**
 * One normalized `DPA` or `LPI` address record returned by `OS Places API`.
 *
 * @public
 */
export interface OSPlaceRecord {
	dataset: OSPlacesDataset
	uprn: string
	udprn: string | null
	usrn: string | null
	toid: string | null
	address: string
	organisation: string | null
	subBuilding: string | null
	buildingName: string | null
	buildingNumber: string | null
	street: string | null
	dependentLocality: string | null
	locality: string | null
	administrativeArea: string | null
	postcode: string | null
	lat: number
	lon: number
	classificationCode: string | null
	match: number | null
	matchDescription: string | null
}

/**
 * Parsed response from an `OS Places API` endpoint.
 *
 * @public
 */
export interface OSPlacesResponse {
	header: OSPlacesHeader
	results: readonly OSPlaceRecord[]
}

function formatDatasets(dataset: OSPlacesCommonParams["dataset"]): string {
	if (!dataset) return DEFAULT_DATASETS.join(",")

	return Array.isArray(dataset) ? dataset.join(",") : String(dataset)
}

function appendCommonParams(
	searchParams: URLSearchParams,
	request: OSPlacesCommonParams,
	config: OSAPIClientConfig
): void {
	searchParams.set("dataset", formatDatasets(request.dataset))
	searchParams.set("output_srs", request.outputSRS ?? DEFAULT_OUTPUT_SRS)

	if (request.lr) {
		searchParams.set("lr", request.lr)
	}

	if (request.fq != null) {
		const filters = Array.isArray(request.fq) ? request.fq : [request.fq]

		for (const filter of filters) {
			const trimmed = filter.trim()

			if (trimmed.length) {
				searchParams.append("fq", trimmed)
			}
		}
	}

	const authParams = attachOSQueryAuth({}, config)

	if (typeof authParams["key"] === "string") {
		searchParams.set("key", authParams["key"])
	}
}

function parseCoordinate(
	record: Record<string, unknown>,
	key: string,
	min: number,
	max: number,
	endpoint: string
): number {
	const value = readOSNumberField(record, key)

	if (value == null || value < min || value > max) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS Places API record from ${endpoint} has missing or out-of-range ${key}.`,
			endpoint,
		})
	}

	return value
}

function buildLPIBuildingNumber(record: Record<string, unknown>): string | null {
	const start = readOSStringField(record, "PAO_START_NUMBER")

	if (!start) return null

	const startSuffix = readOSStringField(record, "PAO_START_SUFFIX") ?? ""
	const end = readOSStringField(record, "PAO_END_NUMBER")
	const endSuffix = readOSStringField(record, "PAO_END_SUFFIX") ?? ""

	if (end) {
		return `${start}${startSuffix}-${end}${endSuffix}`
	}

	return `${start}${startSuffix}`
}

function parseDPA(record: Record<string, unknown>, endpoint: string): OSPlaceRecord {
	const uprn = readOSStringField(record, "UPRN")
	const address = readOSStringField(record, "ADDRESS")

	if (!uprn || !address) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS Places API DPA record from ${endpoint} is missing required UPRN or ADDRESS fields.`,
			endpoint,
		})
	}

	const lat = parseCoordinate(record, "LAT", MIN_LATITUDE, MAX_LATITUDE, endpoint)
	const lon = parseCoordinate(record, "LNG", MIN_LONGITUDE, MAX_LONGITUDE, endpoint)

	return {
		dataset: OSPlacesDataset.DPA,
		uprn,
		udprn: readOSStringField(record, "UDPRN"),
		usrn: readOSStringField(record, "USRN"),
		toid: readOSStringField(record, "TOPOGRAPHY_LAYER_TOID"),
		address,
		organisation: readOSStringField(record, "ORGANISATION_NAME"),
		subBuilding: readOSStringField(record, "SUB_BUILDING_NAME"),
		buildingName: readOSStringField(record, "BUILDING_NAME"),
		buildingNumber: readOSStringField(record, "BUILDING_NUMBER"),
		street: readOSStringField(record, "THOROUGHFARE_NAME") ?? readOSStringField(record, "DEPENDENT_THOROUGHFARE_NAME"),
		dependentLocality:
			readOSStringField(record, "DEPENDENT_LOCALITY") ?? readOSStringField(record, "DOUBLE_DEPENDENT_LOCALITY"),
		locality: readOSStringField(record, "POST_TOWN"),
		administrativeArea: readOSStringField(record, "LOCAL_CUSTODIAN_CODE_DESCRIPTION"),
		postcode: readOSStringField(record, "POSTCODE"),
		lat,
		lon,
		classificationCode: readOSStringField(record, "CLASSIFICATION_CODE"),
		match: readOSNumberField(record, "MATCH"),
		matchDescription: readOSStringField(record, "MATCH_DESCRIPTION"),
	}
}

function parseLPI(record: Record<string, unknown>, endpoint: string): OSPlaceRecord {
	const uprn = readOSStringField(record, "UPRN")
	const address = readOSStringField(record, "ADDRESS")

	if (!uprn || !address) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS Places API LPI record from ${endpoint} is missing required UPRN or ADDRESS fields.`,
			endpoint,
		})
	}

	const lat = parseCoordinate(record, "LAT", MIN_LATITUDE, MAX_LATITUDE, endpoint)
	const lon = parseCoordinate(record, "LNG", MIN_LONGITUDE, MAX_LONGITUDE, endpoint)

	const saoStart = readOSStringField(record, "SAO_START_NUMBER")
	const saoSuffix = readOSStringField(record, "SAO_START_SUFFIX") ?? ""
	const subBuilding = readOSStringField(record, "SAO_TEXT") ?? (saoStart ? `${saoStart}${saoSuffix}` : null)

	return {
		dataset: OSPlacesDataset.LPI,
		uprn,
		udprn: readOSStringField(record, "UDPRN"),
		usrn: readOSStringField(record, "USRN"),
		toid: readOSStringField(record, "TOPOGRAPHY_LAYER_TOID"),
		address,
		organisation: readOSStringField(record, "ORGANISATION"),
		subBuilding,
		buildingName: readOSStringField(record, "PAO_TEXT"),
		buildingNumber: buildLPIBuildingNumber(record),
		street: readOSStringField(record, "STREET_DESCRIPTION"),
		dependentLocality: readOSStringField(record, "LOCALITY_NAME"),
		locality: readOSStringField(record, "TOWN_NAME"),
		administrativeArea: readOSStringField(record, "ADMINISTRATIVE_AREA"),
		postcode: readOSStringField(record, "POSTCODE_LOCATOR"),
		lat,
		lon,
		classificationCode: readOSStringField(record, "CLASSIFICATION_CODE"),
		match: readOSNumberField(record, "MATCH"),
		matchDescription: readOSStringField(record, "MATCH_DESCRIPTION"),
	}
}

function parsePlacesResponse(payload: unknown, endpoint: string): OSPlacesResponse {
	if (!isPlainObject(payload) || !isPlainObject(payload["header"])) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS Places API response from ${endpoint} is missing a valid header object.`,
			endpoint,
		})
	}

	const rawHeader = payload["header"]

	const header: OSPlacesHeader = {
		uri: readOSStringField(rawHeader, "uri"),
		query: readOSStringField(rawHeader, "query"),
		offset: readOSNumberField(rawHeader, "offset") ?? 0,
		totalResults: readOSNumberField(rawHeader, "totalresults") ?? 0,
		maxResults: readOSNumberField(rawHeader, "maxresults"),
		dataset: readOSStringField(rawHeader, "dataset"),
		epoch: readOSStringField(rawHeader, "epoch"),
		lastUpdate: readOSStringField(rawHeader, "lastupdate"),
		outputSRS: readOSStringField(rawHeader, "output_srs"),
	}

	const rawResults = payload["results"]

	// OS Places API omits the `results` member when `totalresults` is 0.
	if (rawResults == null) {
		return { header, results: [] }
	}

	if (!Array.isArray(rawResults)) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS Places API response from ${endpoint} returned a non-array results field.`,
			endpoint,
		})
	}

	const results: OSPlaceRecord[] = []

	for (const entry of rawResults) {
		if (!isPlainObject(entry)) {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS Places API response from ${endpoint} contains a non-object result entry.`,
				endpoint,
			})
		}

		if (isPlainObject(entry["DPA"])) {
			results.push(parseDPA(entry["DPA"], endpoint))
		} else if (isPlainObject(entry["LPI"])) {
			results.push(parseLPI(entry["LPI"], endpoint))
		} else {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS Places API result entry from ${endpoint} carries neither a DPA nor an LPI payload.`,
				endpoint,
			})
		}
	}

	return { header, results }
}

/**
 * Typed HTTP client for Ordnance Survey `OS Places API` (`/search/places/v1/*`).
 *
 * Extends {@linkcode APIClient} for pacing, bounded retries, and timeout handling.
 * Validates every response payload strictly and never fabricates coordinates.
 *
 * @public
 */
export class OSPlacesClient extends APIClient<OSAPIClientConfig> {
	constructor(options: OSClientOptions) {
		super(buildOSAPIClientConfig("OS Places API", options))
	}

	/**
	 * Queries `GET /search/places/v1/find` with a free-form address string.
	 */
	public async find(request: OSPlacesFindRequest, options: OSRequestOptions = {}): Promise<OSPlacesResponse> {
		const query = request.query.trim()

		if (!query) {
			throw new OSAPIError({
				code: OSAPIErrorCode.BadRequest,
				message: "OS Places find requires a non-empty query string.",
				endpoint: "/search/places/v1/find",
			})
		}

		const searchParams = new URLSearchParams()

		searchParams.set("query", query)

		if (request.maxResults != null) {
			searchParams.set("maxresults", String(request.maxResults))
		}

		if (request.minMatch != null) {
			searchParams.set("minmatch", String(request.minMatch))
		}

		if (request.offset != null) {
			searchParams.set("offset", String(request.offset))
		}

		if (request.matchPrecision != null) {
			searchParams.set("matchprecision", String(request.matchPrecision))
		}

		appendCommonParams(searchParams, request, this.config)

		return this.#request("/search/places/v1/find", searchParams, { signal: options.signal ?? request.signal })
	}

	/**
	 * Queries `GET /search/places/v1/postcode` for addresses matching a UK postcode.
	 */
	public async postcode(request: OSPlacesPostcodeRequest, options: OSRequestOptions = {}): Promise<OSPlacesResponse> {
		const postcode = request.postcode.trim()

		if (!postcode) {
			throw new OSAPIError({
				code: OSAPIErrorCode.BadRequest,
				message: "OS Places postcode lookup requires a non-empty postcode.",
				endpoint: "/search/places/v1/postcode",
			})
		}

		const searchParams = new URLSearchParams()

		searchParams.set("postcode", postcode)

		if (request.maxResults != null) {
			searchParams.set("maxresults", String(request.maxResults))
		}

		if (request.offset != null) {
			searchParams.set("offset", String(request.offset))
		}

		appendCommonParams(searchParams, request, this.config)

		return this.#request("/search/places/v1/postcode", searchParams, { signal: options.signal ?? request.signal })
	}

	/**
	 * Queries `GET /search/places/v1/uprn` for a single Unique Property Reference Number.
	 */
	public async uprn(request: OSPlacesUPRNRequest, options: OSRequestOptions = {}): Promise<OSPlacesResponse> {
		const uprn = request.uprn.trim()

		if (!uprn) {
			throw new OSAPIError({
				code: OSAPIErrorCode.BadRequest,
				message: "OS Places UPRN lookup requires a non-empty uprn.",
				endpoint: "/search/places/v1/uprn",
			})
		}

		const searchParams = new URLSearchParams()

		searchParams.set("uprn", uprn)

		appendCommonParams(searchParams, request, this.config)

		return this.#request("/search/places/v1/uprn", searchParams, { signal: options.signal ?? request.signal })
	}

	/**
	 * Queries `GET /search/places/v1/nearest` for addresses nearest to a coordinate.
	 */
	public async nearest(request: OSPlacesNearestRequest, options: OSRequestOptions = {}): Promise<OSPlacesResponse> {
		const point = typeof request.point === "string" ? request.point.trim() : `${request.point.lat},${request.point.lon}`

		if (!point) {
			throw new OSAPIError({
				code: OSAPIErrorCode.BadRequest,
				message: "OS Places nearest lookup requires a valid point coordinate.",
				endpoint: "/search/places/v1/nearest",
			})
		}

		const searchParams = new URLSearchParams()

		searchParams.set("point", point)
		searchParams.set("srs", request.srs ?? DEFAULT_OUTPUT_SRS)

		if (request.radius != null) {
			searchParams.set("radius", String(request.radius))
		}

		if (request.maxResults != null) {
			searchParams.set("maxresults", String(request.maxResults))
		}

		appendCommonParams(searchParams, request, this.config)

		return this.#request("/search/places/v1/nearest", searchParams, { signal: options.signal ?? request.signal })
	}

	async #request(path: string, searchParams: URLSearchParams, options: OSRequestOptions): Promise<OSPlacesResponse> {
		const url = `${path}?${searchParams.toString()}`

		try {
			const response = await this.fetch<unknown>({
				method: "GET",
				url,
				signal: options.signal,
			})

			return parsePlacesResponse(response.data, path)
		} catch (error) {
			throw mapOSAPIClientError(error, `${this.config.baseURL}${path}`, options.signal)
		}
	}
}

/**
 * Constructs an {@linkcode OSPlacesClient}.
 *
 * @public
 */
export function createOSPlacesClient(options: OSClientOptions): OSPlacesClient {
	return new OSPlacesClient(options)
}
