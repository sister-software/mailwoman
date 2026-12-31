// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The native API's OpenAPI document metadata.
 *
 *   It reads this package's `package.json` when the module loads, so it lives apart from the app
 *   factory: a Cloudflare Worker bundle has no package files, and imports `#app` without this module.
 */

import { type OpenAPIDocInfo, readServedDocumentInfo } from "@mailwoman/api-kit"

import { MAILWOMAN_API_DEFAULT_PORT } from "#app"
import { FormattingTag, GeocodingTag, MetaTag, ParsingTag, ResolvingTag } from "#operations/tags"

const SERVED_INFO = await readServedDocumentInfo(import.meta.url, "@mailwoman/api")

/**
 * OpenAPI metadata shared by the mounted endpoint and document generator.
 */
export const MAILWOMAN_API_DOC_INFO: OpenAPIDocInfo = {
	...SERVED_INFO,
	license: { name: "AGPL-3.0-only OR LicenseRef-Commercial", identifier: "AGPL-3.0-only" },
	contact: { name: "Sister Software", url: "https://mailwoman.post" },
	servers: [
		{
			url: "http://{host}:{port}",
			variables: { host: { default: "127.0.0.1" }, port: { default: String(MAILWOMAN_API_DEFAULT_PORT) } },
		},
	],
	security: [],
	tags: [ParsingTag, GeocodingTag, ResolvingTag, FormattingTag, MetaTag],
}

/**
 * OpenAPI metadata for standalone OGC API Common, Features, Search, and DGGS apps
 * and Building Block reference profiles.
 */
export const OGC_DOC_INFO: OpenAPIDocInfo = {
	...SERVED_INFO,
	license: { name: "AGPL-3.0-only OR LicenseRef-Commercial", identifier: "AGPL-3.0-only" },
	contact: { name: "Sister Software", url: "https://mailwoman.post" },
	externalDocs: {
		description: "What Mailwoman is",
		url: "https://mailwoman.post/product",
	},
	servers: [
		{
			url: "http://{host}:{port}",
			variables: { host: { default: "127.0.0.1" }, port: { default: String(MAILWOMAN_API_DEFAULT_PORT) } },
		},
	],
	security: [],
	tags: [
		{ name: "capabilities", description: "Landing page, conformance declaration and API definition." },
		{ name: "data", description: "Collections, items and forward geocoding." },
		{ name: "dggs", description: "Read-only OGC API - DGGS Part 1 discrete global grid resources." },
	],
}
