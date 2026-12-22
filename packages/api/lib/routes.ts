// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Handlers for the native operations.
 *
 *   Each operation is defined in `#operations/*`.
 *   The OpenAPI document is emitted from those definitions, so there's no handwritten spec.
 */

import type { OpenAPIHono } from "@hono/zod-openapi"
import {
	attachOSMAttributionHeaders,
	createOSMEnumerationDetector,
	createOSMRateLimiter,
	geocoderUnavailableError,
	metricsSnapshot,
	OPENSTREETMAP_ATTRIBUTION,
	OSM_BATCH_EXCLUDED_ERROR,
	OSM_QUOTA_REMAINING_HEADER,
	OSM_RATE_LIMIT_REMAINING_HEADER,
	type OSMProtectionOptions,
	recordOSMEvent,
	recordTimed,
	resolveClientKey,
	resultHasCorrectionOSMSource,
	resultHasEntityOSMSource,
	resultHasPrimaryOSMSource,
	resultHasSecondaryOSMSource,
	resultOSMRelease,
	resultUsesOSMSource,
	withEngineStamp,
} from "@mailwoman/api-kit"
import { toHonoRoute } from "@mailwoman/api-kit/hono-operation"
import { toS42Elements } from "@mailwoman/codex/address/crosswalk"
import { formatAddress, type FormatAddressOptions } from "@mailwoman/codex/address/format"
import { canonicalKey } from "@mailwoman/codex/address/key"
import type { AddressScript } from "@mailwoman/codex/address/layouts"
import type { ComponentDict } from "@mailwoman/codex/address/render"
import {
	isPostalStandard,
	POSTAL_STANDARDS,
	standardizeComponents,
	type PostalStandard,
} from "@mailwoman/codex/address/standardize"
import type { ComponentTag } from "@mailwoman/codex/component"
import type { EngineStamp } from "@mailwoman/core/license"
import { OutcomeRequestError } from "@mailwoman/core/resolver/outcome"
import { assertOSMStandardizationAccepted, OSMStandardizationRefusedError } from "@mailwoman/license/refusals"

import type { MailwomanAPIEngine, ReverseInit } from "#engine"
import { MAX_REVERSE_LAYERS, MAX_REVERSE_LIMIT } from "#input-limits"
import { FormatAddressOperation } from "#operations/format-address"
import { GeocodeAddressOperation } from "#operations/geocode/address"
import { GeocodeBatchOperation } from "#operations/geocode/batch"
import { ParseAddressOperation } from "#operations/parse/address"
import { ParseAddressQueryOperation } from "#operations/parse/address/query"
import { ParseBatchOperation, type ParseBatchResponse, type ParseBatchRow } from "#operations/parse/batch"
import { ReloadDataOperation } from "#operations/reload-data"
import { ResolveTreeOperation } from "#operations/resolve-tree"
import { RetrieveHealthOperation } from "#operations/retrieve/health"
import { RetrieveMetricsOperation } from "#operations/retrieve/metrics"
import { ReverseGeocodeOperation } from "#operations/reverse/point"
import { ReverseGeocodeQueryOperation } from "#operations/reverse/query"
import { type EngineStandardizeResponse, StandardizeAddressOperation } from "#operations/standardize-address"
import { reportSupport } from "#support"

/**
 * Default `POST /batch` and `POST /parse/batch` row cap when
 * {@link RegisterMailwomanAPIRoutesOptions.batchMax} is omitted.
 *
 * The standalone-engine default: `mailwoman serve` always passes the env-derived value explicitly.
 */
export const DEFAULT_BATCH_MAX = 500

const MIN_LATITUDE = -90
const MAX_LATITUDE = 90
const MIN_LONGITUDE = -180
const MAX_LONGITUDE = 180

const REVERSE_UNAVAILABLE_DETAIL =
	"/reverse requires an admin database with place_bbox (admin-global-priority.db or MAILWOMAN_WOF_ADMIN_DB)"

const startedAt = Date.now()

/**
 * Options for {@link registerMailwomanAPIRoutes}.
 */
export interface RegisterMailwomanAPIRoutesOptions {
	batchMax?: number

	/**
	 * Attached as `engine` to every native success body.
	 * Absent adds no field.
	 */
	engine?: EngineStamp

	/**
	 * Per-key rate limit, daily quota, batch exclusion, and enumeration detection
	 * for OpenStreetMap-sourced results.
	 */
	osmProtection?: OSMProtectionOptions

	/**
	 * Optional `MAILWOMAN_DATA_POLICY` expression enforced at the HTTP boundary for
	 * `allow_osm_standardization: true` requests.
	 */
	dataPolicy?: string | null
}

/**
 * `components` accepts `string | string[]` per key on the wire, but `formatAddress`
 * and `canonicalKey` take a single string per `ComponentTag`; multi-span values collapse
 * to their first span because the formatter template owns joining semantics.
 */
function toComponentDict(components: Record<string, string | string[]>): ComponentDict {
	const out: ComponentDict = {}

	for (const [key, value] of Object.entries(components)) {
		const first = Array.isArray(value) ? value[0] : value

		if (first) {
			out[key as ComponentTag] = first
		}
	}

	return out
}

function parseFiniteQueryCoordinate(raw: string | undefined): number | null {
	if (raw == null || !raw.trim()) return null
	const parsed = Number(raw)

	return Number.isFinite(parsed) ? parsed : null
}

function parseQueryLayers(rawValues: readonly string[] | undefined): string[] | undefined {
	if (!rawValues?.length) return undefined

	const layers = rawValues
		.flatMap((value) => value.split(","))
		.map((part) => part.trim())
		.filter((part) => part.length > 0)

	return layers.length ? layers : undefined
}

function parseQueryLimit(raw: string | undefined): { ok: true; value: number | undefined } | { ok: false } {
	if (raw == null || !raw.trim()) return { ok: true, value: undefined }
	const trimmed = raw.trim()

	if (!/^\d+$/u.test(trimmed)) return { ok: false }
	const parsed = Number(trimmed)

	if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_REVERSE_LIMIT) return { ok: false }

	return { ok: true, value: parsed }
}

/**
 * Register the native API routes + `/health` + `/metrics` against an injected engine.
 */
export function registerMailwomanAPIRoutes(
	app: OpenAPIHono,
	engine: MailwomanAPIEngine,
	options: RegisterMailwomanAPIRoutesOptions = {}
): void {
	const batchMax = options.batchMax ?? DEFAULT_BATCH_MAX
	const stamp = options.engine
	const osmProtection = options.osmProtection

	const osmRateLimiter = osmProtection?.rateLimit === false ? null : createOSMRateLimiter(osmProtection?.rateLimit)

	const osmEnumerationDetector =
		osmProtection?.enumeration === false ? null : createOSMEnumerationDetector(osmProtection?.enumeration)

	const excludeOSMFromBatch = osmProtection?.excludeFromBatch !== false
	const clientKeyOf = osmProtection?.clientKey ?? resolveClientKey
	const dataPolicy = options.dataPolicy ?? null

	app.openapi(toHonoRoute(ParseAddressQueryOperation), async (c) => {
		if (!engine.parse) return c.json({ error: "parse not implemented", detail: null }, 501)

		const query = c.req.valid("query")
		const address = query.address?.trim()

		if (!address) return c.json({ error: "address is required", detail: null }, 400)
		const response = await engine.parse(address, { debug: query.debug === "true", inputMode: query.input_mode })

		return c.json(withEngineStamp(response, stamp), 200)
	})

	app.openapi(
		toHonoRoute(ParseAddressOperation),
		async (c) => {
			if (!engine.parse) {
				return c.json({ error: "parse not implemented", detail: null }, 501)
			}

			const { address, debug, input_mode } = c.req.valid("json")
			const trimmed = address.trim()

			if (!trimmed) {
				return c.json({ error: "address is required", detail: null }, 400)
			}

			const response = await engine.parse(trimmed, { debug, inputMode: input_mode })

			return c.json(withEngineStamp(response, stamp), 200)
		},
		(result, c) => {
			if (!result.success) return c.json({ error: "address is required", detail: null }, 400)

			return undefined
		}
	)

	app.openapi(
		toHonoRoute(ParseBatchOperation),
		async (c) => {
			const { addresses, debug, input_mode } = c.req.valid("json")

			if (!addresses.length) return c.json(withEngineStamp({ results: [] }, stamp), 200)

			if (addresses.length > batchMax) {
				return c.json({ error: `batch too large: ${addresses.length} > ${batchMax}`, detail: null }, 413)
			}

			if (!engine.parseBatch && !engine.parse) {
				return c.json({ error: "parse not implemented", detail: null }, 501)
			}

			const t0 = performance.now()

			try {
				let response: ParseBatchResponse

				if (engine.parseBatch) {
					response = await engine.parseBatch(addresses, { debug, inputMode: input_mode })
				} else {
					const results: ParseBatchRow[] = []

					for (const address of addresses) {
						const input = address.trim()

						if (!input) {
							results.push({ input, error: "address is required" })

							continue
						}

						try {
							results.push(await engine.parse!(input, { debug, inputMode: input_mode }))
						} catch (error) {
							results.push({ input, error: error instanceof Error ? error.message : String(error) })
						}
					}

					response = { results }
				}

				recordTimed(performance.now() - t0, "parse_batch")

				return c.json(withEngineStamp(response, stamp), 200)
			} catch (error) {
				recordTimed(performance.now() - t0, "error")
				throw error
			}
		},
		(result, c) => {
			if (!result.success) return c.json({ error: "body must be { addresses: string[] }", detail: null }, 400)

			return undefined
		}
	)

	app.openapi(
		toHonoRoute(GeocodeAddressOperation),
		async (c) => {
			if (!engine.geocode) {
				return geocoderUnavailableError(c)
			}

			const {
				address,
				input_mode,
				bias,
				parent,
				include_tree,
				outcome_hint,
				outcome_filter,
				include_positions,
				position_preference,
				profile,
				allow_osm_standardization,
				include_standardized,
				postal_standard,
			} = c.req.valid("json")

			const trimmed = address.trim()

			if (!trimmed) return c.json({ error: "address is required", detail: null }, 400)

			if (allow_osm_standardization && dataPolicy != null) {
				try {
					assertOSMStandardizationAccepted(true, dataPolicy)
				} catch (error) {
					if (error instanceof OSMStandardizationRefusedError) {
						return c.json({ error: "osm_standardization_refused", detail: error.message }, 403)
					}

					throw error
				}
			}

			const t0 = performance.now()

			return engine
				.geocode(trimmed, {
					inputMode: input_mode,
					bias,
					parent,
					includeTree: include_tree,
					...(outcome_hint != null ? { outcomeHint: outcome_hint } : {}),
					...(outcome_filter ? { outcomeFilter: outcome_filter } : {}),
					...(include_positions ? { includePositions: true } : {}),
					...(position_preference ? { positionPreference: position_preference } : {}),
					...(profile !== "functional" ? { profile } : {}),
					...(allow_osm_standardization ? { allowOSMStandardization: true } : {}),
					...(include_standardized ? { includeStandardized: true } : {}),
					...(postal_standard ? { postalStandard: postal_standard } : {}),
					signal: c.req.raw.signal,
				})
				.then((result) => {
					const usesOSM = resultUsesOSMSource(result)

					if (usesOSM) {
						const clientKey = clientKeyOf(c)

						if (osmRateLimiter) {
							const decision = osmRateLimiter.consume(clientKey)

							c.header(OSM_RATE_LIMIT_REMAINING_HEADER, String(decision.windowRemaining))
							c.header(OSM_QUOTA_REMAINING_HEADER, String(decision.dayRemaining))

							if (!decision.allowed) {
								recordTimed(performance.now() - t0, "osm_rate_limited")
								recordOSMEvent(decision.reason === "daily_quota" ? "quota_exceeded" : "rate_limited")
								c.header("Retry-After", String(decision.retryAfterSeconds))

								const errorCode =
									decision.reason === "daily_quota" ? "osm daily quota exceeded" : "osm rate limit exceeded"

								const detail =
									decision.reason === "daily_quota"
										? "per-key daily quota for OpenStreetMap-sourced results exceeded; bulk users can build a local database with @mailwoman/osm"
										: "per-key rate limit for OpenStreetMap-sourced results exceeded; retry after the Retry-After interval"

								return c.json({ error: errorCode, detail }, 429)
							}
						}

						if (osmEnumerationDetector) {
							const enumeration = osmEnumerationDetector.observe(clientKey, result)

							if (enumeration.flagged) {
								recordOSMEvent("enumeration_flagged")
							}
						}

						attachOSMAttributionHeaders(c, resultOSMRelease(result))
						recordOSMEvent("served")
					}

					recordTimed(performance.now() - t0, result.resolution_tier)

					const response = {
						...result,
						support: reportSupport(trimmed, result.countryCode),
						...(usesOSM ? { attribution: OPENSTREETMAP_ATTRIBUTION } : {}),
					}

					return c.json(withEngineStamp(response, stamp), 200)
				})
				.catch((error) => {
					recordTimed(performance.now() - t0, "error")

					// A refused outcome request is the caller's error.
					if (error instanceof OutcomeRequestError) {
						return c.json({ error: error.code, detail: error.message }, 400)
					}

					if (error instanceof OSMStandardizationRefusedError) {
						return c.json({ error: "osm_standardization_refused", detail: error.message }, 403)
					}

					throw error
				})
		},
		(result, c) => {
			if (!result.success) {
				return c.json({ error: "address is required", detail: null }, 400)
			}

			return undefined
		}
	)

	app.openapi(
		toHonoRoute(StandardizeAddressOperation),
		async (c) => {
			if (!engine.standardize && !engine.geocode) {
				return geocoderUnavailableError(c)
			}

			const {
				address,
				components: rawComponents,
				country: rawCountry,
				postal_standard,
				input_mode,
				allow_osm_standardization,
			} = c.req.valid("json")

			const trimmedAddress = address?.trim() ?? ""
			const dict = rawComponents ? toComponentDict(rawComponents) : undefined
			const hasComponents = Boolean(dict && Object.keys(dict).length > 0)

			if (!trimmedAddress && !hasComponents) {
				return c.json({ error: "either address or non-empty components is required", detail: null }, 400)
			}

			if (allow_osm_standardization && dataPolicy != null) {
				try {
					assertOSMStandardizationAccepted(true, dataPolicy)
				} catch (error) {
					if (error instanceof OSMStandardizationRefusedError) {
						return c.json({ error: "osm_standardization_refused", detail: error.message }, 403)
					}

					throw error
				}
			}

			const countryHint = rawCountry?.trim().toUpperCase() || undefined
			const t0 = performance.now()

			try {
				let response: EngineStandardizeResponse

				if (engine.standardize) {
					response = await engine.standardize(
						{
							...(trimmedAddress ? { address: trimmedAddress } : {}),
							...(hasComponents ? { components: dict } : {}),
							...(countryHint ? { country: countryHint } : {}),
						},
						{
							inputMode: input_mode,
							postalStandard: postal_standard,
							allowOSMStandardization: allow_osm_standardization,
							signal: c.req.raw.signal,
						}
					)
				} else {
					const renderedInput =
						trimmedAddress ||
						(countryHint ? formatAddress(dict!, countryHint, { singleLine: false }).trim() : "") ||
						Object.values(dict!).join(" ")

					const geocoded = await engine.geocode!(renderedInput, {
						inputMode: input_mode,
						bias: [],
						parent: null,
						includeTree: false,
						includeStandardized: true,
						postalStandard: postal_standard,
						allowOSMStandardization: allow_osm_standardization,
						excludeOSMSources: !allow_osm_standardization,
						signal: c.req.raw.signal,
					})

					if (geocoded.standardized) {
						response = {
							...geocoded.standardized,
							input: renderedInput,
							parsed_components: geocoded.components,
							countryCode: geocoded.countryCode,
							lat: geocoded.lat,
							lon: geocoded.lon,
							resolution_tier: geocoded.resolution_tier,
							epistemic_status: geocoded.epistemic_status,
						}
					} else {
						const fallbackCountry = geocoded.countryCode ?? countryHint ?? ""
						const fallbackDict = hasComponents ? dict! : toComponentDict(geocoded.components as Record<string, string>)
						const std = standardizeComponents(fallbackDict, fallbackCountry, { standard: postal_standard })

						const stdSingle = standardizeComponents(fallbackDict, fallbackCountry, {
							standard: postal_standard,
							singleLine: true,
						})

						const provenance = Object.fromEntries(
							Object.keys(std.components).map((tag) => [
								tag,
								std.changes.some((change) => change.field === tag) ? ("formatted" as const) : ("input" as const),
							])
						)

						const componentMatchGrades = Object.fromEntries(
							Object.keys(std.components).map((tag) => [tag, "unmatched" as const])
						)

						response = {
							action: "ABSTAIN",
							basis: "input_only",
							components: std.components,
							formatted: std.formatted,
							single_line: stdSingle.formatted,
							lines: [...std.lines],
							standard: std.resolvedStandard,
							field_provenance: provenance,
							componentMatchGrades,
							corrections: [],
							formatting_changes: std.changes.map((change) => ({
								field: change.field,
								from: change.before,
								to: change.after,
								reason: change.reason,
							})),
							issues: std.issues.map((issue) => ({ ...issue })),
							source_text_disagreement: false,
							record_source: null,
							input: renderedInput,
							parsed_components: geocoded.components,
							countryCode: geocoded.countryCode,
							lat: geocoded.lat,
							lon: geocoded.lon,
							resolution_tier: geocoded.resolution_tier,
							epistemic_status: geocoded.epistemic_status,
						}
					}
				}

				// Defense-in-depth: never leak OSM-derived corrections or record sources when disallowed.
				if (!allow_osm_standardization && resultHasCorrectionOSMSource({ standardized: response })) {
					const fallbackCountry = response.countryCode ?? countryHint ?? ""

					const fallbackDict = hasComponents
						? dict!
						: toComponentDict(response.parsed_components as Record<string, string>)

					const std = standardizeComponents(fallbackDict, fallbackCountry, { standard: postal_standard })

					const stdSingle = standardizeComponents(fallbackDict, fallbackCountry, {
						standard: postal_standard,
						singleLine: true,
					})

					const { suggestions: rawSuggestions, ...baseResponse } = response

					const safeSuggestions = rawSuggestions?.filter(
						(entry) =>
							!resultHasCorrectionOSMSource({
								standardized: { record_source: { source: entry.source ?? null } },
							})
					)

					const safeComponentMatchGrades = Object.fromEntries(
						Object.keys(std.components).map((tag) => [tag, "unmatched" as const])
					)

					response = {
						...baseResponse,
						action: "ABSTAIN",
						basis: "input_only",
						components: std.components,
						formatted: std.formatted,
						single_line: stdSingle.formatted,
						lines: [...std.lines],
						standard: std.resolvedStandard,
						componentMatchGrades: safeComponentMatchGrades,
						corrections: [],
						formatting_changes: std.changes.map((change) => ({
							field: change.field,
							from: change.before,
							to: change.after,
							reason: change.reason,
						})),
						issues: [
							...std.issues.map((issue) => ({ ...issue })),
							{
								code: "osm_standardization_disallowed",
								message:
									"Backing record is sourced from OpenStreetMap (ODbL-1.0); set allow_osm_standardization: true to enable OSM-assisted standardization.",
							},
						],
						source_text_disagreement: false,
						record_source: null,
						...(safeSuggestions?.length ? { suggestions: safeSuggestions } : {}),
					}
				}

				const usesOSM = resultUsesOSMSource({ standardized: response })

				if (usesOSM) {
					const clientKey = clientKeyOf(c)

					if (osmRateLimiter) {
						const decision = osmRateLimiter.consume(clientKey)

						c.header(OSM_RATE_LIMIT_REMAINING_HEADER, String(decision.windowRemaining))
						c.header(OSM_QUOTA_REMAINING_HEADER, String(decision.dayRemaining))

						if (!decision.allowed) {
							recordTimed(performance.now() - t0, "osm_rate_limited")
							recordOSMEvent(decision.reason === "daily_quota" ? "quota_exceeded" : "rate_limited")
							c.header("Retry-After", String(decision.retryAfterSeconds))

							const errorCode =
								decision.reason === "daily_quota" ? "osm daily quota exceeded" : "osm rate limit exceeded"

							const detail =
								decision.reason === "daily_quota"
									? "per-key daily quota for OpenStreetMap-sourced results exceeded; bulk users can build a local database with @mailwoman/osm"
									: "per-key rate limit for OpenStreetMap-sourced results exceeded; retry after the Retry-After interval"

							return c.json({ error: errorCode, detail }, 429)
						}
					}

					if (osmEnumerationDetector) {
						const enumeration = osmEnumerationDetector.observe(clientKey, {
							countryCode: response.countryCode,
							components: response.parsed_components,
						})

						if (enumeration.flagged) {
							recordOSMEvent("enumeration_flagged")
						}
					}

					attachOSMAttributionHeaders(c, response.record_source?.release ?? null)
					recordOSMEvent("served")
				}

				recordTimed(performance.now() - t0, response.resolution_tier ?? "standardize")

				const body = {
					...response,
					...(usesOSM ? { attribution: OPENSTREETMAP_ATTRIBUTION } : {}),
				}

				return c.json(withEngineStamp(body, stamp), 200)
			} catch (error) {
				recordTimed(performance.now() - t0, "error")

				if (error instanceof OSMStandardizationRefusedError) {
					return c.json({ error: "osm_standardization_refused", detail: error.message }, 403)
				}

				throw error
			}
		},
		(result, c) => {
			if (!result.success) {
				return c.json({ error: "either address or non-empty components is required", detail: null }, 400)
			}

			return undefined
		}
	)

	app.openapi(
		toHonoRoute(GeocodeBatchOperation),
		async (c) => {
			const { addresses, input_mode } = c.req.valid("json")

			if (!addresses.length) return c.json(withEngineStamp({ results: [] }, stamp), 200)

			if (addresses.length > batchMax) {
				return c.json({ error: `batch too large: ${addresses.length} > ${batchMax}`, detail: null }, 413)
			}

			if (!engine.batch) {
				return geocoderUnavailableError(c)
			}

			const t0 = performance.now()

			try {
				const batch = await engine.batch(addresses, {
					inputMode: input_mode,
					excludeOSMSources: excludeOSMFromBatch,
					...(excludeOSMFromBatch ? { allowOSMStandardization: false } : {}),
				})

				recordTimed(performance.now() - t0, "batch")

				let servedOSM = false
				let servedOSMRelease: string | null = null

				const results = batch.results.map((row) => {
					if ("error" in row) return row

					if (excludeOSMFromBatch) {
						if (resultHasPrimaryOSMSource(row) || resultHasEntityOSMSource(row) || resultHasCorrectionOSMSource(row)) {
							recordOSMEvent("batch_excluded")

							return { input: row.input, error: OSM_BATCH_EXCLUDED_ERROR }
						}

						if (resultHasSecondaryOSMSource(row)) {
							recordOSMEvent("batch_excluded")
							const { corroboration: _corroboration, ...withoutCorroboration } = row

							return {
								...withoutCorroboration,
								support: reportSupport(row.input, row.countryCode),
							}
						}
					}

					const rowUsesOSM = resultUsesOSMSource(row)

					if (rowUsesOSM) {
						servedOSM = true
						servedOSMRelease ??= resultOSMRelease(row)
						recordOSMEvent("served")
					}

					return {
						...row,
						support: reportSupport(row.input, row.countryCode),
						...(rowUsesOSM ? { attribution: OPENSTREETMAP_ATTRIBUTION } : {}),
					}
				})

				if (servedOSM) {
					attachOSMAttributionHeaders(c, servedOSMRelease)
				}

				const response = { results }

				return c.json(withEngineStamp(response, stamp), 200)
			} catch (error) {
				recordTimed(performance.now() - t0, "error")
				throw error
			}
		},
		(result, c) => {
			if (!result.success) return c.json({ error: "body must be { addresses: string[] }", detail: null }, 400)

			return undefined
		}
	)

	app.openapi(toHonoRoute(ReverseGeocodeQueryOperation), async (c) => {
		const query = c.req.valid("query")
		const lat = parseFiniteQueryCoordinate(query.lat)
		const lon = parseFiniteQueryCoordinate(query.lon)

		if (lat === null || lon === null) {
			return c.json({ error: "lat and lon are required", detail: "lat and lon must be finite WGS-84 numbers" }, 400)
		}

		if (lat < MIN_LATITUDE || lat > MAX_LATITUDE || lon < MIN_LONGITUDE || lon > MAX_LONGITUDE) {
			return c.json({ error: "lat must be in [-90, 90] and lon in [-180, 180]", detail: null }, 400)
		}

		const layers = parseQueryLayers(query.layers != null ? [query.layers] : undefined)

		if (layers && layers.length > MAX_REVERSE_LAYERS) {
			return c.json(
				{ error: "too many layers", detail: `layers may contain at most ${MAX_REVERSE_LAYERS} entries` },
				400
			)
		}

		const parsedLimit = parseQueryLimit(query.limit)

		if (!parsedLimit.ok) {
			return c.json(
				{ error: "invalid limit", detail: `limit must be an integer between 1 and ${MAX_REVERSE_LIMIT}` },
				400
			)
		}

		if (!engine.reverse) {
			return c.json({ error: "reverse geocoder not available", detail: REVERSE_UNAVAILABLE_DETAIL }, 503)
		}

		const init: ReverseInit = {
			...(layers ? { layers } : {}),
			...(parsedLimit.value != null ? { limit: parsedLimit.value } : {}),
		}

		const t0 = performance.now()

		try {
			const response = await engine.reverse(lat, lon, init)

			recordTimed(performance.now() - t0, "reverse")

			return c.json(withEngineStamp(response, stamp), 200)
		} catch (error) {
			recordTimed(performance.now() - t0, "error")
			throw error
		}
	})

	app.openapi(toHonoRoute(ReverseGeocodeOperation), async (c) => {
		const { lat, lon, layers, limit } = c.req.valid("json")

		if (!engine.reverse) {
			return c.json({ error: "reverse geocoder not available", detail: REVERSE_UNAVAILABLE_DETAIL }, 503)
		}

		const init: ReverseInit = {
			...(layers?.length ? { layers } : {}),
			...(limit != null ? { limit } : {}),
		}

		const t0 = performance.now()

		try {
			const response = await engine.reverse(lat, lon, init)

			recordTimed(performance.now() - t0, "reverse")

			return c.json(withEngineStamp(response, stamp), 200)
		} catch (error) {
			recordTimed(performance.now() - t0, "error")
			throw error
		}
	})

	app.openapi(
		toHonoRoute(ResolveTreeOperation),
		async (c) => {
			if (!engine.resolveTree) {
				return geocoderUnavailableError(c, "resolver")
			}

			const { tree, opts } = c.req.valid("json")

			const response = await engine.resolveTree(tree, opts)

			return c.json(withEngineStamp(response, stamp), 200)
		},
		(result, c) => {
			if (!result.success) return c.json({ error: "body must be { tree: AddressTree, opts? }", detail: null }, 400)

			return undefined
		}
	)

	app.openapi(toHonoRoute(ReloadDataOperation), async (c) => {
		if (!engine.reload) {
			return geocoderUnavailableError(c)
		}

		return c.json(await engine.reload(), 200)
	})

	app.openapi(toHonoRoute(FormatAddressOperation), (c) => {
		const {
			components,
			country,
			standard: bodyStandard,
			includeS42Elements: bodyIncludeS42,
			options: formatOptions,
		} = c.req.valid("json")

		const optionStandard = formatOptions["standard"]

		if (optionStandard != null && !isPostalStandard(optionStandard)) {
			return c.json(
				{
					error: "invalid postal standard",
					detail: `standard must be one of: ${POSTAL_STANDARDS.join(", ")}`,
				},
				400
			)
		}

		const standard: PostalStandard | undefined = bodyStandard ?? optionStandard ?? undefined
		const optionIncludeS42 = formatOptions["includeS42Elements"]

		const includeS42Elements = bodyIncludeS42 ?? (typeof optionIncludeS42 === "boolean" ? optionIncludeS42 : undefined)

		const dict = toComponentDict(components)
		const key = canonicalKey(dict)

		if (standard) {
			const script =
				formatOptions["script"] === "local" || formatOptions["script"] === "latin"
					? (formatOptions["script"] as AddressScript)
					: undefined

			const standardized = standardizeComponents(dict, country, {
				standard,
				...(script ? { script } : {}),
				...(typeof formatOptions["singleLine"] === "boolean" ? { singleLine: formatOptions["singleLine"] } : {}),
				...(typeof formatOptions["separator"] === "string" ? { separator: formatOptions["separator"] } : {}),
				...(includeS42Elements != null ? { includeS42Elements } : {}),
			})

			return c.json(
				withEngineStamp(
					{
						formatted: standardized.formatted,
						canonicalKey: key,
						lines: [...standardized.lines],
						standard: standardized.resolvedStandard,
						issues: [...standardized.issues],
						...(standardized.s42Elements ? { s42Elements: standardized.s42Elements } : {}),
					},
					stamp
				),
				200
			)
		}

		const opts = formatOptions as FormatAddressOptions
		const formatted = formatAddress(dict, country, opts)

		const envelope =
			opts.singleLine || opts.separator
				? formatAddress(dict, country, { ...opts, singleLine: false, separator: undefined })
				: formatted

		// oxlint-disable-next-line mailwoman/prefer-spliterator -- one rendered postal envelope has at most ~10 lines
		const lines = envelope ? envelope.split("\n").filter((line) => line.length > 0) : []

		return c.json(
			withEngineStamp(
				{
					formatted,
					canonicalKey: key,
					lines,
					...(includeS42Elements ? { s42Elements: toS42Elements(dict, { country }) } : {}),
				},
				stamp
			),
			200
		)
	})

	app.openapi(toHonoRoute(RetrieveHealthOperation), async (c) => {
		const uptimeSeconds = Math.round((Date.now() - startedAt) / 1000)

		return c.json({ status: "ok" as const, uptime_s: uptimeSeconds, ...(await engine.health?.()) }, 200)
	})

	app.openapi(toHonoRoute(RetrieveMetricsOperation), (c) => c.json(metricsSnapshot(), 200))
}
