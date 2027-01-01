// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared ISO 19160-1 and K-Address normalization primitives for partner countries
 * (`BW`, `ET`, `KG`, `MN`, `TZ`, `UZ`) and South Korea's domestic Juso register.
 *
 * Hangul, CP949, and Korean domestic residency rules stay isolated under `packages/corpus/lib/kr/`.
 * This module shares building-number formatting, postcode normalization, grid-code cleanup,
 * lifecycle mapping, and sovereign `build-local` tier guards.
 */

import { kAddressConventionFor } from "@mailwoman/codex/k-address/conventions"
import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { LayerTier } from "@mailwoman/license/publication"

/**
 * South Korea's domestic-only coordinate license identifier under Road Name
 * Address Act Article 25(10) (`도로명주소법 제25조 제10항`).
 *
 * This identifier applies to South Korean domestic spatial products only.
 * It must never be attached to recipient-country K-Address registers.
 *
 * @public
 */
export const KR_DOMESTIC_COORDINATES_LICENSE = "LicenseRef-KR-Juso-Coordinates-Domestic-Only"

/**
 * Default layer tier for sovereign K-Address register builds whose terms haven't
 * been elected for public redistribution.
 *
 * @public
 */
export const K_ADDRESS_DEFAULT_TIER: LayerTier = LayerTier.BuildLocal

/**
 * Shortest valid compact national grid code or Open Location Code (such as a 4-character OLC prefix).
 */
const MIN_GRID_CODE_LENGTH = 4

/**
 * Normalizes whitespace and trims an optional string field, returning `null` when absent or empty.
 *
 * @public
 */
export function cleanKAddressText(value: unknown): string | null {
	if (typeof value !== "string") return null

	const trimmed = value.replaceAll(/\s+/gu, " ").trim()

	return trimmed.length ? trimmed : null
}

/**
 * Formats a primary and optional secondary building or lot number as `<main>` or `<main>-<sub>`.
 *
 * Strips leading zeroes from numeric parts (`"0094"`, `"0000"` -> `"94"`; `"0094"`, `"0002"` -> `"94-2"`),
 * preserves `"0"` when `main` consists solely of zeroes, and keeps alphanumeric suffixes (`"12A"`).
 *
 * @public
 */
export function formatKAddressBuildingNumber(main: string, sub?: string | null): string {
	const cleanedMain = main.trim()

	if (!cleanedMain) return ""

	const head = /^\d+$/u.test(cleanedMain) ? cleanedMain.replace(/^0+/u, "") || "0" : cleanedMain
	const cleanedSub = sub?.trim() ?? ""

	if (!cleanedSub) return head

	const tail = /^\d+$/u.test(cleanedSub) ? cleanedSub.replace(/^0+/u, "") : cleanedSub

	return tail && tail !== "0" ? `${head}-${tail}` : head
}

/**
 * Normalizes an ISO 19160 / K-Address national grid code or Open Location Code (Plus Code).
 *
 * Collapses whitespace, uppercases ASCII letters, and rejects strings shorter than four characters.
 *
 * @public
 */
export function normalizeKAddressGridCode(raw: string | null | undefined): string | null {
	const cleaned = cleanKAddressText(raw)

	if (!cleaned) return null

	const compact = cleaned.replaceAll(/\s+/gu, "").toUpperCase()

	return compact.length >= MIN_GRID_CODE_LENGTH ? compact : null
}

/**
 * Normalizes and validates a postcode against the partner country's codex convention.
 *
 * Returns `null` when the country operates no postcode (such as Botswana) or
 * when the value doesn't match the country's registered pattern.
 *
 * @public
 */
export function normalizeKAddressPostcode(raw: string | null | undefined, countryCode: string): string | null {
	const cleaned = cleanKAddressText(raw)

	if (!cleaned) return null

	const compact = cleaned.replaceAll(/\s+/gu, "")
	const convention = kAddressConventionFor(countryCode)

	if (convention) {
		if (!convention.postcodePattern) return null

		return convention.postcodePattern.test(compact) ? compact : null
	}

	return compact
}

/**
 * Maps an ISO 19160-1 lifecycle status string to Mailwoman's {@link AddressLifecycleStatus}.
 *
 * @public
 */
export function mapISO19160LifecycleStatus(raw: string | null | undefined): AddressLifecycleStatus {
	const value = cleanKAddressText(raw)?.toLowerCase()

	if (!value) return AddressLifecycleStatus.Current

	if (value === "current" || value === "active" || value === "valid" || value === "official") {
		return AddressLifecycleStatus.Current
	}

	if (value === "retired" || value === "obsolete" || value === "inactive" || value === "abolished") {
		return AddressLifecycleStatus.Retired
	}

	if (value === "historical" || value === "historic" || value === "former" || value === "legacy") {
		return AddressLifecycleStatus.Historical
	}

	if (value === "proposed" || value === "reserved" || value === "planned" || value === "provisional") {
		return AddressLifecycleStatus.Reserved
	}

	return AddressLifecycleStatus.Unknown
}

/**
 * Parameters checked by {@link assertSovereignBuildTier}.
 *
 * @public
 */
export interface SovereignBuildTierCheck {
	/**
	 * ISO 3166-1 alpha-2 country code of the register being ingested.
	 */
	country: string
	/**
	 * Requested layer tier (`"build-local"`, `"private"`, or `"shipped"`).
	 */
	tier: LayerTier
	/**
	 * Optional license expression stamped onto the layer manifest.
	 */
	licenseExpression?: string | null
	/**
	 * Whether primary publisher terms have been archived and elected for public `shipped` builds.
	 */
	hasElectedShippedLicense?: boolean
}

/**
 * Enforces sovereign hosting separation for K-Address partner country builds.
 *
 * Refuses two invalid states:
 * - A build that attaches South Korea's domestic export restriction
 *   (`LicenseRef-KR-Juso-Coordinates-Domestic-Only`) to any K-Address recipient
 *   country (`BW`, `ET`, `KG`, `MN`, `TZ`, `UZ`).
 * - A build that requests tier `"shipped"` for a K-Address partner country
 *   without an elected permissive license.
 *
 * Allows `"build-local"` and `"private"` tiers for sovereign in-country builds.
 *
 * @public
 */
export function assertSovereignBuildTier(check: SovereignBuildTierCheck): void {
	const code = check.country.trim().toUpperCase()
	const convention = kAddressConventionFor(code)

	if (convention && check.licenseExpression === KR_DOMESTIC_COORDINATES_LICENSE) {
		throw new Error(
			`${code} (${convention.name}) is governed by its own national law, not South Korea's ` +
				`${KR_DOMESTIC_COORDINATES_LICENSE} export restriction.`
		)
	}

	if (convention && check.tier === LayerTier.Shipped && !check.hasElectedShippedLicense) {
		throw new Error(
			`${code} (${convention.name}) has no elected shipped license; use tier "build-local" or "private" ` +
				`for sovereign hosting until primary national publisher terms are archived and elected.`
		)
	}
}
