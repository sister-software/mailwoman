// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * SignalWire's index uses output-directory-relative paths, even in localized builds.
 */
export function absoluteMarkdownIndexLinks(index: string, origin: string, localePrefix: string): string {
	return index.replaceAll(/\]\((\/(?!\/)[^\s)]+\.md)\)/g, (_, pathname: string) => {
		return `](${origin}${localePrefix}${pathname})`
	})
}
