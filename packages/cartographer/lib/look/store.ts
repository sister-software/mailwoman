// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Framework-agnostic reactive store holding Earth's active `LookConfig` and resolved solar state.
 *
 * Imports zero DOM, React, or `zod` modules so regular Earth loads pay minimal bundle overhead.
 */

import { prettyJSON } from "@mailwoman/core/values/json"

import { GUIDE_DAY_SUN_AZIMUTH_DEG, GUIDE_DAY_SUN_ELEVATION_DEG, LOOK_PRESETS } from "#look/presets"
import { computeSolarPosition, solarStateFromAngles } from "#look/solar"
import {
	type LookConfig,
	type LookConfigPatch,
	LookPresetName,
	LookTemporalMode,
	type ResolvedSceneLook,
	type SolarState,
} from "#look/types"
import { hexToLinearRGB } from "#styles/color"

/**
 * Listener invoked whenever the active look configuration or resolved solar state changes.
 */
export type SceneLookListener = (resolved: ResolvedSceneLook) => void

interface ViewportCenter {
	readonly lat: number
	readonly lon: number
}

const DEFAULT_CENTER: ViewportCenter = { lat: 40.7128, lon: -74.006 }

/**
 * Minimum geographic move in degrees before clock-mode solar angles recompute.
 */
const CENTER_UPDATE_THRESHOLD_DEG = 0.01

function resolveSolar(config: LookConfig, center: ViewportCenter): SolarState {
	if (config.temporal.mode === LookTemporalMode.Clock) {
		const timestamp = config.temporal.isoDateTime ? new Date(config.temporal.isoDateTime) : new Date()
		const validDate = Number.isNaN(timestamp.getTime()) ? new Date() : timestamp

		return computeSolarPosition(validDate, center.lat, center.lon)
	}

	return solarStateFromAngles(
		config.temporal.manualAzimuthDeg ?? GUIDE_DAY_SUN_AZIMUTH_DEG,
		config.temporal.manualElevationDeg ?? GUIDE_DAY_SUN_ELEVATION_DEG
	)
}

function buildResolvedLook(config: LookConfig, center: ViewportCenter): ResolvedSceneLook {
	return {
		config,
		center,
		solar: resolveSolar(config, center),
		hazeRGB: hexToLinearRGB(config.atmosphere.hazeColor),
		keyRGB: hexToLinearRGB(config.lighting.keyColor),
		shadowRGB: hexToLinearRGB(config.lighting.shadowColor),
		groundShadowRGB: hexToLinearRGB(config.lighting.groundShadowColor),
	}
}

/**
 * Headless state container synchronizing solar time, atmosphere, and scene shading
 * across MapLibre controls and custom WebGL2 layers.
 */
export class SceneLookStore {
	#config: LookConfig
	#center: ViewportCenter
	#resolved: ResolvedSceneLook
	readonly #listeners = new Set<SceneLookListener>()

	constructor(initial: LookConfig = LOOK_PRESETS[LookPresetName.GuideDay], center: ViewportCenter = DEFAULT_CENTER) {
		this.#config = initial
		this.#center = center
		this.#resolved = buildResolvedLook(initial, center)
	}

	/**
	 * Current immutable look configuration.
	 */
	get config(): LookConfig {
		return this.#config
	}

	/**
	 * Current frame-ready resolved solar vectors and RGB uniforms.
	 */
	get resolved(): ResolvedSceneLook {
		return this.#resolved
	}

	/**
	 * Registers a listener for look and solar updates, returning an unsubscribe function.
	 */
	subscribe(listener: SceneLookListener): () => void {
		this.#listeners.add(listener)

		return () => {
			this.#listeners.delete(listener)
		}
	}

	/**
	 * Applies a shallow-merged patch to the active look configuration and notifies subscribers.
	 */
	update(patch: LookConfigPatch): void {
		this.#config = {
			...this.#config,
			...(patch.name != null ? { name: patch.name } : {}),
			...(patch.temporal ? { temporal: { ...this.#config.temporal, ...patch.temporal } } : {}),
			...(patch.lighting ? { lighting: { ...this.#config.lighting, ...patch.lighting } } : {}),
			...(patch.atmosphere ? { atmosphere: { ...this.#config.atmosphere, ...patch.atmosphere } } : {}),
			...(patch.buildings ? { buildings: { ...this.#config.buildings, ...patch.buildings } } : {}),
			...(patch.foliage ? { foliage: { ...this.#config.foliage, ...patch.foliage } } : {}),
			...(patch.roads ? { roads: { ...this.#config.roads, ...patch.roads } } : {}),
			...(patch.transitions ? { transitions: { ...this.#config.transitions, ...patch.transitions } } : {}),
		}

		this.#recomputeAndEmit()
	}

	/**
	 * Replaces the active configuration with a built-in preset from `LOOK_PRESETS`.
	 */
	applyPreset(preset: LookPresetName): void {
		this.#config = LOOK_PRESETS[preset]
		this.#recomputeAndEmit()
	}

	/**
	 * Replaces the active configuration with a validated `LookConfig` object (for example from JSON import).
	 */
	applyValidatedConfig(config: LookConfig): void {
		this.#config = config
		this.#recomputeAndEmit()
	}

	/**
	 * Updates the geographic viewport center used for clock-mode solar calculations.
	 *
	 * Skips notification when the center moved by less than 0.01 degrees or when solar mode is manual.
	 */
	setCenter(lat: number, lon: number): void {
		if (
			Math.abs(lat - this.#center.lat) < CENTER_UPDATE_THRESHOLD_DEG &&
			Math.abs(lon - this.#center.lon) < CENTER_UPDATE_THRESHOLD_DEG
		) {
			return
		}

		this.#center = { lat, lon }

		if (this.#config.temporal.mode === LookTemporalMode.Clock) {
			this.#recomputeAndEmit()
		}
	}

	/**
	 * Restores the baseline `guide-day` preset.
	 */
	reset(): void {
		this.applyPreset(LookPresetName.GuideDay)
	}

	/**
	 * Serializes the active `LookConfig` as formatted JSON.
	 */
	toJSON(): string {
		return prettyJSON(this.#config)
	}

	#recomputeAndEmit(): void {
		this.#resolved = buildResolvedLook(this.#config, this.#center)

		for (const listener of this.#listeners) {
			listener(this.#resolved)
		}
	}
}
