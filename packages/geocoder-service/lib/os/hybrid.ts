// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Local-first hybrid `GeocoderProvider` delegating GB queries to `OS Places API`
 *   while short-circuiting non-address abstentions and non-GB countries locally with zero HTTP requests.
 */

import { countriesDeclaredBy } from "@mailwoman/codex/country/sets"
import type { AuthoritativeAssertionMatch, GeocodeResult } from "@mailwoman/core/geocode"
import { QueryIntentCode } from "@mailwoman/core/pipeline"
import { type ClockLike, systemClock } from "@mailwoman/sdk/async/clock"
import { isoSeconds } from "@mailwoman/sdk/values/time"

import { OS_PLACES_ATTRIBUTION, OS_PLACES_LICENSE, OSAPIError, OSAPIErrorCode } from "#os/errors"
import type { OSLinkedIdentifiersClient } from "#os/linked-identifiers"
import { type OSPlaceRecord, type OSPlacesClient, OSPlacesDataset } from "#os/places"
import { type GeocodeAttempt, type GeocoderProvider, ProviderPlacement } from "#provider"

const DEFAULT_OS_COUNTRIES = countriesDeclaredBy("os-places-hybrid", ["GB"])
const DEFAULT_OS_COUNTRY = [...DEFAULT_OS_COUNTRIES][0]!

const DEFAULT_PROVIDER_ID = "os-places-hybrid"
const DEFAULT_MAX_RESULTS = 5
const OS_PLACES_PROVIDER_NAME = "OS Places API"

/**
 * Abstention marker kinds emitted by Mailwoman's local intent classifier.
 */
const ABSTENTION_INTENT_KINDS: ReadonlySet<string> = new Set(["poi_query", "poi_category", "near_me"])

/**
 * Fallback behavior when `OS Places API` fails with an authentication, rate-limit,
 * server, timeout, or network error.
 *
 * @public
 */
export const OSHybridFallbackPolicy = {
	/**
	 * Return the local Mailwoman `GeocodeResult` with `authoritative.status = "transport_error"`
	 * and `authoritative.error` recording the failure message.
	 */
	Local: "local",
	/**
	 * Propagate the typed {@linkcode OSAPIError} to the caller.
	 */
	Throw: "throw",
} as const

/**
 * Fallback policy union for {@linkcode OSHybridGeocoderProvider}.
 *
 * @public
 */
export type OSHybridFallbackPolicy = (typeof OSHybridFallbackPolicy)[keyof typeof OSHybridFallbackPolicy]

/**
 * Query accepted by {@linkcode OSHybridGeocoderProvider}.
 *
 * @public
 */
export interface OSHybridGeocodeQuery {
	/**
	 * Free-form address or place input.
	 */
	readonly input: string
	/**
	 * Optional ISO 3166-1 alpha-2 country hint (for example `"GB"`).
	 */
	readonly countryHint?: string | null
}

/**
 * Configuration for {@linkcode OSHybridGeocoderProvider} and {@linkcode createOSHybridGeocoderProvider}.
 *
 * @public
 */
export interface OSHybridGeocoderProviderOptions<Q extends OSHybridGeocodeQuery = OSHybridGeocodeQuery> {
	/**
	 * Mailwoman local geocoder provider executed first on every query.
	 */
	local: GeocoderProvider<Q, GeocodeResult>
	/**
	 * Configured `OS Places API` client used for delegated GB queries.
	 */
	placesClient: Pick<OSPlacesClient, "find" | "postcode">
	/**
	 * Optional OpenData `OS Linked Identifiers API` client used to enrich missing `USRN` and `TOID` values.
	 */
	linkedIdentifiersClient?: Pick<OSLinkedIdentifiersClient, "byUPRN"> | null
	/**
	 * Error policy for HTTP `401`, `403`, `429`, `5xx`, timeout, and network failures.
	 *
	 * Malformed JSON (`InvalidResponse`) and caller cancellations (`Aborted`) always throw.
	 *
	 * @defaultValue {@linkcode OSHybridFallbackPolicy.Throw}
	 */
	fallbackOnError?: OSHybridFallbackPolicy
	/**
	 * Look up missing `USRN` and `TOID` identifiers by `UPRN` via `OS Linked Identifiers API`.
	 *
	 * Applies only when `linkedIdentifiersClient` is configured.
	 *
	 * @defaultValue `false`
	 */
	enrichLinkedIdentifiers?: boolean
	/**
	 * Construct the `OS Places API` search string from Mailwoman's parsed address components.
	 *
	 * Omits noisy venue prefixes while preserving unit, house number, street, locality, and postcode.
	 *
	 * @defaultValue `false`
	 */
	useParsedAddressQuery?: boolean
	/**
	 * ISO 3166-1 alpha-2 country codes delegated to `OS Places API`.
	 *
	 * @defaultValue `["GB"]`
	 */
	countries?: readonly string[]
	/**
	 * Datasets requested from `OS Places API`.
	 *
	 * @defaultValue `["DPA", "LPI"]`
	 */
	dataset?: OSPlacesDataset | readonly OSPlacesDataset[]
	/**
	 * Maximum `OS Places API` candidates requested per query.
	 *
	 * @defaultValue `5`
	 */
	maxResults?: number
	/**
	 * Optional minimum `OS Places API` match score in `[0.1, 1.0]`.
	 */
	minMatch?: number
	/**
	 * Optional provider identifier reported by {@linkcode GeocoderProvider.id}.
	 *
	 * @defaultValue `"os-places-hybrid"`
	 */
	id?: string
	/**
	 * Optional clock for deterministic `retrieved_at` timestamps in tests.
	 */
	clock?: Pick<ClockLike, "now">
}

/**
 * UK postcode shape for fallback matching when a local provider omits a country code.
 */
const UK_POSTCODE_SHAPE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/iu

function normalizeCountryCode(code: string | null | undefined): string | null {
	if (typeof code !== "string") return null

	const trimmed = code.trim().toUpperCase()

	return trimmed.length ? trimmed : null
}

function isLocalAbstention(input: string, result: GeocodeResult): boolean {
	if (!input.trim().length) return true

	for (const marker of result.intent_markers) {
		if (
			marker.code === QueryIntentCode.NonAddressInput ||
			marker.code === QueryIntentCode.GridReferenceWithheld ||
			marker.code === "poi_category" ||
			ABSTENTION_INTENT_KINDS.has(marker.kind)
		) {
			return true
		}
	}

	const hasComponents = Object.keys(result.components).length > 0

	const hasAnySignal =
		result.lat != null ||
		result.lon != null ||
		hasComponents ||
		result.candidates.length > 0 ||
		result.countryCode != null ||
		result.postcode_country_scope != null ||
		result.postcode != null

	return !hasAnySignal
}

function resolveTargetCountry(
	query: OSHybridGeocodeQuery,
	localResult: GeocodeResult,
	delegatedCountries: ReadonlySet<string>
): string | null {
	const localCountry = normalizeCountryCode(localResult.countryCode)

	if (localCountry) return localCountry

	const postcodeCountry = normalizeCountryCode(localResult.postcode_country_scope)

	if (postcodeCountry) return postcodeCountry

	const hintedCountry = normalizeCountryCode(query.countryHint)

	if (hintedCountry) return hintedCountry

	if (
		localResult.postcode &&
		delegatedCountries.has(DEFAULT_OS_COUNTRY) &&
		UK_POSTCODE_SHAPE.test(localResult.postcode.trim())
	) {
		return DEFAULT_OS_COUNTRY
	}

	return null
}

function buildCleanedAddressQuery(localResult: GeocodeResult): string | null {
	const streetLine = [localResult.house_number, localResult.street].filter((part) => part && part.trim()).join(" ")

	const parts = [
		localResult.unit,
		streetLine || null,
		localResult.dependent_locality,
		localResult.locality,
		localResult.postcode,
	].filter((part): part is string => typeof part === "string" && part.trim().length > 0)

	return parts.length ? parts.join(", ") : null
}

function isPurePostcodeQuery(input: string, localResult: GeocodeResult): boolean {
	if (!localResult.postcode) return false

	if (localResult.street || localResult.house_number || localResult.venue || localResult.unit) return false

	const normalizeSpace = (text: string) => text.trim().toUpperCase().replaceAll(/\s+/gu, " ")

	return normalizeSpace(input) === normalizeSpace(localResult.postcode)
}

function buildExternalIDs(record: OSPlaceRecord): Record<string, string> {
	const externalIDs: Record<string, string> = { uprn: record.uprn }

	if (record.udprn) {
		externalIDs["udprn"] = record.udprn
	}

	if (record.usrn) {
		externalIDs["usrn"] = record.usrn
	}

	if (record.toid) {
		externalIDs["toid"] = record.toid
	}

	return externalIDs
}

function buildCanonicalFields(record: OSPlaceRecord): Record<string, string> {
	const fields: Record<string, string> = {
		ADDRESS: record.address,
		DATASET: record.dataset,
	}

	if (record.organisation) {
		fields["ORGANISATION"] = record.organisation
	}

	if (record.subBuilding) {
		fields["SUB_BUILDING"] = record.subBuilding
	}

	if (record.buildingName) {
		fields["BUILDING_NAME"] = record.buildingName
	}

	if (record.buildingNumber) {
		fields["BUILDING_NUMBER"] = record.buildingNumber
	}

	if (record.street) {
		fields["STREET"] = record.street
	}

	if (record.dependentLocality) {
		fields["DEPENDENT_LOCALITY"] = record.dependentLocality
	}

	if (record.locality) {
		fields["LOCALITY"] = record.locality
	}

	if (record.postcode) {
		fields["POSTCODE"] = record.postcode
	}

	if (record.classificationCode) {
		fields["CLASSIFICATION_CODE"] = record.classificationCode
	}

	return fields
}

function projectAuthoritativeMatch(
	record: OSPlaceRecord,
	overrideExternalIDs?: Readonly<Record<string, string>>
): AuthoritativeAssertionMatch {
	const objectIDs = overrideExternalIDs ? { ...overrideExternalIDs } : buildExternalIDs(record)

	return {
		provider_place_id: record.uprn,
		object_ids: objectIDs,
		canonical_fields: buildCanonicalFields(record),
		lat: record.lat,
		lon: record.lon,
		precision: record.dataset,
		match_status: record.matchDescription === "EXACT" || record.match === 1 ? "exact" : "approximate",
		provider_score: record.match,
	}
}

/**
 * Local-first hybrid `GeocoderProvider` that runs Mailwoman's local engine first,
 * short-circuits non-address abstentions and non-GB countries with zero remote HTTP calls,
 * and delegates GB queries to `OS Places API` with optional `OS Linked Identifiers API` enrichment.
 *
 * @public
 */
export class OSHybridGeocoderProvider<
	Q extends OSHybridGeocodeQuery = OSHybridGeocodeQuery,
> implements GeocoderProvider<Q, GeocodeResult> {
	public readonly id: string
	public readonly placement: ProviderPlacement = ProviderPlacement.Local

	readonly #local: GeocoderProvider<Q, GeocodeResult>
	readonly #placesClient: Pick<OSPlacesClient, "find" | "postcode">
	readonly #linkedIdentifiersClient: Pick<OSLinkedIdentifiersClient, "byUPRN"> | null
	readonly #fallbackOnError: OSHybridFallbackPolicy
	readonly #enrichLinkedIdentifiers: boolean
	readonly #useParsedAddressQuery: boolean
	readonly #delegatedCountries: ReadonlySet<string>
	readonly #dataset: OSPlacesDataset | readonly OSPlacesDataset[]
	readonly #maxResults: number
	readonly #minMatch: number | undefined
	readonly #clock: Pick<ClockLike, "now">

	constructor(options: OSHybridGeocoderProviderOptions<Q>) {
		this.id = options.id ?? DEFAULT_PROVIDER_ID
		this.#local = options.local
		this.#placesClient = options.placesClient
		this.#linkedIdentifiersClient = options.linkedIdentifiersClient ?? null
		this.#fallbackOnError = options.fallbackOnError ?? OSHybridFallbackPolicy.Throw
		this.#enrichLinkedIdentifiers = options.enrichLinkedIdentifiers ?? false
		this.#useParsedAddressQuery = options.useParsedAddressQuery ?? false

		this.#delegatedCountries = options.countries
			? new Set(
					options.countries.map((code) => normalizeCountryCode(code)).filter((code): code is string => code != null)
				)
			: DEFAULT_OS_COUNTRIES

		this.#dataset = options.dataset ?? [OSPlacesDataset.DPA, OSPlacesDataset.LPI]
		this.#maxResults = options.maxResults ?? DEFAULT_MAX_RESULTS
		this.#minMatch = options.minMatch
		this.#clock = options.clock ?? systemClock
	}

	/**
	 * Reports readiness from the underlying local Mailwoman provider.
	 */
	public isReady(): boolean {
		return this.#local.isReady()
	}

	/**
	 * Runs the local Mailwoman provider first, then delegates eligible GB queries to `OS Places API`.
	 */
	public async geocode(query: Q, attempt: GeocodeAttempt): Promise<GeocodeResult> {
		attempt.signal.throwIfAborted()

		const localResult = await this.#local.geocode(query, attempt)

		if (isLocalAbstention(query.input, localResult)) {
			return localResult
		}

		const targetCountry = resolveTargetCountry(query, localResult, this.#delegatedCountries)

		if (!targetCountry || !this.#delegatedCountries.has(targetCountry)) {
			return localResult
		}

		try {
			const response = isPurePostcodeQuery(query.input, localResult)
				? await this.#placesClient.postcode({
						postcode: localResult.postcode!,
						dataset: this.#dataset,
						maxResults: this.#maxResults,
						signal: attempt.signal,
					})
				: await this.#placesClient.find({
						query: (this.#useParsedAddressQuery ? buildCleanedAddressQuery(localResult) : null) ?? query.input.trim(),
						dataset: this.#dataset,
						maxResults: this.#maxResults,
						minMatch: this.#minMatch,
						signal: attempt.signal,
					})

			const retrievedAt = isoSeconds(new Date(this.#clock.now()))

			if (!response.results.length) {
				return {
					...localResult,
					authoritative: {
						provider: OS_PLACES_PROVIDER_NAME,
						status: "refused",
						matches: null,
						attribution: OS_PLACES_ATTRIBUTION,
						license: OS_PLACES_LICENSE,
						retrieved_at: retrievedAt,
						dataset_version: response.header.epoch,
						error: null,
					},
				}
			}

			const top = response.results[0]!
			const externalIDs = buildExternalIDs(top)

			if (
				this.#enrichLinkedIdentifiers &&
				this.#linkedIdentifiersClient != null &&
				(!externalIDs["usrn"] || !externalIDs["toid"])
			) {
				try {
					const linked = await this.#linkedIdentifiersClient.byUPRN(top.uprn, { signal: attempt.signal })

					if (!externalIDs["usrn"] && linked.usrns[0]) {
						externalIDs["usrn"] = linked.usrns[0]
					}

					if (!externalIDs["toid"] && linked.toids[0]) {
						externalIDs["toid"] = linked.toids[0]
					}
				} catch (enrichmentError) {
					if (attempt.signal.aborted) throw enrichmentError

					if (
						enrichmentError instanceof OSAPIError &&
						(enrichmentError.code === OSAPIErrorCode.InvalidResponse || enrichmentError.code === OSAPIErrorCode.Aborted)
					) {
						throw enrichmentError
					}

					if (this.#fallbackOnError === OSHybridFallbackPolicy.Throw) {
						throw enrichmentError
					}
				}
			}

			const locality = top.locality ?? localResult.locality
			const postcode = top.postcode ?? localResult.postcode

			return {
				...localResult,
				lat: top.lat,
				lon: top.lon,
				resolution_tier: "address_point",
				epistemic_status: "designated",
				house_number: top.buildingNumber ?? localResult.house_number,
				street: top.street ?? localResult.street,
				unit: top.subBuilding ?? localResult.unit,
				locality,
				dependent_locality: top.dependentLocality ?? localResult.dependent_locality,
				postcode,
				countryCode: targetCountry,
				rooftop: {
					localityNorm: locality ? locality.toLowerCase() : null,
					postcode,
					sourceRecordID: top.uprn,
					externalIDs,
				},
				coordinate_source: {
					source: `${OS_PLACES_PROVIDER_NAME} (${top.dataset})`,
					release: response.header.epoch,
				},
				authoritative: {
					provider: OS_PLACES_PROVIDER_NAME,
					status: response.results.length === 1 || top.match === 1 ? "matched" : "ambiguous",
					matches: response.results.map((record, index) =>
						projectAuthoritativeMatch(record, index === 0 ? externalIDs : undefined)
					),
					attribution: OS_PLACES_ATTRIBUTION,
					license: OS_PLACES_LICENSE,
					retrieved_at: retrievedAt,
					dataset_version: response.header.epoch,
					error: null,
				},
			}
		} catch (error) {
			if (attempt.signal.aborted) throw error

			if (
				error instanceof OSAPIError &&
				(error.code === OSAPIErrorCode.InvalidResponse || error.code === OSAPIErrorCode.Aborted)
			) {
				throw error
			}

			if (this.#fallbackOnError === OSHybridFallbackPolicy.Throw) {
				throw error
			}

			return {
				...localResult,
				authoritative: {
					provider: OS_PLACES_PROVIDER_NAME,
					status: "transport_error",
					matches: null,
					attribution: null,
					license: null,
					retrieved_at: isoSeconds(new Date(this.#clock.now())),
					dataset_version: null,
					error: error instanceof Error ? error.message : String(error),
				},
			}
		}
	}
}

/**
 * Constructs a local-first hybrid {@linkcode OSHybridGeocoderProvider}.
 *
 * @public
 */
export function createOSHybridGeocoderProvider<Q extends OSHybridGeocodeQuery = OSHybridGeocodeQuery>(
	options: OSHybridGeocoderProviderOptions<Q>
): OSHybridGeocoderProvider<Q> {
	return new OSHybridGeocoderProvider(options)
}
