// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Dual-source probing and cross-source corroboration assembly across resolver tiers.
 *
 *   When corroboration is enabled or `sourceOrder` is an `osm-first` mode, the wrappers
 *   probe both the permissive source and OpenStreetMap for the same query key.
 *   They pick the winning coordinate per `sourceOrder` and record a {@link SourceCorroboration} entry.
 */

import {
	CORROBORATION_AGREEMENT_THRESHOLD_M,
	CORROBORATION_STATUS,
	type CoordinateSource,
	type CorroborationEndpoint,
	type GeocodeResult,
	type SourceCorroboration,
} from "@mailwoman/core/geocode"
import {
	type AddressPointHit,
	type AddressPointLookup,
	type DefaultCountry,
	hardCountryOf,
	type InterpolatedPointHit,
	type InterpolationLookup,
	type RegionDatabases,
	type ResolveOpts,
	type StreetCentroidHit,
	type StreetCentroidLookup,
	type StreetCrossingHit,
} from "@mailwoman/core/resolver"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { isOSMFirstOrder, type SourceOrder, usesDesignatedRegisterPrecedence } from "#geocode/options/source-order"
import type { GeocodeSwitches } from "#geocode/options/switches"
import { epistemicStatusFor } from "#geocode/result/epistemic-status"
import { interpCalibrationForRegion, type InterpCalibrationTable } from "#street/interp-calibration"

type AddressPointHitWithBasis = AddressPointHit & { basis?: string }

/**
 * Whether dual-source probing and corroboration reporting are active for the given switches.
 *
 * Returns `false` under `"registers-first"` with `corroborateSources: false`.
 * That keeps zero extra database reads on the default path.
 */
export function isCorroborationEnabled(switches: Pick<GeocodeSwitches, "sourceOrder" | "corroborateSources">): boolean {
	return switches.corroborateSources || isOSMFirstOrder(switches.sourceOrder)
}

/**
 * Key tying a recorded {@link SourceCorroboration} to the coordinate and source stamp that won.
 */
function corroborationKey(lat: number, lon: number, source: string | null | undefined): string {
	return `${lat},${lon},${source ?? ""}`
}

function coordinateSourceFromHit(hit: {
	source: string
	release: string
	sourceSnapshotDate?: string | null
}): CoordinateSource | null {
	if (!hit.source) return null

	return {
		source: hit.source,
		release: hit.release || null,
		...(hit.sourceSnapshotDate ? { source_snapshot_date: hit.sourceSnapshotDate } : {}),
	}
}

function addressEndpointFor(hit: AddressPointHitWithBasis): CorroborationEndpoint {
	return {
		source: coordinateSourceFromHit(hit),
		epistemic_status: epistemicStatusFor("address_point", hit.lat, hit.basis),
		lat: hit.lat,
		lon: hit.lon,
	}
}

function streetEndpointFor(hit: StreetCentroidHit): CorroborationEndpoint {
	return {
		source: coordinateSourceFromHit(hit),
		epistemic_status: epistemicStatusFor("street", hit.lat),
		lat: hit.lat,
		lon: hit.lon,
	}
}

function crossingEndpointFor(hit: StreetCrossingHit): CorroborationEndpoint {
	return {
		source: coordinateSourceFromHit(hit),
		epistemic_status: epistemicStatusFor("intersection", hit.lat),
		lat: hit.lat,
		lon: hit.lon,
	}
}

function interpolationEndpointFor(hit: InterpolatedPointHit): CorroborationEndpoint {
	return {
		source: coordinateSourceFromHit(hit),
		epistemic_status: epistemicStatusFor("interpolated", hit.lat),
		lat: hit.lat,
		lon: hit.lon,
	}
}

function metersBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
	return Math.round(haversine(a.lat, a.lon, b.lat, b.lon) * 1000 * 100) / 100
}

/**
 * Builds one {@link SourceCorroboration} record from a permissive register endpoint
 * and an OpenStreetMap endpoint.
 *
 * Returns `null` when both endpoints are absent.
 */
function buildSourceCorroboration(options: {
	registerEndpoint: CorroborationEndpoint | null
	osmEndpoint: CorroborationEndpoint | null
	registerWins: boolean
	agreementThresholdM?: number
}): SourceCorroboration | null {
	const {
		registerEndpoint,
		osmEndpoint,
		registerWins,
		agreementThresholdM = CORROBORATION_AGREEMENT_THRESHOLD_M,
	} = options

	if (!registerEndpoint && !osmEndpoint) return null

	if (registerEndpoint && !osmEndpoint) {
		return {
			status: CORROBORATION_STATUS.RegisterOnly,
			agreement_threshold_m: agreementThresholdM,
			distance_m: null,
			primary: registerEndpoint,
			secondary: null,
		}
	}

	if (!registerEndpoint && osmEndpoint) {
		return {
			status: CORROBORATION_STATUS.ObservedOnly,
			agreement_threshold_m: agreementThresholdM,
			distance_m: null,
			primary: osmEndpoint,
			secondary: null,
		}
	}

	const distanceM = metersBetween(registerEndpoint!, osmEndpoint!)

	const status = distanceM <= agreementThresholdM ? CORROBORATION_STATUS.Corroborated : CORROBORATION_STATUS.Disputed

	return {
		status,
		agreement_threshold_m: agreementThresholdM,
		distance_m: distanceM,
		primary: registerWins ? registerEndpoint! : osmEndpoint!,
		secondary: registerWins ? osmEndpoint! : registerEndpoint!,
	}
}

/**
 * Inputs for {@linkcode createDualSourceAddressPointLookup}.
 */
export interface DualSourceAddressPointLookupOptions {
	registerLookup: AddressPointLookup | null
	osmLookup: AddressPointLookup | null
	sourceOrder: SourceOrder
	/**
	 * Whether the register lookup takes precedence over OpenStreetMap when both hold a key.
	 * Applies to `"osm-first"` and `"registers-first"`.
	 *
	 * @defaultValue `true`
	 */
	registerHasDesignatedPrecedence?: boolean
	/**
	 * Sink called whenever at least one source answers a query.
	 */
	onCorroboration: (record: SourceCorroboration) => void
}

/**
 * Composes a register lookup and an OpenStreetMap lookup into one {@link AddressPointLookup}
 * that records cross-source corroboration on every address-point hit.
 */
export function createDualSourceAddressPointLookup(options: DualSourceAddressPointLookupOptions): AddressPointLookup {
	const { registerLookup, osmLookup, sourceOrder, registerHasDesignatedPrecedence = true, onCorroboration } = options

	const osmFirst = isOSMFirstOrder(sourceOrder)

	const orderedLookups = osmFirst
		? [osmLookup, registerLookup].filter((lookup): lookup is AddressPointLookup => lookup != null)
		: [registerLookup, osmLookup].filter((lookup): lookup is AddressPointLookup => lookup != null)

	const hasAnyStreetNear = orderedLookups.some((lookup) => typeof lookup.hasStreetNear === "function")
	const hasAnyStreetCentroid = orderedLookups.some((lookup) => typeof lookup.findStreetCentroid === "function")

	const composed: AddressPointLookup = {
		async find(query) {
			let registerHit: AddressPointHitWithBasis | null
			let osmHit: AddressPointHitWithBasis | null

			if (osmFirst) {
				osmHit = osmLookup ? ((await osmLookup.find(query)) as AddressPointHitWithBasis | null) : null
				registerHit = registerLookup ? ((await registerLookup.find(query)) as AddressPointHitWithBasis | null) : null
			} else {
				registerHit = registerLookup ? ((await registerLookup.find(query)) as AddressPointHitWithBasis | null) : null
				osmHit = osmLookup ? ((await osmLookup.find(query)) as AddressPointHitWithBasis | null) : null
			}

			if (!registerHit && !osmHit) return null

			const registerWins = usesDesignatedRegisterPrecedence(sourceOrder) && registerHasDesignatedPrecedence

			const record = buildSourceCorroboration({
				registerEndpoint: registerHit ? addressEndpointFor(registerHit) : null,
				osmEndpoint: osmHit ? addressEndpointFor(osmHit) : null,
				registerWins,
			})

			if (record) {
				onCorroboration(record)
			}

			if (registerHit && !osmHit) return registerHit

			if (!registerHit && osmHit) return osmHit

			return registerWins ? registerHit! : osmHit!
		},
	}

	if (hasAnyStreetNear) {
		composed.hasStreetNear = (query) => orderedLookups.some((lookup) => lookup.hasStreetNear?.(query) ?? false)
	}

	if (hasAnyStreetCentroid) {
		composed.findStreetCentroid = async (query) => {
			for (const lookup of orderedLookups) {
				const hit = await lookup.findStreetCentroid?.(query)

				if (hit) return hit
			}

			return null
		}
	}

	return composed
}

/**
 * Inputs for {@linkcode createDualSourceStreetLookup}.
 */
interface DualSourceStreetLookupOptions {
	registerLookup: StreetCentroidLookup | null
	osmLookup: StreetCentroidLookup | null
	sourceOrder: SourceOrder
	corroborate: boolean
	/**
	 * Whether the permissive street table takes precedence over OpenStreetMap when both match.
	 * Applies to `"osm-first"` and `"registers-first"`.
	 *
	 * @defaultValue `true`
	 */
	registerHasDesignatedPrecedence?: boolean
	onCorroboration?: (record: SourceCorroboration) => void
}

/**
 * Composes a permissive street lookup and an OpenStreetMap street lookup per `sourceOrder`.
 *
 * When `corroborate` is false (`registers-first` default), OpenStreetMap runs only
 * after the permissive lookup misses, keeping zero extra reads on register hits.
 */
function createDualSourceStreetLookup(options: DualSourceStreetLookupOptions): StreetCentroidLookup {
	const {
		registerLookup,
		osmLookup,
		sourceOrder,
		corroborate,
		registerHasDesignatedPrecedence = true,
		onCorroboration,
	} = options

	const osmFirst = isOSMFirstOrder(sourceOrder)

	return {
		find(query) {
			if (!corroborate) {
				const registerHit = registerLookup?.find(query) ?? null

				if (registerHit) return registerHit

				return osmLookup?.find(query) ?? null
			}

			const osmHit = osmFirst ? (osmLookup?.find(query) ?? null) : null
			const registerHit = registerLookup?.find(query) ?? null
			const resolvedOSM = osmFirst ? osmHit : (osmLookup?.find(query) ?? null)

			if (!registerHit && !resolvedOSM) return null

			const registerWins = usesDesignatedRegisterPrecedence(sourceOrder) && registerHasDesignatedPrecedence

			const record = buildSourceCorroboration({
				registerEndpoint: registerHit ? streetEndpointFor(registerHit) : null,
				osmEndpoint: resolvedOSM ? streetEndpointFor(resolvedOSM) : null,
				registerWins,
			})

			if (record) {
				onCorroboration?.(record)
			}

			if (registerHit && !resolvedOSM) return registerHit

			if (!registerHit && resolvedOSM) return resolvedOSM

			return registerWins ? registerHit! : resolvedOSM!
		},

		findCrossings(query) {
			if (!corroborate) {
				const registerHits = registerLookup?.findCrossings?.(query) ?? []

				if (registerHits.length) return registerHits

				return osmLookup?.findCrossings?.(query) ?? []
			}

			const osmHits = osmFirst ? (osmLookup?.findCrossings?.(query) ?? []) : []
			const registerHits = registerLookup?.findCrossings?.(query) ?? []
			const resolvedOSM = osmFirst ? osmHits : (osmLookup?.findCrossings?.(query) ?? [])

			if (!registerHits.length && !resolvedOSM.length) return []

			const registerWins = usesDesignatedRegisterPrecedence(sourceOrder) && registerHasDesignatedPrecedence

			const record = buildSourceCorroboration({
				registerEndpoint: registerHits[0] ? crossingEndpointFor(registerHits[0]) : null,
				osmEndpoint: resolvedOSM[0] ? crossingEndpointFor(resolvedOSM[0]) : null,
				registerWins,
			})

			if (record) {
				onCorroboration?.(record)
			}

			if (registerHits.length && !resolvedOSM.length) return registerHits

			if (!registerHits.length && resolvedOSM.length) return resolvedOSM

			return registerWins ? registerHits : resolvedOSM
		},

		...(registerLookup?.listStreets || osmLookup?.listStreets
			? {
					listStreets: (scope) =>
						osmFirst
							? (osmLookup?.listStreets?.(scope) ?? registerLookup?.listStreets?.(scope) ?? [])
							: (registerLookup?.listStreets?.(scope) ?? osmLookup?.listStreets?.(scope) ?? []),
				}
			: {}),
	}
}

/**
 * Inputs for {@linkcode createDualSourceInterpolationLookup}.
 */
interface DualSourceInterpolationLookupOptions {
	tigerLookup: InterpolationLookup | null
	osmLookup: InterpolationLookup | null
	sourceOrder: SourceOrder
	corroborate: boolean
	onCorroboration?: (record: SourceCorroboration) => void
}

/**
 * Composes a TIGER range interpolator and an OpenStreetMap `addr:interpolation` lookup per `sourceOrder`.
 *
 * Under `osm-first` and `osm-first-strict`, OpenStreetMap `addr:interpolation` ways answer
 * ahead of TIGER ranges while recording TIGER as secondary corroboration when both match.
 *
 * Under `registers-first` with `corroborate: false`, OpenStreetMap runs only when TIGER misses.
 */
function createDualSourceInterpolationLookup(options: DualSourceInterpolationLookupOptions): InterpolationLookup {
	const { tigerLookup, osmLookup, sourceOrder, corroborate, onCorroboration } = options
	const osmFirst = isOSMFirstOrder(sourceOrder)

	const radiusCalibration =
		(osmFirst
			? (osmLookup?.radiusCalibration ?? tigerLookup?.radiusCalibration)
			: (tigerLookup?.radiusCalibration ?? osmLookup?.radiusCalibration)) ?? null

	return {
		radiusCalibration,
		find(query) {
			if (!corroborate) {
				const tigerHit = tigerLookup?.find(query) ?? null

				if (tigerHit) return tigerHit

				return osmLookup?.find(query) ?? null
			}

			const osmHit = osmFirst ? (osmLookup?.find(query) ?? null) : null
			const tigerHit = tigerLookup?.find(query) ?? null
			const resolvedOSM = osmFirst ? osmHit : (osmLookup?.find(query) ?? null)

			if (!tigerHit && !resolvedOSM) return null

			const registerWins = !osmFirst

			const record = buildSourceCorroboration({
				registerEndpoint: tigerHit ? interpolationEndpointFor(tigerHit) : null,
				osmEndpoint: resolvedOSM ? interpolationEndpointFor(resolvedOSM) : null,
				registerWins,
			})

			if (record) {
				onCorroboration?.(record)
			}

			if (tigerHit && !resolvedOSM) return tigerHit

			if (!tigerHit && resolvedOSM) return resolvedOSM

			return registerWins ? tigerHit! : resolvedOSM!
		},
	}
}

/**
 * Builds the country-keyed street-centroid provider honoring `sourceOrder` and `corroborate`.
 *
 * Under `corroborate: false` (`registers-first` default), OpenStreetMap street lookups are resolved
 * lazily only after the permissive register lookup misses, preserving zero OSM reads on register hits.
 */
function buildStreetCentroidsProvider(options: {
	nationalDatabases?: (country: string) => RegionDatabases
	osmDatabases?: (country: string) => RegionDatabases
	osmStreetTable?: (country: string) => StreetCentroidLookup | null
	sourceOrder: SourceOrder
	corroborate: boolean
	onCorroboration?: (record: SourceCorroboration) => void
}): ((country: string) => StreetCentroidLookup | null) | null {
	const { nationalDatabases, osmDatabases, osmStreetTable, sourceOrder, corroborate, onCorroboration } = options

	if (!nationalDatabases && !osmStreetTable && !osmDatabases) return null

	return (country: string) => {
		const slug = country.toLowerCase()
		const registerLookup = nationalDatabases?.(slug)?.streetCentroids ?? null
		const hasOSMSource = osmStreetTable != null || osmDatabases != null

		if (!corroborate) {
			if (!hasOSMSource) return registerLookup

			let osmResolved = false
			let cachedOSM: StreetCentroidLookup | null = null

			const resolveOSM = (): StreetCentroidLookup | null => {
				if (!osmResolved) {
					osmResolved = true
					cachedOSM = osmStreetTable?.(slug) ?? osmDatabases?.(slug)?.streetCentroids ?? null
				}

				return cachedOSM
			}

			return {
				find(query) {
					const registerHit = registerLookup?.find(query) ?? null

					if (registerHit) return registerHit

					return resolveOSM()?.find(query) ?? null
				},
				findCrossings(query) {
					const registerHits = registerLookup?.findCrossings?.(query) ?? []

					if (registerHits.length) return registerHits

					return resolveOSM()?.findCrossings?.(query) ?? []
				},
				...(registerLookup?.listStreets ? { listStreets: (scope) => registerLookup.listStreets!(scope) } : {}),
			}
		}

		const osmLookup = osmStreetTable?.(slug) ?? osmDatabases?.(slug)?.streetCentroids ?? null

		if (!registerLookup && !osmLookup) return null

		return createDualSourceStreetLookup({
			registerLookup,
			osmLookup,
			sourceOrder,
			corroborate: true,
			...(onCorroboration ? { onCorroboration } : {}),
		})
	}
}

/**
 * Composes TIGER and OpenStreetMap `addr:interpolation` lookups for one country.
 *
 * Under `corroborate: false`, OpenStreetMap interpolation opens inside `find` only on a TIGER miss.
 * That keeps zero OSM reads on rooftop or TIGER hits.
 */
function composeCountryInterpolation(options: {
	country: string | null
	tigerLookup: InterpolationLookup | null
	osmInterpolation?: InterpolationLookup | ((country: string) => InterpolationLookup | null)
	osmDatabases?: (country: string) => RegionDatabases
	sourceOrder: SourceOrder
	corroborate: boolean
	/**
	 * Probes the OpenStreetMap source eagerly when `tigerLookup` is absent.
	 */
	probeAbsent?: boolean
	onCorroboration?: (record: SourceCorroboration) => void
}): InterpolationLookup | null {
	const {
		country,
		tigerLookup,
		osmInterpolation,
		osmDatabases,
		sourceOrder,
		corroborate,
		probeAbsent = false,
		onCorroboration,
	} = options

	const hasOSMSource =
		typeof osmInterpolation === "function"
			? country != null
			: osmInterpolation != null || (country != null && osmDatabases != null)

	if (!tigerLookup && !hasOSMSource) return null

	const resolveOSM = (): InterpolationLookup | null =>
		typeof osmInterpolation === "function"
			? country
				? (osmInterpolation(country.toLowerCase()) ?? null)
				: null
			: (osmInterpolation ?? (country ? (osmDatabases?.(country.toLowerCase())?.interpolation ?? null) : null))

	if (!corroborate) {
		if (!hasOSMSource) return tigerLookup

		if (!tigerLookup && typeof osmInterpolation === "object" && osmInterpolation != null) {
			return osmInterpolation
		}

		if (!tigerLookup && probeAbsent) {
			return resolveOSM()
		}

		let osmResolved = false
		let cachedOSM: InterpolationLookup | null = null

		const lazyOSM = (): InterpolationLookup | null => {
			if (!osmResolved) {
				osmResolved = true
				cachedOSM = resolveOSM()
			}

			return cachedOSM
		}

		return {
			radiusCalibration:
				tigerLookup?.radiusCalibration ??
				(typeof osmInterpolation === "object" ? (osmInterpolation.radiusCalibration ?? null) : null),
			find(query) {
				const tigerHit = tigerLookup?.find(query) ?? null

				if (tigerHit) return tigerHit

				return lazyOSM()?.find(query) ?? null
			},
		}
	}

	const osmLookup = resolveOSM()

	if (!tigerLookup && !osmLookup) return null

	return createDualSourceInterpolationLookup({
		tigerLookup,
		osmLookup,
		sourceOrder,
		corroborate: true,
		...(onCorroboration ? { onCorroboration } : {}),
	})
}

/**
 * Populates street-centroid, interpolation, and calibration options on `opts` per `sourceOrder`,
 * returning the corroboration accumulator and country-rescoped interpolation builder.
 */
export function configureTierSources(
	opts: ResolveOpts,
	params: {
		defaultCountry?: DefaultCountry
		nationalDatabases?: (country: string) => RegionDatabases
		osmDatabases?: (country: string) => RegionDatabases
		osmStreetTable?: (country: string) => StreetCentroidLookup | null
		osmInterpolation?: InterpolationLookup | ((country: string) => InterpolationLookup | null)
		interpCalibration?: number | InterpCalibrationTable
		switches: Pick<GeocodeSwitches, "sourceOrder" | "corroborateSources">
		placedCountry: string | null
		streetPlacerCountry: string | null
		preResolveCountry: string | null
		subdivision: string | null
		tigerInterpolation: InterpolationLookup | null
	}
): {
	corroborations: Map<string, SourceCorroboration> | null
	recordCorroboration: (record: SourceCorroboration) => void
	streetHints: string[]
	interpolationForCountry: (
		country: string | null,
		tiger: InterpolationLookup | null,
		options?: { probeAbsent?: boolean }
	) => InterpolationLookup | null
} {
	const corroborations = isCorroborationEnabled(params.switches) ? new Map<string, SourceCorroboration>() : null

	const recordCorroboration = (record: SourceCorroboration): void => {
		corroborations?.set(corroborationKey(record.primary.lat, record.primary.lon, record.primary.source?.source), record)
	}

	const streetHints: string[] = []
	const corroborate = corroborations !== null

	if (!corroborate) {
		const primaryProvider = params.nationalDatabases
			? (country: string) => params.nationalDatabases?.(country.toLowerCase())?.streetCentroids ?? null
			: null

		const hasOSMSource = params.osmStreetTable != null || params.osmDatabases != null

		const fallbackProvider = hasOSMSource
			? (country: string) => {
					const slug = country.toLowerCase()

					return params.osmStreetTable?.(slug) ?? params.osmDatabases?.(slug)?.streetCentroids ?? null
				}
			: null

		if (primaryProvider) {
			opts.streetCentroids = primaryProvider
		}

		if (fallbackProvider) {
			opts.fallbackStreetCentroids = fallbackProvider
		}
	} else {
		const streetProvider = buildStreetCentroidsProvider({
			...(params.nationalDatabases ? { nationalDatabases: params.nationalDatabases } : {}),
			...(params.osmDatabases ? { osmDatabases: params.osmDatabases } : {}),
			...(params.osmStreetTable ? { osmStreetTable: params.osmStreetTable } : {}),
			sourceOrder: params.switches.sourceOrder,
			corroborate: true,
			onCorroboration: recordCorroboration,
		})

		if (streetProvider) {
			opts.streetCentroids = streetProvider
		}
	}

	if (opts.streetCentroids || opts.fallbackStreetCentroids) {
		for (const c of [
			hardCountryOf(params.defaultCountry)?.toLowerCase(),
			params.placedCountry?.toLowerCase(),
			params.streetPlacerCountry,
		]) {
			if (c && !streetHints.includes(c)) {
				streetHints.push(c)
			}
		}

		if (streetHints.length) {
			opts.streetCountryHints = streetHints
		}
	}

	const interpolationForCountry = (
		country: string | null,
		tiger: InterpolationLookup | null,
		options?: { probeAbsent?: boolean }
	) =>
		composeCountryInterpolation({
			country,
			tigerLookup: tiger,
			...(params.osmInterpolation ? { osmInterpolation: params.osmInterpolation } : {}),
			...(params.osmDatabases ? { osmDatabases: params.osmDatabases } : {}),
			sourceOrder: params.switches.sourceOrder,
			corroborate: corroborations !== null,
			...(options?.probeAbsent ? { probeAbsent: true } : {}),
			...(corroborations ? { onCorroboration: recordCorroboration } : {}),
		})

	const composedInterpolation = interpolationForCountry(params.preResolveCountry, params.tigerInterpolation)

	if (composedInterpolation) {
		opts.interpolation = composedInterpolation
		const explicit = typeof params.interpCalibration === "number" ? params.interpCalibration : null

		const fallback =
			composedInterpolation.radiusCalibration == null && typeof params.interpCalibration === "object"
				? interpCalibrationForRegion(params.interpCalibration, params.subdivision)
				: null

		const calibration = explicit ?? fallback

		if (calibration && (calibration !== 1 || (explicit && composedInterpolation.radiusCalibration != null))) {
			opts.interpolationRadiusCalibration = calibration
		}
	}

	return { corroborations, recordCorroboration, streetHints, interpolationForCountry }
}

/**
 * Provenance stamp for an OpenStreetMap POI match.
 */
export function osmPOICoordinateSource(country: string, release: string | null = null): CoordinateSource {
	const cc = country.trim().toLowerCase()

	return { source: /^[a-z]{2}$/u.test(cc) ? `openstreetmap:${cc}` : "openstreetmap:planet", release }
}

/**
 * Selects between Overture and OpenStreetMap venue matches per `sourceOrder` and records corroboration.
 */
export function selectVenueSourceMatch<T extends { latitude: number; longitude: number; country: string }>(options: {
	overtureMatch: { entity: T } | null
	osmMatch: { entity: T } | null
	sourceOrder: SourceOrder
	overtureRelease?: string | null
	osmRelease?: string | null
	onCorroboration?: (record: SourceCorroboration) => void
}): { winnerIsOSM: boolean; coordinateSource: CoordinateSource | null } {
	const { overtureMatch, osmMatch, sourceOrder, overtureRelease = null, osmRelease = null, onCorroboration } = options
	const osmFirst = isOSMFirstOrder(sourceOrder)
	const overtureSource: CoordinateSource = { source: "overture:places", release: overtureRelease }
	const osmSource = osmMatch ? osmPOICoordinateSource(osmMatch.entity.country, osmRelease) : null

	const endpoint = (entity: T, source: CoordinateSource): CorroborationEndpoint => ({
		source,
		epistemic_status: epistemicStatusFor("venue", entity.latitude),
		lat: entity.latitude,
		lon: entity.longitude,
	})

	const record = buildSourceCorroboration({
		registerEndpoint: overtureMatch ? endpoint(overtureMatch.entity, overtureSource) : null,
		osmEndpoint: osmMatch && osmSource ? endpoint(osmMatch.entity, osmSource) : null,
		registerWins: !osmFirst,
	})

	if (record) {
		onCorroboration?.(record)
	}

	const winnerIsOSM = osmMatch != null && (!overtureMatch || osmFirst)

	return {
		winnerIsOSM,
		coordinateSource: winnerIsOSM ? osmSource : osmMatch ? overtureSource : null,
	}
}

/**
 * Attaches the matching {@link SourceCorroboration} record onto `result` when the final answer sits at
 * a corroborated coordinate across address-point, interpolation, street, venue, or place-name tiers.
 */
export function attachCorroboration(result: GeocodeResult, records: ReadonlyMap<string, SourceCorroboration>): void {
	if (result.corroboration || result.lat == null || result.lon == null) return

	const matched =
		records.get(corroborationKey(result.lat, result.lon, result.coordinate_source?.source)) ??
		records.get(corroborationKey(result.lat, result.lon, null))

	if (matched) {
		result.corroboration = matched
	}
}
