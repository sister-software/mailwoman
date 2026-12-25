// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Concrete road, sea, air, and stubbed rail route providers for multimodal SFD calculation.
 */

import { toValhallaLocation } from "@mailwoman/core/geocode/access-hint"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import {
	type AirRouteProvider,
	type AirRouteRequest,
	type AirRouteResult,
	DistanceMethod,
	type RailRouteProvider,
	type RailRouteRequest,
	type RailRouteResult,
	type RoadRouteProvider,
	type RoadRouteRequest,
	type RoadRouteResult,
	type SeaRouteProvider,
	type SeaRouteRequest,
	type SeaRouteResult,
} from "#tools/dev-tools/logistics/sfd/types"

const EARTH_DIRECT_ROAD_CIRCUITY = 1.22
const MAX_PORT_GRAPH_CONNECT_KM = 6000
const NEAREST_NODES_TO_CONNECT = 3

/**
 * Air great-circle distance provider using WGS84 haversine distance.
 */
export class AirGreatCircleProvider implements AirRouteProvider {
	readonly id = "air-great-circle"

	routeAir(request: AirRouteRequest): Promise<AirRouteResult> {
		const greatCircleKm = haversine(
			request.origin.latitude,
			request.origin.longitude,
			request.destination.latitude,
			request.destination.longitude
		)

		return Promise.resolve({
			greatCircleKm,
			providerID: this.id,
			license: "CC0-1.0",
			uncertaintyFlags: [],
		})
	}
}

/**
 * Builds a Valhalla `/route` truck payload using Issue 2 access-point hints when present.
 */
export function buildValhallaTruckRouteRequest(request: RoadRouteRequest): Record<string, unknown> {
	const originLoc = request.originHint
		? toValhallaLocation(request.originHint)
		: { lat: request.origin.latitude, lon: request.origin.longitude }

	const destLoc = request.destinationHint
		? toValhallaLocation(request.destinationHint)
		: { lat: request.destination.latitude, lon: request.destination.longitude }

	const truckOptions: Record<string, number> = {}

	if (request.maxHeightMeters != null) {
		truckOptions["height"] = request.maxHeightMeters
	}

	if (request.maxWeightTonnes != null) {
		truckOptions["weight"] = request.maxWeightTonnes
	}

	return {
		locations: [originLoc, destLoc],
		costing: "truck",
		units: "kilometers",
		...(Object.keys(truckOptions).length ? { costing_options: { truck: truckOptions } } : {}),
	}
}

/**
 * HTTP Valhalla road provider consuming OSM-based truck graphs (`ODbL-1.0`).
 */
export class ValhallaRoadProvider implements RoadRouteProvider {
	readonly id = "valhalla-truck-http"
	#baseURL: string
	#fetchImpl: typeof fetch

	constructor(baseURL: string, fetchImpl: typeof fetch = fetch) {
		this.#baseURL = baseURL.replace(/\/+$/, "")
		this.#fetchImpl = fetchImpl
	}

	async routeRoad(request: RoadRouteRequest): Promise<RoadRouteResult> {
		const payload = buildValhallaTruckRouteRequest(request)

		const response = await this.#fetchImpl(`${this.#baseURL}/route`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON(payload),
		})

		if (!response.ok) {
			throw new Error(`ValhallaRoadProvider HTTP ${response.status} from ${this.#baseURL}/route`)
		}

		const data = (await response.json()) as { trip?: { summary?: { length?: number } } }
		const lengthKm = data.trip?.summary?.length

		if (typeof lengthKm !== "number" || !Number.isFinite(lengthKm)) {
			throw new TypeError("ValhallaRoadProvider returned a response without trip.summary.length")
		}

		return {
			distanceKm: lengthKm,
			method: DistanceMethod.PlannedRoute,
			providerID: this.id,
			license: "ODbL-1.0",
			usesOSMData: true,
			uncertaintyFlags: [],
		}
	}
}

/**
 * Offline road circuity fallback when no local Valhalla server is running.
 *
 * Stamps `estimated_circuity` and an uncertainty flag so callers distinguish estimates.
 */
export class EstimatedRoadCircuityProvider implements RoadRouteProvider {
	readonly id = "estimated-road-circuity"
	#circuityFactor: number

	constructor(circuityFactor = EARTH_DIRECT_ROAD_CIRCUITY) {
		this.#circuityFactor = circuityFactor
	}

	routeRoad(request: RoadRouteRequest): Promise<RoadRouteResult> {
		const directKm = haversine(
			request.origin.latitude,
			request.origin.longitude,
			request.destination.latitude,
			request.destination.longitude
		)

		return Promise.resolve({
			distanceKm: directKm * this.#circuityFactor,
			method: DistanceMethod.EstimatedCircuity,
			providerID: this.id,
			license: "CC0-1.0",
			usesOSMData: false,
			uncertaintyFlags: ["estimated_road_circuity_no_valhalla"],
		})
	}
}

interface SeaNode {
	id: string
	lat: number
	lon: number
}

const SEA_NODES: readonly SeaNode[] = [
	{ id: "us_west_la", lat: 33.4, lon: -118.8 },
	{ id: "us_west_sfbay", lat: 37.7, lon: -123.1 },
	{ id: "us_west_pnw", lat: 48.4, lon: -125.2 },
	{ id: "npac_mid_east", lat: 42, lon: -155 },
	{ id: "npac_mid_west", lat: 38, lon: 165 },
	{ id: "jp_east", lat: 35, lon: 141.5 },
	{ id: "kr_strait", lat: 34.4, lon: 129.2 },
	{ id: "east_china_sea", lat: 30.8, lon: 123.5 },
	{ id: "taiwan_strait", lat: 24, lon: 119.5 },
	{ id: "south_china_sea", lat: 14, lon: 114 },
	{ id: "malacca_east", lat: 1.25, lon: 103.85 },
	{ id: "malacca_west", lat: 5.5, lon: 97.5 },
	{ id: "indian_sri_lanka", lat: 5.8, lon: 80.5 },
	{ id: "arabian_sea", lat: 12.5, lon: 55 },
	{ id: "bab_el_mandeb", lat: 12.6, lon: 43.3 },
	{ id: "suez", lat: 30.6, lon: 32.3 },
	{ id: "med_east", lat: 34, lon: 25 },
	{ id: "med_west", lat: 37.5, lon: 10 },
	{ id: "gibraltar", lat: 35.95, lon: -5.6 },
	{ id: "bay_of_biscay", lat: 46, lon: -8 },
	{ id: "english_channel", lat: 50.2, lon: -1.5 },
	{ id: "north_sea", lat: 53.5, lon: 3.5 },
	{ id: "natl_mid", lat: 43, lon: -38 },
	{ id: "us_east_ny", lat: 40.3, lon: -73.4 },
	{ id: "us_east_se", lat: 31.8, lon: -80.2 },
	{ id: "florida_strait", lat: 24.5, lon: -80 },
	{ id: "caribbean_panama", lat: 9.6, lon: -79.8 },
	{ id: "panama", lat: 9.05, lon: -79.68 },
	{ id: "pac_panama", lat: 8.4, lon: -79.6 },
	{ id: "mex_pacific", lat: 18, lon: -105.5 },
	{ id: "cape_good_hope", lat: -35, lon: 19.5 },
	{ id: "satl_mid", lat: -5, lon: -15 },
	{ id: "west_africa", lat: 15, lon: -18 },
]

const SEA_EDGES: ReadonlyArray<readonly [string, string]> = [
	["us_west_pnw", "us_west_sfbay"],
	["us_west_sfbay", "us_west_la"],
	["us_west_pnw", "npac_mid_east"],
	["us_west_sfbay", "npac_mid_east"],
	["us_west_la", "npac_mid_east"],
	["npac_mid_east", "npac_mid_west"],
	["npac_mid_west", "jp_east"],
	["jp_east", "kr_strait"],
	["jp_east", "east_china_sea"],
	["kr_strait", "east_china_sea"],
	["east_china_sea", "taiwan_strait"],
	["taiwan_strait", "south_china_sea"],
	["south_china_sea", "malacca_east"],
	["malacca_east", "malacca_west"],
	["malacca_west", "indian_sri_lanka"],
	["indian_sri_lanka", "arabian_sea"],
	["indian_sri_lanka", "cape_good_hope"],
	["arabian_sea", "bab_el_mandeb"],
	["bab_el_mandeb", "suez"],
	["suez", "med_east"],
	["med_east", "med_west"],
	["med_west", "gibraltar"],
	["gibraltar", "bay_of_biscay"],
	["gibraltar", "west_africa"],
	["gibraltar", "natl_mid"],
	["bay_of_biscay", "english_channel"],
	["english_channel", "north_sea"],
	["english_channel", "natl_mid"],
	["bay_of_biscay", "natl_mid"],
	["natl_mid", "us_east_ny"],
	["natl_mid", "us_east_se"],
	["us_east_ny", "us_east_se"],
	["us_east_se", "florida_strait"],
	["florida_strait", "caribbean_panama"],
	["caribbean_panama", "panama"],
	["panama", "pac_panama"],
	["pac_panama", "mex_pacific"],
	["mex_pacific", "us_west_la"],
	["mex_pacific", "npac_mid_east"],
	["us_west_la", "pac_panama"],
	["cape_good_hope", "satl_mid"],
	["satl_mid", "west_africa"],
	["west_africa", "bay_of_biscay"],
]

/**
 * Deterministic public-domain maritime canal and strait waypoint graph (zero ODbL coastline data).
 *
 * Models global shipping lanes across Suez, Panama, Malacca, Gibraltar, and Cape of Good Hope.
 */
export class MaritimeWaypointSeaProvider implements SeaRouteProvider {
	readonly id = "maritime-waypoint-graph"

	routeSea(request: SeaRouteRequest): Promise<SeaRouteResult> {
		const blocked = new Set<string>(request.avoidCanals)
		const nodes = new Map<string, SeaNode>()

		for (const node of SEA_NODES) {
			if (!blocked.has(node.id)) {
				nodes.set(node.id, node)
			}
		}

		const originNode: SeaNode = {
			id: "__origin__",
			lat: request.origin.latitude,
			lon: request.origin.longitude,
		}

		const destNode: SeaNode = {
			id: "__dest__",
			lat: request.destination.latitude,
			lon: request.destination.longitude,
		}

		nodes.set(originNode.id, originNode)
		nodes.set(destNode.id, destNode)

		const adj = new Map<string, Array<{ to: string; km: number }>>()

		const addEdge = (a: string, b: string) => {
			const na = nodes.get(a)
			const nb = nodes.get(b)

			if (!na || !nb) return

			const km = haversine(na.lat, na.lon, nb.lat, nb.lon)
			const listA = adj.get(a) ?? []
			const listB = adj.get(b) ?? []

			listA.push({ to: b, km })
			listB.push({ to: a, km })
			adj.set(a, listA)
			adj.set(b, listB)
		}

		for (const [a, b] of SEA_EDGES) {
			addEdge(a, b)
		}

		const connectEndpoint = (endpoint: SeaNode) => {
			const nearest = SEA_NODES.filter((node) => !blocked.has(node.id))
				.map((node) => ({ id: node.id, km: haversine(endpoint.lat, endpoint.lon, node.lat, node.lon) }))
				.filter((hit) => hit.km <= MAX_PORT_GRAPH_CONNECT_KM)
				.toSorted((a, b) => a.km - b.km)
				.slice(0, NEAREST_NODES_TO_CONNECT)

			for (const hit of nearest) {
				addEdge(endpoint.id, hit.id)
			}
		}

		connectEndpoint(originNode)
		connectEndpoint(destNode)

		const dist = new Map<string, number>([[originNode.id, 0]])
		const prev = new Map<string, string>()
		const unvisited = new Set<string>(nodes.keys())

		while (unvisited.size) {
			let current: string | null = null
			let best = Number.POSITIVE_INFINITY

			for (const candidate of unvisited) {
				const d = dist.get(candidate) ?? Number.POSITIVE_INFINITY

				if (d < best) {
					best = d
					current = candidate
				}
			}

			if (!current || current === destNode.id) break

			unvisited.delete(current)

			for (const edge of adj.get(current) ?? []) {
				if (!unvisited.has(edge.to)) continue

				const nextDist = best + edge.km

				if (nextDist < (dist.get(edge.to) ?? Number.POSITIVE_INFINITY)) {
					dist.set(edge.to, nextDist)
					prev.set(edge.to, current)
				}
			}
		}

		const totalKm = dist.get(destNode.id)

		if (totalKm == null || !Number.isFinite(totalKm)) {
			throw new Error(
				`MaritimeWaypointSeaProvider found no path between ${request.origin.label} and ${request.destination.label}`
			)
		}

		const waypoints: string[] = []
		let cursor: string | undefined = prev.get(destNode.id)

		while (cursor && cursor !== originNode.id) {
			waypoints.push(cursor)
			cursor = prev.get(cursor)
		}

		waypoints.reverse()

		return Promise.resolve({
			distanceKm: totalKm,
			waypoints,
			providerID: this.id,
			license: "CC0-1.0",
			usesOSMCoastlines: false,
			uncertaintyFlags: ["coarse_waypoint_sea_graph"],
		})
	}
}

/**
 * Wraps an external OSM-coastline maritime router (`auto-sea-way` or `@arcnautical/maritime-routing`).
 *
 * Guarantees `license: "ODbL-1.0"` and `usesOSMCoastlines: true` on every returned leg.
 */
export function createOSMMaritimeSeaProvider(
	providerID: string,
	routeFn: (request: SeaRouteRequest) => Promise<{ distanceKm: number; waypoints?: string[] }>
): SeaRouteProvider {
	return {
		id: providerID,
		async routeSea(request: SeaRouteRequest): Promise<SeaRouteResult> {
			const res = await routeFn(request)

			return {
				distanceKm: res.distanceKm,
				waypoints: res.waypoints ?? [],
				providerID,
				license: "ODbL-1.0",
				usesOSMCoastlines: true,
				uncertaintyFlags: [],
			}
		},
	}
}

/**
 * Stubbed freight rail provider documenting that physical Class I rail routing is deferred.
 */
export class StubRailRouteProvider implements RailRouteProvider {
	readonly id = "rail-provider-stub"

	routeRail(request: RailRouteRequest): Promise<RailRouteResult> {
		return Promise.reject(
			new Error(
				`RailRouteProvider is not configured for ${request.origin.label} -> ${request.destination.label}. ` +
					"Supply a licensed Class I or carrier rail provider to route freight rail legs."
			)
		)
	}
}
