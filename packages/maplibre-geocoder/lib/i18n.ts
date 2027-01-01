// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Lightweight JSON-catalog localization for `@mailwoman/maplibre-geocoder`.
 */

import { MAILWOMAN_UI_LOCALES, type MailwomanUILocale } from "@mailwoman/sdk"
import { getBestMatchLocale } from "@mailwoman/sdk/locale/display"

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
 * Message catalog for {@link MailwomanGeocoderControl}.
 */
export type MapLibreGeocoderMessages = typeof enCatalog

const CATALOGS: Record<MailwomanUILocale, MapLibreGeocoderMessages> = {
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
	const matched: MailwomanUILocale = (locale ? getBestMatchLocale(locale, MAILWOMAN_UI_LOCALES) : null) ?? "en"

	const base = CATALOGS[matched]

	return overrides ? { ...base, ...overrides } : base
}
