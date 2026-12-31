// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure deterministic solar ephemeris (NOAA / Jean Meeus low-precision algorithm)
 * and coordinate projections for Mailwoman Earth's WebGL2 shaders and MapLibre lighting APIs.
 */

import { clamp, smoothstep } from "@mailwoman/core/math/numeric"

import type { SolarState } from "#look/types"

const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI
const MS_PER_DAY = 86_400_000
const JULIAN_UNIX_EPOCH = 2_440_587.5
const JULIAN_J2000 = 2_451_545
const DAYS_PER_JULIAN_CENTURY = 36_525
const MIN_ZENITH_SIN = 1e-6

/**
 * Default shadow scale calibrated so the baseline NW sun (`azimuth 320.7°`, `elevation 44.6°`)
 * produces `shadowDirMercator = [0.36, 0.44]`, matching `compact-buildings/shader.ts`.
 */
const DEFAULT_SHADOW_LENGTH_SCALE = 0.56
const MIN_SHADOW_Z = 0.25
const MAX_SHADOW_EXTENT = 2.2
const HORIZON_FADE_END_DEG = 8

function normalizeDegrees(deg: number): number {
	const mod = deg % 360

	return mod < 0 ? mod + 360 : mod
}

/**
 * Converts solar azimuth (clockwise from north) and elevation (degrees above horizon)
 * into unit vectors and clamped MapLibre lighting parameters.
 */
export function solarStateFromAngles(azimuthDeg: number, elevationDeg: number): SolarState {
	const az = normalizeDegrees(azimuthDeg)
	const el = clamp(elevationDeg, -90, 90)
	const azRad = az * DEG_TO_RAD
	const elRad = el * DEG_TO_RAD
	const cosEl = Math.cos(elRad)
	const sinEl = Math.sin(elRad)

	// In Mercator tile space +X points east, +Y points south, +Z points up.
	const sunMercX = Math.sin(azRad) * cosEl
	const sunMercY = -Math.cos(azRad) * cosEl
	const sunMercZ = sinEl

	// In local tree space +X points east, +Y points north, +Z points up.
	const sunTreeX = sunMercX
	const sunTreeY = -sunMercY
	const sunTreeZ = sunMercZ

	// Shadows cast opposite the horizontal sun vector, clamped at grazing elevations.
	const denomZ = Math.max(sunMercZ, MIN_SHADOW_Z)
	const rawShadowX = (-sunMercX / denomZ) * DEFAULT_SHADOW_LENGTH_SCALE
	const rawShadowY = (-sunMercY / denomZ) * DEFAULT_SHADOW_LENGTH_SCALE
	const shadowLen = Math.hypot(rawShadowX, rawShadowY)
	const shadowClamp = shadowLen > MAX_SHADOW_EXTENT ? MAX_SHADOW_EXTENT / shadowLen : 1

	const visibility = smoothstep(0, HORIZON_FADE_END_DEG, el)

	return {
		azimuthDeg: az,
		elevationDeg: el,
		sunDirMercator: [sunMercX, sunMercY, sunMercZ],
		sunDirTree: [sunTreeX, sunTreeY, sunTreeZ],
		shadowDirMercator: [rawShadowX * shadowClamp, rawShadowY * shadowClamp],
		shadowVisibility: visibility,
		hillshadeAltitudeDeg: clamp(el, 0, 90),
		hillshadeWeight: visibility,
		mapLibreLightPosition: [1.15, az, clamp(90 - el, 0, 180)],
	}
}

/**
 * Computes solar azimuth and elevation at `(latDeg, lonDeg)` for `date` (UTC instant)
 * using the NOAA low-precision solar position equations (accurate within ~0.05 degrees).
 */
export function computeSolarPosition(date: Date, latDeg: number, lonDeg: number): SolarState {
	const jd = date.getTime() / MS_PER_DAY + JULIAN_UNIX_EPOCH
	const t = (jd - JULIAN_J2000) / DAYS_PER_JULIAN_CENTURY

	// Geometric mean longitude and anomaly of the sun (degrees).
	const l0 = normalizeDegrees(280.46646 + t * (36_000.76983 + 0.0003032 * t))
	const m = 357.52911 + t * (35_999.05029 - 0.0001537 * t)
	const mRad = m * DEG_TO_RAD
	const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)

	const sunEqCenter =
		Math.sin(mRad) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
		Math.sin(2 * mRad) * (0.019993 - 0.000101 * t) +
		Math.sin(3 * mRad) * 0.000289

	const trueLong = l0 + sunEqCenter
	const omega = 125.04 - 1934.136 * t
	const apparentLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG_TO_RAD)

	// Mean and corrected obliquity of the ecliptic (degrees).
	const meanObliq = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60
	const obliqCorr = meanObliq + 0.00256 * Math.cos(omega * DEG_TO_RAD)
	const obliqRad = obliqCorr * DEG_TO_RAD

	const sinDecl = Math.sin(obliqRad) * Math.sin(apparentLong * DEG_TO_RAD)
	const declRad = Math.asin(clamp(sinDecl, -1, 1))

	const y = Math.tan(obliqRad / 2) ** 2
	const l0Rad = l0 * DEG_TO_RAD

	const eqTimeMin =
		4 *
		RAD_TO_DEG *
		(y * Math.sin(2 * l0Rad) -
			2 * e * Math.sin(mRad) +
			4 * e * y * Math.sin(mRad) * Math.cos(2 * l0Rad) -
			0.5 * y * y * Math.sin(4 * l0Rad) -
			1.25 * e * e * Math.sin(2 * mRad))

	const utcMinutes =
		date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60 + date.getUTCMilliseconds() / 60_000

	const trueSolarTimeMin = (((utcMinutes + eqTimeMin + 4 * lonDeg) % 1440) + 1440) % 1440
	const hourAngleDeg = trueSolarTimeMin / 4 < 0 ? trueSolarTimeMin / 4 + 180 : trueSolarTimeMin / 4 - 180
	const hourAngleRad = hourAngleDeg * DEG_TO_RAD

	const latRad = clamp(latDeg, -89.999, 89.999) * DEG_TO_RAD

	const cosZenith = clamp(
		Math.sin(latRad) * Math.sin(declRad) + Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad),
		-1,
		1
	)

	const zenithRad = Math.acos(cosZenith)
	const elevationDeg = 90 - zenithRad * RAD_TO_DEG

	const sinZenith = Math.sin(zenithRad)
	let azimuthDeg = 180

	if (sinZenith > MIN_ZENITH_SIN) {
		const cosAz = clamp((Math.sin(latRad) * cosZenith - Math.sin(declRad)) / (Math.cos(latRad) * sinZenith), -1, 1)

		const baseAz = Math.acos(cosAz) * RAD_TO_DEG
		azimuthDeg = hourAngleDeg > 0 ? normalizeDegrees(baseAz + 180) : normalizeDegrees(540 - baseAz)
	}

	return solarStateFromAngles(azimuthDeg, elevationDeg)
}
