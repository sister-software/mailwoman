// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Edge and browser implementation of `#runtime/docs-site` with zero Node env-file imports.
 */

import { withoutTrailingSlashes } from "@mailwoman/sdk/strings/format"

/**
 * The docs site when no explicit override is passed.
 */
export const DEFAULT_DOCS_URL = "https://mailwoman.post"

/**
 * The docs site's base URL with no trailing slash.
 */
export function docsSiteURL(override?: string): string {
	return withoutTrailingSlashes(override ?? DEFAULT_DOCS_URL)
}
