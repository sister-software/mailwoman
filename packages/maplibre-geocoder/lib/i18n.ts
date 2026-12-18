// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lightweight JSON-catalog localization for `@mailwoman/maplibre-geocoder`.
 */

import deCatalog from "./locales/de.json" with { type: "json" }
import enCatalog from "./locales/en.json" with { type: "json" }
import esCatalog from "./locales/es.json" with { type: "json" }
import frCatalog from "./locales/fr.json" with { type: "json" }
import jaCatalog from "./locales/ja.json" with { type: "json" }

/**
 * Bundled BCP 47 locales for `@mailwoman/maplibre-geocoder`.
 */
export const MAPLIBRE_GEOCODER_LOCALES = ["en", "de", "fr", "es", "ja"] as const

/**
 * Supported bundled geocoder control locale tag.
 */
export type MapLibreGeocoderLocale = (typeof MAPLIBRE_GEOCODER_LOCALES)[number]

/**
 * Message catalog for {@link MailwomanGeocoderControl}.
 */
export type MapLibreGeocoderMessages = typeof enCatalog

const CATALOGS: Record<MapLibreGeocoderLocale, MapLibreGeocoderMessages> = {
	en: enCatalog,
	de: deCatalog,
	fr: frCatalog,
	es: esCatalog,
	ja: jaCatalog,
}

/**
 * Resolves a BCP 47 locale tag and optional per-key overrides into a complete message catalog.
 */
export function resolveGeocoderMessages(
	locale?: string | null,
	overrides?: Partial<MapLibreGeocoderMessages>
): MapLibreGeocoderMessages {
	let matched: MapLibreGeocoderLocale = "en"

	if (locale) {
		const normalized = locale.trim().toLowerCase()

		if (normalized in CATALOGS) {
			matched = normalized as MapLibreGeocoderLocale
		} else {
			const base = normalized.split("-")[0] ?? ""

			if (base in CATALOGS) {
				matched = base as MapLibreGeocoderLocale
			}
		}
	}

	const base = CATALOGS[matched]

	return overrides ? { ...base, ...overrides } : base
}
