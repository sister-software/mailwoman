// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic ISO 14083 Shortest Feasible Distance (SFD) and Scope 3 WTW emissions calculator.
 */

import { selectEmissionFactor, validateEmissionFactorTable } from "#tools/dev-tools/logistics/sfd/factors"
import {
	type AirRouteProvider,
	type CalculatedLegReport,
	DistanceMethod,
	type EmissionFactorTable,
	type LegEndpointInput,
	type MultimodalShipmentInput,
	type MultimodalShipmentReport,
	type RailRouteProvider,
	type ResolvedLegEndpoint,
	type RoadRouteProvider,
	type SeaRouteProvider,
	type ShipmentLegInput,
	TransportMode,
} from "#tools/dev-tools/logistics/sfd/types"
import type { TerminalLookup } from "#tools/dev-tools/logistics/terminals/lookup"

/**
 * Mandatory ISO 14083 / GLEC air freight great-circle distance uplift (`+95 km`).
 */
export const ISO_14083_AIR_UPLIFT_KM = 95

/**
 * ISO 14083 default detour multiplier for planned/map road distances (`+5%`).
 */
export const ISO_14083_ROAD_PLANNED_DETOUR = 1.05

/**
 * ISO 14083 multiplier for primary odometer road distances (`1.0`).
 */
export const ISO_14083_ROAD_ODOMETER_MULTIPLIER = 1

/**
 * ISO 14083 default circuity multiplier for container sea routes (`1.0`, avoiding double-counting).
 */
export const ISO_14083_SEA_DEFAULT_MULTIPLIER = 1

const GRAMS_PER_KG = 1000
const ROUND_DISTANCE_SCALE = 100
const ROUND_EMISSIONS_SCALE = 1000

/**
 * Pluggable dependencies passed to {@link calculateMultimodalShipment}.
 */
export interface MultimodalCalculatorDeps {
	roadProvider: RoadRouteProvider
	seaProvider: SeaRouteProvider
	airProvider: AirRouteProvider
	railProvider?: RailRouteProvider
	factorTable: EmissionFactorTable
	terminalLookup?: TerminalLookup
}

function roundTo(value: number, scale: number): number {
	return Math.round(value * scale) / scale
}

function resolveEndpoint(input: LegEndpointInput, terminalLookup: TerminalLookup | undefined): ResolvedLegEndpoint {
	if (input.code && terminalLookup) {
		const hits = terminalLookup.byCode(input.code, input.codeType)
		const match = hits[0]

		if (match) {
			return {
				label: input.label || match.name,
				latitude: match.latitude,
				longitude: match.longitude,
				canonicalCode: match.unLocode ?? match.iata ?? match.icao ?? match.wpiID ?? match.btsID ?? input.code,
				terminalID: match.terminalID,
				sourceID: match.sourceID,
				license: match.license,
			}
		}
	}

	const point =
		input.point ??
		(input.accessHint
			? { latitude: input.accessHint.routablePoint.lat, longitude: input.accessHint.routablePoint.lon }
			: null)

	if (!point) {
		throw new Error(`Endpoint ${input.label} has neither resolvable terminal code nor coordinates`)
	}

	return {
		label: input.label,
		latitude: point.latitude,
		longitude: point.longitude,
		canonicalCode: input.code ?? null,
		terminalID: null,
		sourceID: input.accessHint ? "mailwoman-access-hint" : "caller-coordinate",
		license: null,
	}
}

async function calculateLeg(
	leg: ShipmentLegInput,
	cargoMassTonnes: number,
	deps: MultimodalCalculatorDeps
): Promise<CalculatedLegReport> {
	const origin = resolveEndpoint(leg.origin, deps.terminalLookup)
	const destination = resolveEndpoint(leg.destination, deps.terminalLookup)
	const factor = selectEmissionFactor(deps.factorTable, leg.mode, leg.vehicleClass)

	let providerID: string
	let distanceMethod: DistanceMethod
	let baseDistanceKm: number
	let distanceUpliftKm = 0
	let distanceMultiplier: number
	let providerLicense: string
	let containsODbL = false
	let waypoints: string[] | undefined
	let uncertaintyFlags: string[] = []

	if (leg.mode === TransportMode.Air) {
		const res = await deps.airProvider.routeAir({ origin, destination })

		providerID = res.providerID
		distanceMethod = DistanceMethod.GreatCircleUplift
		baseDistanceKm = res.greatCircleKm
		distanceUpliftKm = leg.airUpliftKm ?? ISO_14083_AIR_UPLIFT_KM
		distanceMultiplier = 1
		providerLicense = res.license
		uncertaintyFlags = [...res.uncertaintyFlags]
	} else if (leg.mode === TransportMode.Road) {
		if (leg.primaryOdometerKm != null) {
			providerID = "primary-odometer"
			distanceMethod = DistanceMethod.PrimaryOdometer
			baseDistanceKm = leg.primaryOdometerKm
			distanceMultiplier = ISO_14083_ROAD_ODOMETER_MULTIPLIER
			providerLicense = "CC0-1.0"
		} else {
			const res = await deps.roadProvider.routeRoad({
				origin,
				destination,
				originHint: leg.origin.accessHint,
				destinationHint: leg.destination.accessHint,
			})

			providerID = res.providerID
			distanceMethod = res.method
			baseDistanceKm = res.distanceKm
			distanceMultiplier = leg.roadDetourMultiplier ?? ISO_14083_ROAD_PLANNED_DETOUR
			providerLicense = res.license
			containsODbL = res.usesOSMData
			uncertaintyFlags = [...res.uncertaintyFlags]
		}
	} else if (leg.mode === TransportMode.Sea) {
		const res = await deps.seaProvider.routeSea({ origin, destination })

		providerID = res.providerID
		distanceMethod = DistanceMethod.MaritimeGraph
		baseDistanceKm = res.distanceKm
		distanceMultiplier = leg.seaCircuityMultiplier ?? ISO_14083_SEA_DEFAULT_MULTIPLIER
		providerLicense = res.license
		containsODbL = res.usesOSMCoastlines
		waypoints = res.waypoints
		uncertaintyFlags = [...res.uncertaintyFlags]
	} else {
		if (!deps.railProvider) {
			throw new Error(`No RailRouteProvider configured for leg ${leg.legID}`)
		}

		const res = await deps.railProvider.routeRail({ origin, destination })

		providerID = res.providerID
		distanceMethod = DistanceMethod.PlannedRoute
		baseDistanceKm = res.distanceKm
		distanceMultiplier = 1
		providerLicense = res.license
		containsODbL = res.usesOSMData
		uncertaintyFlags = [...res.uncertaintyFlags]
	}

	const sfdKm = baseDistanceKm * distanceMultiplier + distanceUpliftKm
	const tonneKm = cargoMassTonnes * sfdKm
	const wttKgCO2e = (tonneKm * factor.wtt) / GRAMS_PER_KG
	const ttwKgCO2e = (tonneKm * factor.ttw) / GRAMS_PER_KG
	const wtwKgCO2e = wttKgCO2e + ttwKgCO2e

	const licenseSet = new Set<string>([providerLicense, deps.factorTable.license])

	if (origin.license) {
		licenseSet.add(origin.license)
	}

	if (destination.license) {
		licenseSet.add(destination.license)
	}

	return {
		legID: leg.legID,
		mode: leg.mode,
		vehicleClass: leg.vehicleClass,
		origin,
		destination,
		providerID,
		distanceMethod,
		baseDistanceKm: roundTo(baseDistanceKm, ROUND_DISTANCE_SCALE),
		distanceUpliftKm: roundTo(distanceUpliftKm, ROUND_DISTANCE_SCALE),
		distanceMultiplier,
		sfdKm: roundTo(sfdKm, ROUND_DISTANCE_SCALE),
		tonneKm: roundTo(tonneKm, ROUND_DISTANCE_SCALE),
		factorTableID: deps.factorTable.id,
		factorVersion: deps.factorTable.version,
		factorLicense: deps.factorTable.license,
		wttFactorGPerTkm: factor.wtt,
		ttwFactorGPerTkm: factor.ttw,
		wtwFactorGPerTkm: factor.wtw,
		wttKgCO2e: roundTo(wttKgCO2e, ROUND_EMISSIONS_SCALE),
		ttwKgCO2e: roundTo(ttwKgCO2e, ROUND_EMISSIONS_SCALE),
		wtwKgCO2e: roundTo(wtwKgCO2e, ROUND_EMISSIONS_SCALE),
		licenses: [...licenseSet].toSorted(),
		containsODbLDerivedData: containsODbL,
		...(waypoints ? { waypoints } : {}),
		uncertaintyFlags,
	}
}

/**
 * Calculates Shortest Feasible Distance and ISO 14083 Scope 3 emissions across all legs.
 */
export async function calculateMultimodalShipment(
	input: MultimodalShipmentInput,
	deps: MultimodalCalculatorDeps
): Promise<MultimodalShipmentReport> {
	validateEmissionFactorTable(deps.factorTable)

	if (input.cargoMassTonnes <= 0) {
		throw new Error(`Shipment ${input.laneID} requires positive cargoMassTonnes`)
	}

	if (!input.legs.length) {
		throw new Error(`Shipment ${input.laneID} requires at least one leg`)
	}

	const legs: CalculatedLegReport[] = []

	for (const leg of input.legs) {
		legs.push(await calculateLeg(leg, input.cargoMassTonnes, deps))
	}

	const totalSFDKm = legs.reduce((sum, leg) => sum + leg.sfdKm, 0)
	const totalTonneKm = legs.reduce((sum, leg) => sum + leg.tonneKm, 0)
	const totalWTTKgCO2e = legs.reduce((sum, leg) => sum + leg.wttKgCO2e, 0)
	const totalTTWKgCO2e = legs.reduce((sum, leg) => sum + leg.ttwKgCO2e, 0)
	const totalWTWKgCO2e = totalWTTKgCO2e + totalTTWKgCO2e

	const licenses = [...new Set(legs.flatMap((leg) => leg.licenses))].toSorted()
	const uncertaintyFlags = [...new Set(legs.flatMap((leg) => leg.uncertaintyFlags))].toSorted()
	const containsODbLDerivedData = legs.some((leg) => leg.containsODbLDerivedData)

	return {
		laneID: input.laneID,
		description: input.description,
		cargoMassTonnes: input.cargoMassTonnes,
		factorTableID: deps.factorTable.id,
		factorTableSource: deps.factorTable.source,
		factorTableVersion: deps.factorTable.version,
		factorTableLicense: deps.factorTable.license,
		totalSFDKm: roundTo(totalSFDKm, ROUND_DISTANCE_SCALE),
		totalTonneKm: roundTo(totalTonneKm, ROUND_DISTANCE_SCALE),
		totalWTTKgCO2e: roundTo(totalWTTKgCO2e, ROUND_EMISSIONS_SCALE),
		totalTTWKgCO2e: roundTo(totalTTWKgCO2e, ROUND_EMISSIONS_SCALE),
		totalWTWKgCO2e: roundTo(totalWTWKgCO2e, ROUND_EMISSIONS_SCALE),
		licenses,
		containsODbLDerivedData,
		uncertaintyFlags,
		legs,
	}
}

/**
 * Renders a deterministic Markdown summary table for one or more calculated multimodal lanes.
 */
export function renderMultimodalReportMarkdown(reports: readonly MultimodalShipmentReport[]): string {
	const lines: string[] = [
		"| Lane | Cargo (t) | Legs | Total SFD (km) | WTT (kgCO2e) | TTW (kgCO2e) | WTW (kgCO2e) | ODbL |",
		"| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
	]

	for (const report of reports) {
		lines.push(
			`| ${report.laneID} | ${report.cargoMassTonnes} | ${report.legs.length} | ` +
				`${report.totalSFDKm.toFixed(1)} | ${report.totalWTTKgCO2e.toFixed(2)} | ` +
				`${report.totalTTWKgCO2e.toFixed(2)} | ${report.totalWTWKgCO2e.toFixed(2)} | ` +
				`${report.containsODbLDerivedData ? "yes" : "no"} |`
		)
	}

	return `${lines.join("\n")}\n`
}
