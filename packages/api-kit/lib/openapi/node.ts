// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Node-only OpenAPI CLI helpers for reading package manifests and writing OpenAPI JSON files.
 */

import type { OpenAPIHono } from "@hono/zod-openapi"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { stringifyJSON } from "@mailwoman/sdk/values/json"

import { emitOpenAPIDocuments, type OpenAPIDocInfo } from "#openapi/emit"

/**
 * Read `name`, `version`, and `description` from a served package's `package.json`.
 *
 * @param base The caller's `import.meta.url`.
 */
export async function readServedDocumentInfo(
	base: string,
	packageName: string
): Promise<Pick<OpenAPIDocInfo, "title" | "version" | "description">> {
	const manifest = await readPackageJSON(base, packageName)
	const { name, version, description } = manifest

	if (!name || !version || !description) {
		throw new Error(`${packageName}/package.json must declare name, version and description for its OpenAPI document`)
	}

	return { title: name, version, description }
}

/**
 * Shared body of every surface's `openapi` CLI subcommand: emit 3.1 or 3.0 compact JSON to stdout or `out`.
 */
export async function printOpenAPIDocument(
	app: OpenAPIHono,
	info: OpenAPIDocInfo,
	opts: { flavor?: string; out?: string } = {}
): Promise<void> {
	const { v31, v30 } = emitOpenAPIDocuments(app, info)
	const json = `${stringifyJSON(opts.flavor === "3.0" ? v30 : v31)}\n`

	if (opts.out) {
		await writeLocalTextFile(json, opts.out)
	} else {
		process.stdout.write(json)
	}
}
