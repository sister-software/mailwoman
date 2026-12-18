// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lightweight JSON-catalog localization for `@mailwoman/maplibre-geocoder`.
 */

import { getBestMatchLocale } from "@mailwoman/core/locale/display"

import arCatalog from "./locales/ar.json" with { type: "json" }
import deCatalog from "./locales/de.json" with { type: "json" }
import enCatalog from "./locales/en.json" with { type: "json" }
import esCatalog from "./locales/es.json" with { type: "json" }
import frCatalog from "./locales/fr.json" with { type: "json" }
import itCatalog from "./locales/it.json" with { type: "json" }
import jaCatalog from "./locales/ja.json" with { type: "json" }
import koCatalog from "./locales/ko.json" with { type: "json" }
import ptBRCatalog from "./locales/pt-BR.json" with { type: "json" }
import zhHansCatalog from "./locales/zh-Hans.json" with { type: "json" }
import zhHantCatalog from "./locales/zh-Hant.json" with { type: "json" }

/**
 * Bundled BCP 47 locales for `@mailwoman/maplibre-geocoder`.
 */
export const MAPLIBRE_GEOCODER_LOCALES = [
	"en",
	"de",
	"es",
	"fr",
	"it",
	"pt-BR",
	"ar",
	"zh-Hans",
	"zh-Hant",
	"ja",
	"ko",
] as const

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
	es: esCatalog,
	fr: frCatalog,
	it: itCatalog,
	"pt-BR": ptBRCatalog,
	ar: arCatalog,
	"zh-Hans": zhHansCatalog,
	"zh-Hant": zhHantCatalog,
	ja: jaCatalog,
	ko: koCatalog,
}

/**
 * Resolves a BCP 47 locale tag and optional per-key overrides into a complete message catalog.
 */
export function resolveGeocoderMessages(
	locale?: string | null,
	overrides?: Partial<MapLibreGeocoderMessages>
): MapLibreGeocoderMessages {
	const matched: MapLibreGeocoderLocale =
		(locale ? getBestMatchLocale(locale, MAPLIBRE_GEOCODER_LOCALES) : null) ?? "en"

	const base = CATALOGS[matched]

	return overrides ? { ...base, ...overrides } : base
}
