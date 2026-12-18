// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Swizzled language switcher dropdown for `trailingSlash: false` sites.
 *
 * Stock Docusaurus `useAlternatePageUtils` strips `siteConfig.baseUrl` with `replace`.
 * A bare locale root (`/ja`) misses that match and emits `//ja` for English.
 */

import { useLocation } from "@docusaurus/router"
import { mergeSearchStrings, useHistorySelector } from "@docusaurus/theme-common"
import { translate } from "@docusaurus/Translate"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { formatLocaleDisplayNames, formatRelativeLocaleDisplayName } from "@mailwoman/core/locale/display"
import { buildLocalePathname, stripLocalePrefix } from "@site/src/shared/locale-path.ts"
import IconLanguage from "@theme/Icon/Language"
import DropdownNavbarItem from "@theme/NavbarItem/DropdownNavbarItem"
import type { Props } from "@theme/NavbarItem/LocaleDropdownNavbarItem"
import type { ReactNode } from "react"

import styles from "./styles.module.css"

export default function LocaleDropdownNavbarItem({
	mobile,
	dropdownItemsBefore,
	dropdownItemsAfter,
	queryString,
	...props
}: Props): ReactNode {
	const {
		siteConfig,
		i18n: { currentLocale, defaultLocale, locales, localeConfigs },
	} = useDocusaurusContext()

	const { pathname } = useLocation()
	const search = useHistorySelector((history) => history.location.search)
	const hash = useHistorySelector((history) => history.location.hash)
	const canonicalPath = stripLocalePrefix(pathname, currentLocale, defaultLocale)
	const finalSearch = mergeSearchStrings([search, queryString], "append")

	const sortedDisplayLocales = formatLocaleDisplayNames(currentLocale, locales)

	const localeItems = sortedDisplayLocales.map(([locale, localizedName, relativeName]) => {
		const config = localeConfigs[locale]

		if (!config) {
			throw new Error(`Missing localeConfig for locale=${locale}`)
		}

		const targetPathname = buildLocalePathname(locale, defaultLocale, canonicalPath)

		const baseTarget =
			config.url === siteConfig.url
				? `pathname://${targetPathname}`
				: `${config.url.replace(/\/+$/, "")}${targetPathname}`

		return {
			label: formatRelativeLocaleDisplayName(localizedName, relativeName),
			lang: config.htmlLang,
			to: `${baseTarget}${finalSearch}${hash}`,
			target: "_self",
			autoAddBaseUrl: false,
			className: locale === currentLocale ? (mobile ? "menu__link--active" : "dropdown__link--active") : "",
		}
	})

	const items = [...dropdownItemsBefore, ...localeItems, ...dropdownItemsAfter]

	const dropdownLabel = mobile
		? translate({
				message: "Languages",
				id: "theme.navbar.mobileLanguageDropdown.label",
				description: "The label for the mobile language switcher dropdown",
			})
		: (localeConfigs[currentLocale]?.label ?? currentLocale)

	return (
		<DropdownNavbarItem
			{...props}
			mobile={mobile}
			label={
				<>
					<IconLanguage className={styles.iconLanguage} />
					{dropdownLabel}
				</>
			}
			items={items}
		/>
	)
}
