// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Edge-safe OpenAPI document emission helpers with zero Node dependencies.
 */

import type { OpenAPIHono } from "@hono/zod-openapi"

type OpenAPISecurityRequirements = Parameters<OpenAPIHono["getOpenAPI31Document"]>[0]["security"]

/**
 * The document config stamped into emitted documents:
 * `title`/`version`/`description`/`summary`/`license`/`contact` land under the document's
 * `info` block, and `externalDocs`/`servers`/`tags`/`security` are top-level document fields.
 */
export interface OpenAPIDocInfo {
	title: string
	version: string
	description?: string
	summary?: string
	license?: { name: string; identifier?: string }
	contact?: { name?: string; url?: string }
	externalDocs?: { description?: string; url: string }
	servers?: Array<{
		url: string
		description?: string
		variables?: Record<string, { default: string; description?: string }>
	}>
	tags?: Array<{ name: string; description?: string }>
	security?: OpenAPISecurityRequirements
}

function toDocumentConfig(info: OpenAPIDocInfo) {
	const { title, version, description, summary, license, contact, externalDocs, servers, tags, security } = info

	return {
		info: { title, version, description, summary, license, contact },
		externalDocs,
		servers,
		tags,
		security,
	}
}

/**
 * Mount the OpenAPI 3.1 document endpoint on `app`.
 *
 * @param path ["/openapi.json"] The route the document is served at.
 */
export function attachOpenAPIDocs(app: OpenAPIHono, info: OpenAPIDocInfo, path = "/openapi.json"): void {
	const config: Parameters<OpenAPIHono["doc31"]>[1] = { openapi: "3.1.0", ...toDocumentConfig(info) }

	app.doc31(path, config)
}

/**
 * Emit both document flavors programmatically (build artifacts, parity tests, client generation).
 */
export function emitOpenAPIDocuments(app: OpenAPIHono, info: OpenAPIDocInfo): { v31: object; v30: object } {
	const v31Config: Parameters<OpenAPIHono["getOpenAPI31Document"]>[0] = {
		openapi: "3.1.0",
		...toDocumentConfig(info),
	}

	// OpenAPI 3.0 has no `info.summary` and no `license.identifier`, and its schema refuses
	// unknown fields there, so the 3.0 document states only the license name.
	const { summary: _summary, license, ...v30Info } = info

	const v30Config: Parameters<OpenAPIHono["getOpenAPIDocument"]>[0] = {
		openapi: "3.0.3",
		...toDocumentConfig({ ...v30Info, license: license && { name: license.name } }),
	}

	return {
		v31: app.getOpenAPI31Document(v31Config),
		v30: app.getOpenAPIDocument(v30Config),
	}
}

/**
 * An OpenAPI error-response descriptor: a description plus a JSON body of `schema`.
 */
export function errorContent<S>(description: string, schema: S) {
	return {
		description,
		content: { "application/json": { schema } },
	}
}
