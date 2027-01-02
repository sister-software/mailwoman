// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared link, click-guard, and GeoJSON identifier helpers across React and Earth panels.
 */

import type { MouseEvent } from "react"

const WIKIDATA_QID = /^Q\d+$/u

/**
 * Structural subset of a MapLibre GeoJSON feature read by identifier helpers.
 */
export interface FeatureWithProperties {
	readonly properties?: Record<string, unknown> | null
}

/**
 * Builds the canonical place permalink query URL for a Who's On First record.
 */
export function wofPermalink(name: string, wofID: number): string {
	return `/?q=${encodeURIComponent(name)}&place=wof:${wofID}`
}

/**
 * Returns `true` for unmodified left-clicks suitable for client-side navigation.
 */
export function isPlainPrimaryClick(event: MouseEvent<HTMLAnchorElement>): boolean {
	return (
		event.button === 0 &&
		!event.defaultPrevented &&
		!event.metaKey &&
		!event.ctrlKey &&
		!event.altKey &&
		!event.shiftKey
	)
}

/**
 * Reads a validated Wikidata QID (`Q12345`) from `wikidata` or `wd:id`.
 */
export function readFeatureQID(feature: FeatureWithProperties): string | null {
	const value = feature.properties?.wikidata ?? feature.properties?.["wd:id"]

	if (typeof value !== "string") return null

	const trimmed = value.trim()

	return WIKIDATA_QID.test(trimmed) ? trimmed : null
}

/**
 * Reads a positive safe integer Who's On First ID from `wof:id`, `wof_id`, or `spr_id`.
 */
export function readFeatureWOFID(feature: FeatureWithProperties): number | null {
	for (const key of ["wof:id", "wof_id", "spr_id"] as const) {
		const raw = feature.properties?.[key]
		const numeric = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/u.test(raw) ? Number(raw) : null

		if (numeric != null && Number.isSafeInteger(numeric) && numeric > 0) return numeric
	}

	return null
}
