// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Open-government default freight emission factor tables and external table validator.
 *
 * Uses UK DESNZ (OGL-UK-3.0) and US EPA (public domain) tables with zero proprietary GLEC IP.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import type { PathBuilderLike } from "path-ts"

import { type EmissionFactorEntry, type EmissionFactorTable, TransportMode } from "#tools/dev-tools/logistics/sfd/types"

const WTW_SUM_TOLERANCE_G_PER_TKM = 0.05

/**
 * UK Government (DESNZ / DEFRA) 2024 freight emission factors (`OGL-UK-3.0`).
 *
 * Publishes TTW and WTT values in `kgCO2e / tonne-km`, converted here to `gCO2e / tonne-km`.
 */
export const UK_DESNZ_2024_FACTORS: EmissionFactorTable = {
	id: "uk-desnz-2024",
	name: "UK Government GHG Conversion Factors for Company Reporting 2024 (Freighting Goods)",
	source: "UK Department for Energy Security and Net Zero (DESNZ)",
	version: "2024-v1.1",
	license: "OGL-UK-3.0",
	attribution: "Contains public sector information licensed under the Open Government Licence v3.0 (UK DESNZ 2024).",
	factors: [
		{
			mode: TransportMode.Road,
			vehicleClass: "hgv_articulated_diesel",
			unit: "gCO2e_per_tkm",
			wtt: 19.62,
			ttw: 79.42,
			wtw: 99.04,
			notes: "Articulated HGV (>33t) average laden diesel, TTW + WTT.",
		},
		{
			mode: TransportMode.Road,
			vehicleClass: "hgv_rigid_drayage",
			unit: "gCO2e_per_tkm",
			wtt: 50.84,
			ttw: 205.78,
			wtw: 256.62,
			notes: "Rigid HGV (>7.5-17t) average laden diesel for urban or port drayage.",
		},
		{
			mode: TransportMode.Sea,
			vehicleClass: "container_ship_average",
			unit: "gCO2e_per_tkm",
			wtt: 3.16,
			ttw: 16.12,
			wtw: 19.28,
			notes: "Container ship average (all sizes), HFO/VLSFO marine fuel.",
		},
		{
			mode: TransportMode.Sea,
			vehicleClass: "container_ship_ulcv",
			unit: "gCO2e_per_tkm",
			wtt: 2.38,
			ttw: 12.14,
			wtw: 14.52,
			notes: "Large container vessel (8,000+ TEU) deep-sea mainline.",
		},
		{
			mode: TransportMode.Air,
			vehicleClass: "air_cargo_long_haul",
			unit: "gCO2e_per_tkm",
			wtt: 132.45,
			ttw: 601.57,
			wtw: 734.02,
			notes: "International long-haul freight flight (without radiative forcing multiplier).",
		},
		{
			mode: TransportMode.Air,
			vehicleClass: "air_cargo_short_haul",
			unit: "gCO2e_per_tkm",
			wtt: 247.34,
			ttw: 1123.38,
			wtw: 1370.72,
			notes: "Short-haul freight flight (without radiative forcing multiplier).",
		},
		{
			mode: TransportMode.Rail,
			vehicleClass: "freight_train_average",
			unit: "gCO2e_per_tkm",
			wtt: 6.72,
			ttw: 27.82,
			wtw: 34.54,
			notes: "Freight train average traction mix.",
		},
	],
}

/**
 * US EPA GHG Emission Factors Hub 2024 freight factors (`LicenseRef-USGov-Public-Domain`).
 *
 * EPA Table 8 publishes TTW CO2e per short ton-mile, converted via `1.459972 tonne-km`.
 * Upstream WTT ratios follow GREET fuel-cycle shares (22% diesel/jet, 19% marine).
 */
export const US_EPA_2024_FACTORS: EmissionFactorTable = {
	id: "us-epa-2024",
	name: "US EPA GHG Emission Factors Hub 2024 (Table 8 Upstream/Downstream Transport)",
	source: "US Environmental Protection Agency",
	version: "2024-02",
	license: "LicenseRef-USGov-Public-Domain",
	attribution: "US EPA Center for Corporate Climate Leadership, GHG Emission Factors Hub (2024), US Public Domain.",
	factors: [
		{
			mode: TransportMode.Road,
			vehicleClass: "hgv_articulated_diesel",
			unit: "gCO2e_per_tkm",
			wtt: 25.43,
			ttw: 115.61,
			wtw: 141.04,
			notes: "EPA Table 8 Medium- and Heavy-Duty Truck (0.168 kg CO2e/short ton-mile TTW) + 22% WTT.",
		},
		{
			mode: TransportMode.Road,
			vehicleClass: "hgv_rigid_drayage",
			unit: "gCO2e_per_tkm",
			wtt: 25.43,
			ttw: 115.61,
			wtw: 141.04,
			notes: "EPA Table 8 Medium- and Heavy-Duty Truck default applied to drayage.",
		},
		{
			mode: TransportMode.Sea,
			vehicleClass: "container_ship_average",
			unit: "gCO2e_per_tkm",
			wtt: 10.69,
			ttw: 56.25,
			wtw: 66.94,
			notes: "EPA Table 8 Waterborne Craft (0.082 kg CO2e/short ton-mile TTW) + 19% WTT.",
		},
		{
			mode: TransportMode.Sea,
			vehicleClass: "container_ship_ulcv",
			unit: "gCO2e_per_tkm",
			wtt: 10.69,
			ttw: 56.25,
			wtw: 66.94,
			notes: "EPA Table 8 Waterborne Craft default (EPA does not disaggregate vessel TEU classes).",
		},
		{
			mode: TransportMode.Air,
			vehicleClass: "air_cargo_long_haul",
			unit: "gCO2e_per_tkm",
			wtt: 136.68,
			ttw: 621.25,
			wtw: 757.93,
			notes: "EPA Table 8 Aircraft (0.907 kg CO2e/short ton-mile TTW) + 22% WTT.",
		},
		{
			mode: TransportMode.Air,
			vehicleClass: "air_cargo_short_haul",
			unit: "gCO2e_per_tkm",
			wtt: 136.68,
			ttw: 621.25,
			wtw: 757.93,
			notes: "EPA Table 8 Aircraft default (EPA does not disaggregate air haul bands).",
		},
		{
			mode: TransportMode.Rail,
			vehicleClass: "freight_train_average",
			unit: "gCO2e_per_tkm",
			wtt: 3.31,
			ttw: 15.07,
			wtw: 18.38,
			notes: "EPA Table 8 Rail (0.022 kg CO2e/short ton-mile TTW) + 22% WTT.",
		},
	],
}

/**
 * Validates that an emission factor table has non-empty provenance and `wtt + ttw = wtw`.
 */
export function validateEmissionFactorTable(table: EmissionFactorTable): void {
	if (!table.id.trim() || !table.version.trim() || !table.license.trim()) {
		throw new Error("EmissionFactorTable requires non-empty id, version, and license")
	}

	if (!table.factors.length) {
		throw new Error(`EmissionFactorTable ${table.id} contains zero factor entries`)
	}

	for (const factor of table.factors) {
		if (factor.wtt < 0 || factor.ttw < 0 || factor.wtw < 0) {
			throw new Error(`EmissionFactorTable ${table.id} has negative factor for ${factor.mode}/${factor.vehicleClass}`)
		}

		const delta = Math.abs(factor.wtt + factor.ttw - factor.wtw)

		if (delta > WTW_SUM_TOLERANCE_G_PER_TKM) {
			throw new Error(
				`EmissionFactorTable ${table.id} violates WTT + TTW = WTW for ${factor.mode}/${factor.vehicleClass}: ` +
					`${factor.wtt} + ${factor.ttw} != ${factor.wtw}`
			)
		}
	}
}

/**
 * Loads and validates an external caller-supplied JSON emission factor table.
 */
export async function loadEmissionFactorTable(path: PathBuilderLike): Promise<EmissionFactorTable> {
	const table = await readLocalJSONFile<EmissionFactorTable>(path.toString())

	validateEmissionFactorTable(table)

	return table
}

/**
 * Finds the matching factor entry for `(mode, vehicleClass)` or throws when missing.
 */
export function selectEmissionFactor(
	table: EmissionFactorTable,
	mode: TransportMode,
	vehicleClass: string
): EmissionFactorEntry {
	const exact = table.factors.find((entry) => entry.mode === mode && entry.vehicleClass === vehicleClass)

	if (exact) return exact

	throw new Error(`EmissionFactorTable ${table.id} has no factor for mode=${mode}, vehicleClass=${vehicleClass}`)
}
