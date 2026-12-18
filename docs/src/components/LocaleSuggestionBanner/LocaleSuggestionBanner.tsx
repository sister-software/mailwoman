// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Dismissible client-side locale suggestion banner.
 *
 * Shown only when `navigator.languages` prefers another locale with a live translation.
 * Never redirects automatically.
 */

import { useLocation } from "@docusaurus/router"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { usePluginData } from "@docusaurus/useGlobalData"
import { getBestMatchLocale } from "@mailwoman/core/locale/display"
import type { I18nManifestGlobalData } from "@site/plugins/i18n-manifest/plugin.ts"
import { buildLocalePathname, stripLocalePrefix } from "@site/src/shared/locale-path.ts"
import { type ReactNode, useSyncExternalStore } from "react"

import rawMessages from "./messages.json"

import styles from "./styles.module.css"

const DISMISSED_KEY = "mailwoman.docs.localeBanner.dismissed"

interface BannerCopy {
	prompt: string
	action: string
	dismiss: string
}

const SUGGESTION_COPY = rawMessages as Record<string, BannerCopy>
const listeners = new Set<() => void>()

function subscribeBannerStore(listener: () => void): () => void {
	listeners.add(listener)

	return () => {
		listeners.delete(listener)
	}
}

function readClientBannerState(): string {
	try {
		if (globalThis.localStorage?.getItem(DISMISSED_KEY) === "1") return "dismissed"
	} catch {
		// Blocked storage keeps the banner ephemeral.
	}

	const preferred =
		globalThis.navigator?.languages ?? (globalThis.navigator?.language ? [globalThis.navigator.language] : [])

	return preferred.join(",")
}

function readServerBannerState(): string {
	return "ssr"
}

function resolveSuggestedLocale(
	preferredHeader: string,
	currentLocale: string,
	defaultLocale: string,
	locales: readonly string[],
	translatedMap: Record<string, string[]>,
	canonicalPath: string
): string | null {
	if (preferredHeader === "ssr" || preferredHeader === "dismissed" || !preferredHeader) return null

	for (const raw of preferredHeader.split(",")) {
		const candidate = getBestMatchLocale(raw, locales, defaultLocale)

		if (!candidate) continue

		if (candidate === currentLocale) return null

		const hasTranslation = candidate === defaultLocale || (translatedMap[candidate] ?? []).includes(canonicalPath)

		if (hasTranslation) return candidate
	}

	return null
}

export function LocaleSuggestionBanner(): ReactNode {
	const {
		i18n: { currentLocale, defaultLocale, locales, localeConfigs },
	} = useDocusaurusContext()

	const { pathname } = useLocation()
	const manifest = usePluginData("mailwoman-i18n-manifest") as I18nManifestGlobalData | undefined
	const clientState = useSyncExternalStore(subscribeBannerStore, readClientBannerState, readServerBannerState)

	const canonicalPath = stripLocalePrefix(pathname, currentLocale, defaultLocale)
	const translatedMap = manifest?.translatedRoutesByLocale ?? {}

	const suggestedLocale = resolveSuggestedLocale(
		clientState,
		currentLocale,
		defaultLocale,
		locales,
		translatedMap,
		canonicalPath
	)

	if (!suggestedLocale) return null

	const targetHref = buildLocalePathname(suggestedLocale, defaultLocale, canonicalPath)

	// country-branch: banner copy defaults to English when a locale lacks a custom prompt entry
	const copy = SUGGESTION_COPY[suggestedLocale] ?? SUGGESTION_COPY["en"]!

	const dismiss = () => {
		try {
			globalThis.localStorage?.setItem(DISMISSED_KEY, "1")
		} catch {
			// Ignore storage errors.
		}

		for (const listener of listeners) {
			listener()
		}
	}

	const suggestedDir = localeConfigs[suggestedLocale]?.direction ?? "ltr"

	return (
		<aside className={styles.banner} lang={suggestedLocale} dir={suggestedDir} role="region" aria-label={copy.prompt}>
			<a className={styles.bannerLink} href={targetHref}>
				{copy.action}
			</a>
			<button type="button" className={styles.dismiss} onClick={dismiss}>
				{copy.dismiss}
			</button>
		</aside>
	)
}
