// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared protocol definitions, response parsers, endpoint validation, and identity
 * probing for external geocoders (Pelias, Photon, Nominatim).
 *
 * Both the live external arm in `lib/dev-mcp/arms/external-arm.ts` and the gauntlet snapshot
 * recorder import from this module so response parsing and endpoint refusal stay identical.
 */

import { isTransientResourceError } from "@mailwoman/core/api"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { isRecordLike } from "@mailwoman/core/values/objects"
import { type GeoFeatureCollection, isPointLiteral, isValidLatitude, isValidLongitude } from "@mailwoman/spatial"

/**
 * External geocoder engines supported by the live arm and snapshot recorder.
 */
export const ExternalEngine = {
	Pelias: "pelias",
	Photon: "photon",
	Nominatim: "nominatim",
} as const

/**
 * One supported external engine name.
 */
export type ExternalEngine = (typeof ExternalEngine)[keyof typeof ExternalEngine]

/**
 * Shared public endpoints whose data vintage and rate limits are outside our control.
 *
 * Live scored comparisons refuse these hosts unconditionally.
 */
export const REFUSED_PUBLIC_ENDPOINT_HOSTS: ReadonlySet<string> = new Set([
	"photon.komoot.io",
	"nominatim.openstreetmap.org",
])

/**
 * Minimum delay between requests to a local external endpoint, in milliseconds.
 */
export const EXTERNAL_ARM_MIN_REQUEST_INTERVAL_MS = 50

/**
 * Minimum delay between requests when recording an approved public-instance snapshot, in milliseconds.
 *
 * One second enforces at most one request per second on a single thread.
 */
export const PUBLIC_SNAPSHOT_MIN_REQUEST_INTERVAL_MS = 1000

/**
 * Contact-free generic client identifier sent when recording a snapshot.
 */
export const PUBLIC_SNAPSHOT_USER_AGENT = "mailwoman-gauntlet-snapshot/1.0"

/**
 * Query sent to verify an endpoint's search path and read its identity metadata.
 */
const IDENTITY_PROBE_QUERY = "Paris"

const TOP_N = 1

/**
 * Top result read from an external geocoder or replayed from a recorded snapshot.
 */
export interface ExternalAnswer {
	lat: number | null
	lon: number | null
	/**
	 * The engine's label for the result, shown for inspection and never compared across engines.
	 */
	label: string | null
	/**
	 * Place IDs from mailwoman results, finest first.
	 */
	place_ids?: string[]
	/**
	 * The engine's type or layer for the top result, reported and never compared across engines.
	 */
	resultType: string | null
	noResultReason: string | null
}

/**
 * Identity and provenance metadata for an external endpoint.
 */
export interface ExternalArmIdentity {
	engine: ExternalEngine
	endpoint: string
	version: string | null
	/**
	 * Where the version came from: observed from the endpoint or declared by the caller.
	 */
	version_source: "endpoint" | "caller-declared" | null
	data_vintage: string | null
	system_scope: string | null
	interpolation_enabled: boolean | null
	response_version: string | null
	/**
	 * Results of the status and search identity probes.
	 */
	probe: { status_path: string | null; status_http: number | null; search_ok: boolean }
	warnings: string[]
}

/**
 * Request paths and response parsers for one external engine.
 */
export interface ExternalEngineProtocol {
	statusPath: string
	searchPath: (query: string) => string
	readTop: (body: unknown) => ExternalAnswer
	readIdentity: (
		statusBody: unknown,
		searchBody: unknown
	) => Pick<ExternalArmIdentity, "version" | "data_vintage" | "response_version">
}

/**
 * Minimal HTTP response shape returned by an injected fetch function.
 */
export interface ExternalEndpointResponse {
	status: number
	data: unknown
}

function fields(value: unknown): Record<string, unknown> {
	return isRecordLike(value) ? (value as Record<string, unknown>) : {}
}

function nonEmptyString(value: unknown): string | null {
	return typeof value === "string" && value ? value : null
}

function readCoordinate(value: unknown, isValid: (candidate: number) => boolean): number | null {
	const parsed =
		typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN

	return isValid(parsed) ? parsed : null
}

/**
 * Reads the first GeoJSON feature from a Pelias or Photon response.
 *
 * A top feature without a valid point geometry counts as a miss.
 */
function readGeoJSONTop(body: unknown, typeKey: string): ExternalAnswer {
	const features = (body as Partial<GeoFeatureCollection<unknown, Record<string, unknown>>> | null)?.features

	if (!Array.isArray(features)) {
		return { lat: null, lon: null, label: null, resultType: null, noResultReason: "response carried no feature array" }
	}

	if (!features.length) {
		return { lat: null, lon: null, label: null, resultType: null, noResultReason: "the endpoint returned no features" }
	}

	const feature = features[0]
	const properties = fields(feature?.properties)
	const label = nonEmptyString(properties["name"]) ?? nonEmptyString(properties["label"])
	const resultType = nonEmptyString(properties[typeKey])

	if (!isPointLiteral(feature?.geometry)) {
		return { lat: null, lon: null, label, resultType, noResultReason: "the top feature carried no point geometry" }
	}

	// GeoJSON positions are ordered longitude, latitude.
	const [lon, lat] = feature.geometry.coordinates

	if (!isValidLatitude(lat) || !isValidLongitude(lon)) {
		return { lat: null, lon: null, label, resultType, noResultReason: "the top feature's position was out of range" }
	}

	return { lat, lon, label, resultType, noResultReason: null }
}

const ENGINE_PROTOCOLS: Record<ExternalEngine, ExternalEngineProtocol> = {
	[ExternalEngine.Pelias]: {
		statusPath: "/status",
		searchPath: (query) => `/v1/search?text=${encodeURIComponent(query)}&size=${TOP_N}`,
		readTop: (body) => readGeoJSONTop(body, "layer"),
		readIdentity: (_statusBody, searchBody) => {
			const geocoding = fields(fields(searchBody)["geocoding"])

			return {
				version: nonEmptyString(fields(geocoding["engine"])["version"]),
				data_vintage: null,
				response_version: nonEmptyString(geocoding["version"]),
			}
		},
	},
	[ExternalEngine.Photon]: {
		statusPath: "/status",
		searchPath: (query) => `/api?q=${encodeURIComponent(query)}&limit=${TOP_N}`,
		readTop: (body) => readGeoJSONTop(body, "type"),
		readIdentity: (statusBody) => {
			const status = fields(statusBody)

			return {
				version: nonEmptyString(status["version"]),
				data_vintage: nonEmptyString(status["import_date"]),
				response_version: null,
			}
		},
	},
	[ExternalEngine.Nominatim]: {
		statusPath: "/status?format=json",
		searchPath: (query) => `/search?q=${encodeURIComponent(query)}&format=jsonv2&limit=${TOP_N}`,
		readTop: (body) => {
			if (!Array.isArray(body)) {
				return { lat: null, lon: null, label: null, resultType: null, noResultReason: "response was not an array" }
			}

			if (!body.length) {
				return {
					lat: null,
					lon: null,
					label: null,
					resultType: null,
					noResultReason: "the endpoint returned no places",
				}
			}

			const top = fields(body[0])
			const lat = readCoordinate(top["lat"], isValidLatitude)
			const lon = readCoordinate(top["lon"], isValidLongitude)
			const label = nonEmptyString(top["display_name"])
			const resultType = nonEmptyString(top["addresstype"]) ?? nonEmptyString(top["type"])

			if (lat === null || lon === null) {
				return { lat: null, lon: null, label, resultType, noResultReason: "the top place carried no readable lat/lon" }
			}

			return { lat, lon, label, resultType, noResultReason: null }
		},
		readIdentity: (statusBody) => {
			const status = fields(statusBody)

			return {
				version: nonEmptyString(status["software_version"]),
				data_vintage: nonEmptyString(status["data_updated"]),
				response_version: nonEmptyString(status["database_version"]),
			}
		},
	},
}

/**
 * Returns the protocol definition for one external engine.
 */
export function externalEngineProtocol(engine: ExternalEngine): ExternalEngineProtocol {
	return ENGINE_PROTOCOLS[engine]
}

/**
 * Parses and normalizes an HTTP or HTTPS endpoint URL without refusing public hosts.
 *
 * @throws For a malformed URL or a non-HTTP(S) protocol.
 */
export function parseExternalEndpoint(endpoint: string): { normalized: string; hostname: string } {
	let url: URL

	try {
		url = new URL(endpoint)
	} catch {
		throw new Error(
			`External arm endpoint ${stringifyJSON(endpoint)} is not a URL. Pass an origin, e.g. http://127.0.0.1:4000.`
		)
	}

	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error(`External arm endpoint ${stringifyJSON(endpoint)} must be http or https.`)
	}

	return {
		normalized: `${url.origin}${url.pathname.replace(/\/+$/, "")}`,
		hostname: url.hostname,
	}
}

/**
 * Returns whether an endpoint points to a refused shared public instance.
 */
export function isRefusedPublicEndpoint(endpoint: string): boolean {
	return REFUSED_PUBLIC_ENDPOINT_HOSTS.has(parseExternalEndpoint(endpoint).hostname)
}

/**
 * Validates an HTTP or HTTPS endpoint for live scoring and returns it without a trailing slash.
 *
 * @throws For a malformed URL, another protocol, or a refused public host.
 */
export function assertScorableEndpoint(endpoint: string): string {
	const { normalized, hostname } = parseExternalEndpoint(endpoint)

	if (REFUSED_PUBLIC_ENDPOINT_HOSTS.has(hostname)) {
		throw new Error(
			`${hostname} is refused as a scored arm. The benchmark protocol classifies the shared community ` +
				`instances as unpinned sanity checks — unknown data vintage, rate limits nobody here controls, and no ` +
				`consent from their operators to be a benchmark subject. Point this at a local rig instead.`
		)
	}

	return normalized
}

/**
 * Reads an HTTP status code from a thrown client error when present.
 */
export function readHTTPStatusFromError(error: unknown): number | null {
	if (!error || typeof error !== "object") return null

	const status = (error as { status?: unknown }).status

	return typeof status === "number" ? status : null
}

function unreachableEndpointMessage(
	engine: ExternalEngine,
	endpoint: string,
	statusHTTP: number | null,
	error: unknown
): string {
	const reason = error instanceof Error ? error.message : String(error)
	const transient = isTransientResourceError(error)

	return (
		`External arm ${engine} at ${endpoint} did not answer its search path: ${reason}` +
		(statusHTTP === null ? "" : ` (its status path answered HTTP ${statusHTTP})`) +
		". This server does not start external services. Start the rig and retry. " +
		(transient
			? "The failure looks transport-class, so the likeliest cause is that nothing is listening on that port."
			: "The failure is not transport-class, so the port is answering but not with this engine's API — check that " +
				"the endpoint and the declared engine match.")
	)
}

/**
 * Probes an external endpoint's status and search paths and returns its verified or declared identity.
 *
 * @throws When the search probe fails, or when neither the endpoint nor the caller provides a version.
 */
export async function probeExternalEndpointIdentity(
	engine: ExternalEngine,
	endpoint: string,
	fetchURL: (url: string) => Promise<ExternalEndpointResponse>,
	declaredVersion?: string
): Promise<ExternalArmIdentity> {
	const protocol = ENGINE_PROTOCOLS[engine]
	let statusBody: unknown
	let statusHTTP: number | null
	let statusPath: string | null = null

	try {
		const status = await fetchURL(`${endpoint}${protocol.statusPath}`)

		statusBody = status.data
		statusHTTP = status.status
		statusPath = protocol.statusPath
	} catch (error) {
		statusHTTP = readHTTPStatusFromError(error)
	}

	let searchBody: unknown

	try {
		const search = await fetchURL(`${endpoint}${protocol.searchPath(IDENTITY_PROBE_QUERY)}`)

		searchBody = search.data
	} catch (error) {
		throw new Error(unreachableEndpointMessage(engine, endpoint, statusHTTP, error), { cause: error })
	}

	const read = protocol.readIdentity(statusBody, searchBody)
	const warnings: string[] = []

	if (!statusPath) {
		warnings.push(
			`GET ${protocol.statusPath} did not answer (HTTP ${statusHTTP ?? "no response"}), so this endpoint's ` +
				`identity could not be observed. Every engine here has a compatible drop-in inside this repo answering ` +
				`the same paths with the same shape, so the port alone does not say what is running.`
		)
	}

	if (!read.data_vintage) {
		warnings.push(
			"This endpoint reports no data vintage, so the index behind the numbers is undated. A coverage difference " +
				"between arms cannot be dated to a build from this result."
		)
	}

	const version = read.version ?? declaredVersion ?? null

	if (!read.version && declaredVersion) {
		warnings.push(
			`Version ${stringifyJSON(declaredVersion)} is CALLER-DECLARED — the endpoint did not confirm it. Recorded ` +
				"as the caller's claim about what is running, not as an observation."
		)
	}

	if (!version) {
		throw new Error(
			`External arm ${engine} at ${endpoint} will not say what it is: ` +
				`GET ${protocol.statusPath} answered ${statusHTTP ?? "nothing"} and the search response carries no ` +
				`version. This repo ships a compatible drop-in for every engine here, answering these exact paths with ` +
				`this exact shape, so an unidentified endpoint may be mailwoman scored against itself. Pass \`version\` ` +
				"on the arm to record what you believe is running there; the result will mark it caller-declared."
		)
	}

	return {
		engine,
		endpoint,
		version,
		version_source: read.version ? "endpoint" : "caller-declared",
		data_vintage: read.data_vintage,
		system_scope: null,
		interpolation_enabled: null,
		response_version: read.response_version,
		probe: { status_path: statusPath, status_http: statusHTTP, search_ok: true },
		warnings,
	}
}
