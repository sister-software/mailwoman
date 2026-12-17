// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type CommandSpec, runNativeCommand, stringValue } from "#cli/native/spec"

/**
 * Native OpenAPI command interface.
 */
export const spec = {
	name: "openapi",
	description: "Emit the native @mailwoman/api OpenAPI document.",
	options: {
		flavor: {
			type: "string",
			default: "3.1",
			choices: ["3.1", "3.0"],
			description: "OpenAPI 3.1.0, or the compatibility-oriented 3.0.3 document.",
		},
		out: { type: "string", hint: "path", description: "Write to this path instead of stdout." },
	},
} as const satisfies CommandSpec

/**
 * Run `mw openapi` without loading React, Ink, or the parser/resolver stack.
 */
export async function run(args: readonly string[]): Promise<number> {
	return runNativeCommand(spec, args, async (parsed) => {
		const [
			{ createMailwomanAPI, MAILWOMAN_API_DOC_INFO, mergeOGCDocInfo, OGC_COLLECTION_CATALOG },
			{ printOpenAPIDocument },
		] = await Promise.all([import("@mailwoman/api"), import("@mailwoman/api-kit")])

		const documentedOGCEngine = {
			collections: Object.keys(OGC_COLLECTION_CATALOG).map((id) => ({
				id: id as keyof typeof OGC_COLLECTION_CATALOG,
				regions: null,
			})),
			search: async () => [],
		}

		const docInfo = mergeOGCDocInfo(MAILWOMAN_API_DOC_INFO, undefined)

		const app = createMailwomanAPI(
			{},
			{
				docInfo,
				ogc: { engine: documentedOGCEngine, serveItems: false },
			}
		)

		const flavor = stringValue(parsed.values, "flavor") === "3.0" ? "3.0" : "3.1"
		const out = stringValue(parsed.values, "out") ?? undefined

		printOpenAPIDocument(app, docInfo, { flavor, out })

		return 0
	})
}
