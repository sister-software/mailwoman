// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Provider interfaces and ISO 14083 Scope 3 report types for multimodal freight legs.
 */

import type { RoutableAccessHint } from "@mailwoman/core/geocode/access-hint"

import type { TerminalCodeType } from "#tools/dev-tools/logistics/terminals/schema"

/**
 * Supported freight transport modes.
 */
export const TransportMode = {
	Road: "road",
	Sea: "sea",
	Air: "air",
	Rail: "rail",
} as const

export type TransportMode = (typeof TransportMode)[keyof typeof TransportMode]

/**
 * Method used to establish leg distance before applying ISO 14083 uplifts.
 */
export const DistanceMethod = {
	PrimaryOdometer: "primary_odometer",
	PlannedRoute: "planned_route",
	GreatCircleUplift: "great_circle_uplift",
	MaritimeGraph: "maritime_graph",
	EstimatedCircuity: "estimated_circuity",
} as const

export type DistanceMethod = (typeof DistanceMethod)[keyof typeof DistanceMethod]

/**
 * Geographic point in WGS84 decimal degrees.
 */
export interface GeoPoint {
	latitude: number
	longitude: number
}

/**
 * Endpoint specified by coordinates, canonical terminal code, or access-point hint.
 */
export interface LegEndpointInput {
	label: string
	point?: GeoPoint
	code?: string
	codeType?: TerminalCodeType
	accessHint?: RoutableAccessHint
}

/**
 * Resolved endpoint stamped into a calculated leg report.
 */
export interface ResolvedLegEndpoint {
	label: string
	latitude: number
	longitude: number
	canonicalCode: string | null
	terminalID: string | null
	sourceID: string | null
	license: string | null
}

/**
 * Request accepted by a {@link RoadRouteProvider}.
 */
export interface RoadRouteRequest {
	origin: ResolvedLegEndpoint
	destination: ResolvedLegEndpoint
	originHint?: RoutableAccessHint
	destinationHint?: RoutableAccessHint
	maxHeightMeters?: number
	maxWeightTonnes?: number
}

/**
 * Result returned by a {@link RoadRouteProvider}.
 */
export interface RoadRouteResult {
	distanceKm: number
	method: DistanceMethod
	providerID: string
	license: string
	usesOSMData: boolean
	uncertaintyFlags: string[]
}

/**
 * Pluggable road routing provider (for example Valhalla truck costing or primary odometer).
 */
export interface RoadRouteProvider {
	readonly id: string
	routeRoad(request: RoadRouteRequest): Promise<RoadRouteResult>
}

/**
 * Request accepted by a {@link SeaRouteProvider}.
 */
export interface SeaRouteRequest {
	origin: ResolvedLegEndpoint
	destination: ResolvedLegEndpoint
	avoidCanals?: readonly ("suez" | "panama")[]
}

/**
 * Result returned by a {@link SeaRouteProvider}.
 */
export interface SeaRouteResult {
	distanceKm: number
	waypoints: string[]
	providerID: string
	license: string
	usesOSMCoastlines: boolean
	uncertaintyFlags: string[]
}

/**
 * Pluggable maritime routing provider between port nodes.
 */
export interface SeaRouteProvider {
	readonly id: string
	routeSea(request: SeaRouteRequest): Promise<SeaRouteResult>
}

/**
 * Request accepted by an {@link AirRouteProvider}.
 */
export interface AirRouteRequest {
	origin: ResolvedLegEndpoint
	destination: ResolvedLegEndpoint
}

/**
 * Result returned by an {@link AirRouteProvider}.
 */
export interface AirRouteResult {
	greatCircleKm: number
	providerID: string
	license: string
	uncertaintyFlags: string[]
}

/**
 * Pluggable air great-circle distance provider between airport nodes.
 */
export interface AirRouteProvider {
	readonly id: string
	routeAir(request: AirRouteRequest): Promise<AirRouteResult>
}

/**
 * Request accepted by a {@link RailRouteProvider}.
 */
export interface RailRouteRequest {
	origin: ResolvedLegEndpoint
	destination: ResolvedLegEndpoint
}

/**
 * Result returned by a {@link RailRouteProvider}.
 */
export interface RailRouteResult {
	distanceKm: number
	providerID: string
	license: string
	usesOSMData: boolean
	uncertaintyFlags: string[]
}

/**
 * Optional freight rail provider interface reserved for future Class I rail routing.
 */
export interface RailRouteProvider {
	readonly id: string
	routeRail(request: RailRouteRequest): Promise<RailRouteResult>
}

/**
 * One Well-to-Tank, Tank-to-Wheel, and Well-to-Wheel emission factor entry.
 */
export interface EmissionFactorEntry {
	mode: TransportMode
	vehicleClass: string
	unit: "gCO2e_per_tkm"
	wtt: number
	ttw: number
	wtw: number
	notes?: string
}

/**
 * Pluggable emission factor table contract (EPA, UK DESNZ, or caller-supplied GLEC JSON).
 */
export interface EmissionFactorTable {
	id: string
	name: string
	source: string
	version: string
	license: string
	attribution: string
	factors: readonly EmissionFactorEntry[]
}

/**
 * Input specification for one leg of a multimodal freight lane.
 */
export interface ShipmentLegInput {
	legID: string
	mode: TransportMode
	vehicleClass: string
	origin: LegEndpointInput
	destination: LegEndpointInput
	primaryOdometerKm?: number
	roadDetourMultiplier?: number
	seaCircuityMultiplier?: number
	airUpliftKm?: number
}

/**
 * Input specification for a complete multimodal freight shipment or lane.
 */
export interface MultimodalShipmentInput {
	laneID: string
	description: string
	cargoMassTonnes: number
	legs: readonly ShipmentLegInput[]
}

/**
 * Calculated ISO 14083 distance and emissions breakdown for one leg.
 */
export interface CalculatedLegReport {
	legID: string
	mode: TransportMode
	vehicleClass: string
	origin: ResolvedLegEndpoint
	destination: ResolvedLegEndpoint
	providerID: string
	distanceMethod: DistanceMethod
	baseDistanceKm: number
	distanceUpliftKm: number
	distanceMultiplier: number
	sfdKm: number
	tonneKm: number
	factorTableID: string
	factorVersion: string
	factorLicense: string
	wttFactorGPerTkm: number
	ttwFactorGPerTkm: number
	wtwFactorGPerTkm: number
	wttKgCO2e: number
	ttwKgCO2e: number
	wtwKgCO2e: number
	licenses: string[]
	containsODbLDerivedData: boolean
	waypoints?: string[]
	uncertaintyFlags: string[]
}

/**
 * Complete ISO 14083 multimodal shipment report with rolled-up provenance.
 */
export interface MultimodalShipmentReport {
	laneID: string
	description: string
	cargoMassTonnes: number
	factorTableID: string
	factorTableSource: string
	factorTableVersion: string
	factorTableLicense: string
	totalSFDKm: number
	totalTonneKm: number
	totalWTTKgCO2e: number
	totalTTWKgCO2e: number
	totalWTWKgCO2e: number
	licenses: string[]
	containsODbLDerivedData: boolean
	uncertaintyFlags: string[]
	legs: CalculatedLegReport[]
}
