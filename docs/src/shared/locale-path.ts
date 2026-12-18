// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Strips the active non-default locale prefix from a URL pathname.
 *
 * Handles both bare locale roots (`/ja`) and trailing-slash roots (`/ja/`).
 * Prevents broken protocol-relative paths (`//ja`) under `trailingSlash: false`.
 */
export function stripLocalePrefix(pathname: string, currentLocale: string, defaultLocale: string): string {
	let path = pathname

	if (currentLocale !== defaultLocale) {
		const prefix = `/${currentLocale}`

		if (path === prefix || path === `${prefix}/`) {
			path = "/"
		} else if (path.startsWith(`${prefix}/`)) {
			path = path.slice(prefix.length)
		}
	}

	return path !== "/" ? path.replace(/\/+$/, "") : "/"
}

/**
 * Builds the root-relative pathname for a canonical route in the target locale.
 *
 * Locale roots end with a trailing slash (`/ja/`) so static hosts serve `index.html`.
 * Nested routes omit trailing slashes to match `trailingSlash: false`.
 */
export function buildLocalePathname(locale: string, defaultLocale: string, canonicalPath: string): string {
	if (locale === defaultLocale) {
		return canonicalPath === "/" ? "/" : canonicalPath
	}

	return canonicalPath === "/" ? `/${locale}/` : `/${locale}${canonicalPath}`
}
