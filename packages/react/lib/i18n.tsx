// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lightweight zero-dependency JSON-catalog localization for `@mailwoman/react`.
 *
 * Supplies `<MailwomanI18nProvider>`, `useMailwomanI18n`, full-sentence `{placeholder}`
 * formatting, native `Intl.NumberFormat` formatting, and BCP 47 locale matching.
 */

import { findSupportedLocale } from "@mailwoman/core/locale/display"
import { createContext, type ReactNode, useContext, useMemo } from "react"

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
 * Canonical BCP 47 UI locale tags bundled with `@mailwoman/react`.
 */
export const MAILWOMAN_UI_LOCALES = [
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
 * Supported bundled UI locale tag.
 */
export type MailwomanUILocale = (typeof MAILWOMAN_UI_LOCALES)[number]

/**
 * Full message catalog shape for `@mailwoman/react`.
 */
export type MailwomanUIMessages = typeof enCatalog

/**
 * Key of a localized UI string in {@link MailwomanUIMessages}.
 */
export type MailwomanUIMessageKey = keyof MailwomanUIMessages

const CATALOGS: Record<MailwomanUILocale, MailwomanUIMessages> = {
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

const STORAGE_KEY = "mailwoman.ui.locale"

/**
 * Resolves a BCP 47 tag or ordered candidate list to a supported bundled locale, defaulting to `"en"`.
 */
export function resolveMailwomanLocale(candidates?: string | readonly string[] | null): MailwomanUILocale {
	if (!candidates) return "en"

	const list = typeof candidates === "string" ? [candidates] : candidates

	return findSupportedLocale(list, MAILWOMAN_UI_LOCALES) ?? "en"
}

/**
 * Resolves the active browser locale using `?lang=` -> `localStorage` -> `navigator.languages` -> `"en"`.
 */
export function resolveBrowserMailwomanLocale(): MailwomanUILocale {
	const candidates: string[] = []

	if (globalThis.location != null) {
		const queryLang = new URLSearchParams(globalThis.location.search).get("lang")

		if (queryLang) {
			candidates.push(queryLang)
		}
	}

	try {
		const stored = globalThis.localStorage?.getItem(STORAGE_KEY)

		if (stored) {
			candidates.push(stored)
		}
	} catch {
		// Private browsing or blocked storage falls through to navigator.languages.
	}

	if (globalThis.navigator != null) {
		if (Array.isArray(globalThis.navigator.languages)) {
			candidates.push(...globalThis.navigator.languages)
		} else if (globalThis.navigator.language) {
			candidates.push(globalThis.navigator.language)
		}
	}

	return resolveMailwomanLocale(candidates)
}

/**
 * Returns the bundled message catalog for `locale`, falling back to English.
 */
export function messagesForLocale(locale?: string | null): MailwomanUIMessages {
	return CATALOGS[resolveMailwomanLocale(locale)]
}

/**
 * Replaces `{key}` placeholders in a translated sentence template.
 */
export function formatMessage(template: string, values?: Record<string, string | number>): string {
	if (!values) return template

	return template.replaceAll(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) =>
		Object.hasOwn(values, key) ? String(values[key]) : match
	)
}

interface MailwomanI18nContextValue {
	locale: MailwomanUILocale
	messages: MailwomanUIMessages
}

const MailwomanI18nContext = createContext<MailwomanI18nContextValue>({
	locale: "en",
	messages: enCatalog,
})

/**
 * Props for {@link MailwomanI18nProvider}.
 */
export interface MailwomanI18nProviderProps {
	locale?: string
	messages?: Partial<MailwomanUIMessages>
	children: ReactNode
}

/**
 * Provides localized UI messages and the active BCP 47 locale to nested `@mailwoman/react` components.
 */
export function MailwomanI18nProvider({ locale, messages, children }: MailwomanI18nProviderProps): ReactNode {
	const resolved = resolveMailwomanLocale(locale)

	const value = useMemo<MailwomanI18nContextValue>(
		() => ({
			locale: resolved,
			messages: messages ? { ...CATALOGS[resolved], ...messages } : CATALOGS[resolved],
		}),
		[resolved, messages]
	)

	return <MailwomanI18nContext.Provider value={value}>{children}</MailwomanI18nContext.Provider>
}

/**
 * Reads the active locale, merged messages, formatter `t`, and `Intl.NumberFormat` helper.
 */
export function useMailwomanI18n(overrides?: Partial<MailwomanUIMessages>) {
	const context = useContext(MailwomanI18nContext)

	const messages = useMemo(
		() => (overrides ? { ...context.messages, ...overrides } : context.messages),
		[context.messages, overrides]
	)

	const t = (key: MailwomanUIMessageKey, values?: Record<string, string | number>): string =>
		formatMessage(messages[key], values)

	const formatNumber = (value: number, options?: Intl.NumberFormatOptions): string =>
		new Intl.NumberFormat(context.locale, options).format(value)

	return {
		locale: context.locale,
		messages,
		t,
		formatNumber,
	}
}
