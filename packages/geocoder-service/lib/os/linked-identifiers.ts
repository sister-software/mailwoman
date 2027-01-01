// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Typed HTTP client for the OpenData Ordnance Survey `OS Linked Identifiers API`
 *   (`/search/links/v1/featureTypes/{featureType}/{id}`), modeled from public `docs.os.uk/os-apis` specifications.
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
 * Feature types supported by the Ordnance Survey `OS Linked Identifiers API`.
 *
 * @public
 */
export const OSLinkedFeatureType = {
	/**
	 * Basic Land and Property Unit, identified by `UPRN`.
	 */
	BLPU: "BLPU",
	/**
	 * Street feature, identified by `USRN`.
	 */
	Street: "Street",
	/**
	 * OS MasterMap TopographicArea building or land polygon, identified by `TOID`.
	 */
	TopographicArea: "TopographicArea",
	/**
	 * RoadLink network segment, identified by `TOID`.
	 */
	RoadLink: "RoadLink",
} as const

/**
 * Supported feature-type union for {@linkcode OSLinkedIdentifiersClient}.
 *
 * @public
 */
export type OSLinkedFeatureType = (typeof OSLinkedFeatureType)[keyof typeof OSLinkedFeatureType]

/**
 * One correlated identifier returned inside a correlation group.
 *
 * @public
 */
export interface OSCorrelatedIdentifier {
	identifier: string
	versionNumber: number | null
	versionDate: string | null
	confidence: string | null
}

/**
 * One correlation group linking a source feature to another OS feature type.
 *
 * @public
 */
export interface OSIdentifierCorrelation {
	correlationMethodIdentifier: string | null
	correlatedFeatureType: string
	correlatedIdentifierType: string
	correlatedIdentifiers: readonly OSCorrelatedIdentifier[]
}

/**
 * Parsed response from `GET /search/links/v1/featureTypes/{featureType}/{id}`.
 *
 * @public
 */
export interface OSLinkedIdentifiersResult {
	identifier: string
	identifierType: string
	featureType: string
	correlations: readonly OSIdentifierCorrelation[]
	/**
	 * Deduplicated `UPRN` values extracted from `correlations`.
	 */
	uprns: readonly string[]
	/**
	 * Deduplicated `USRN` values extracted from `correlations`.
	 */
	usrns: readonly string[]
	/**
	 * Deduplicated `TOID` values extracted from `correlations`.
	 */
	toids: readonly string[]
}

function appendUnique(target: string[], value: string): void {
	if (!target.includes(value)) {
		target.push(value)
	}
}

function parseCorrelatedIdentifiers(rawList: unknown, endpoint: string): OSCorrelatedIdentifier[] {
	if (rawList == null) return []

	if (!Array.isArray(rawList)) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS Linked Identifiers response from ${endpoint} returned a non-array correlatedIdentifiers field.`,
			endpoint,
		})
	}

	const parsed: OSCorrelatedIdentifier[] = []

	for (const entry of rawList) {
		if (!isPlainObject(entry)) {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS Linked Identifiers response from ${endpoint} contains a non-object correlated identifier.`,
				endpoint,
			})
		}

		const identifier = readOSStringField(entry, "identifier")

		if (!identifier) {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS Linked Identifiers entry from ${endpoint} is missing required identifier.`,
				endpoint,
			})
		}

		parsed.push({
			identifier,
			versionNumber: readOSNumberField(entry, "versionNumber"),
			versionDate: readOSStringField(entry, "versionDate"),
			confidence: readOSStringField(entry, "confidence"),
		})
	}

	return parsed
}

function parseLinkedIdentifiersResponse(payload: unknown, endpoint: string): OSLinkedIdentifiersResult {
	if (!isPlainObject(payload) || !isPlainObject(payload["linkedIdentifier"])) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS Linked Identifiers response from ${endpoint} is missing a valid linkedIdentifier object.`,
			endpoint,
		})
	}

	const root = payload["linkedIdentifier"]
	const identifier = readOSStringField(root, "identifier")
	const identifierType = readOSStringField(root, "identifierType")
	const featureType = readOSStringField(root, "featureType")

	if (!identifier || !identifierType || !featureType) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS Linked Identifiers response from ${endpoint} is missing identifier, identifierType, or featureType.`,
			endpoint,
		})
	}

	const rawCorrelations = root["correlations"]

	if (rawCorrelations != null && !Array.isArray(rawCorrelations)) {
		throw new OSAPIError({
			code: OSAPIErrorCode.InvalidResponse,
			message: `OS Linked Identifiers response from ${endpoint} returned a non-array correlations field.`,
			endpoint,
		})
	}

	const correlations: OSIdentifierCorrelation[] = []
	const uprns: string[] = []
	const usrns: string[] = []
	const toids: string[] = []

	for (const entry of rawCorrelations ?? []) {
		if (!isPlainObject(entry)) {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS Linked Identifiers response from ${endpoint} contains a non-object correlation entry.`,
				endpoint,
			})
		}

		const correlatedFeatureType = readOSStringField(entry, "correlatedFeatureType")
		const correlatedIdentifierType = readOSStringField(entry, "correlatedIdentifierType")

		if (!correlatedFeatureType || !correlatedIdentifierType) {
			throw new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `OS Linked Identifiers correlation from ${endpoint} is missing correlatedFeatureType or correlatedIdentifierType.`,
				endpoint,
			})
		}

		const correlatedIdentifiers = parseCorrelatedIdentifiers(entry["correlatedIdentifiers"], endpoint)

		correlations.push({
			correlationMethodIdentifier: readOSStringField(entry, "correlationMethodIdentifier"),
			correlatedFeatureType,
			correlatedIdentifierType,
			correlatedIdentifiers,
		})

		const upperType = correlatedIdentifierType.toUpperCase()

		for (const correlated of correlatedIdentifiers) {
			if (upperType === "UPRN") {
				appendUnique(uprns, correlated.identifier)
			} else if (upperType === "USRN") {
				appendUnique(usrns, correlated.identifier)
			} else if (upperType === "TOID") {
				appendUnique(toids, correlated.identifier)
			}
		}
	}

	return {
		identifier,
		identifierType,
		featureType,
		correlations,
		uprns,
		usrns,
		toids,
	}
}

/**
 * Typed HTTP client for the OpenData Ordnance Survey `OS Linked Identifiers API`.
 *
 * Bridges `UPRN`, `USRN`, and `TOID` identifiers across OS datasets and building footprints.
 *
 * @public
 */
export class OSLinkedIdentifiersClient extends APIClient<OSAPIClientConfig> {
	constructor(options: OSClientOptions) {
		super(buildOSAPIClientConfig("OS Linked Identifiers API", options))
	}

	/**
	 * Queries correlated identifiers for one OS feature type and identifier.
	 */
	public async lookup(
		featureType: OSLinkedFeatureType,
		identifier: string,
		options: OSRequestOptions = {}
	): Promise<OSLinkedIdentifiersResult> {
		const trimmedID = identifier.trim()

		if (!trimmedID) {
			throw new OSAPIError({
				code: OSAPIErrorCode.BadRequest,
				message: "OS Linked Identifiers lookup requires a non-empty identifier.",
				endpoint: `/search/links/v1/featureTypes/${featureType}`,
			})
		}

		const path = `/search/links/v1/featureTypes/${encodeURIComponent(featureType)}/${encodeURIComponent(trimmedID)}`
		const searchParams = new URLSearchParams()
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

			return parseLinkedIdentifiersResponse(response.data, path)
		} catch (error) {
			throw mapOSAPIClientError(error, `${this.config.baseURL}${path}`, options.signal)
		}
	}

	/**
	 * Looks up correlated `USRN` and `TOID` identifiers for a `BLPU` by `UPRN`.
	 */
	public async byUPRN(uprn: string, options: OSRequestOptions = {}): Promise<OSLinkedIdentifiersResult> {
		return this.lookup(OSLinkedFeatureType.BLPU, uprn, options)
	}
}

/**
 * Constructs an {@linkcode OSLinkedIdentifiersClient}.
 *
 * @public
 */
export function createOSLinkedIdentifiersClient(options: OSClientOptions): OSLinkedIdentifiersClient {
	return new OSLinkedIdentifiersClient(options)
}
