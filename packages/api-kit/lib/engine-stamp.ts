// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The engine stamp defines the Zod schema apps use in their documentation
 *   and the two headers each response includes.
 *
 *   It also provides the helper that attaches the body field.
 *   The `mailwoman` package builds the stamp and passes it as an option.
 *
 *   App factories (`lib/app.ts`, `lib/routes.ts`, `lib/schema.ts`) remain engine-agnostic.
 *   Each app supplies its stamp.
 *
 *   The app must not import `mailwoman`.
 *   The bin (`lib/cli.ts`) is the wiring layer that resolves the stamp and passes it in.
 */

import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"
import type { MiddlewareHandler } from "hono"
import { z } from "zod"

/**
 * The stamp contains no licensee or key id.
 *
 * A strict object makes a field that leaks one a schema failure rather than a documented extension.
 */
export const EngineStampSchema = z
	.strictObject({
		name: z.literal("mailwoman"),
		version: z.string(),
		license: z.string(),
		license_url: z.string(),
		notice: z.string().nullable(),
		coverage: z.object({ resolved: z.string(), tier: z.string(), command: z.string() }).optional(),
	})
	.meta({ id: "EngineStamp" }) satisfies z.ZodType<EngineStamp>

/**
 * A route's response schema once the route attaches the stamp: the body schema
 * intersected with the optional `engine` field.
 *
 * Applied at the route, never on a result schema, so a result schema keeps describing
 * what the engine produces (the schema drift pin in `mailwoman` depends on that) and the
 * OpenAPI document references the result component through `allOf` instead of cloning it.
 *
 * `name` registers the stamped shape as its own component.
 * It is required rather than optional because an unnamed intersection is inlined at every use:
 * a generator then has no name to give the type and invents one from the position it appears in.
 *
 * `PhotonResponse::Variant0`, or a flattened per-operation clone of a result that already has a name.
 *
 * This produces one `$ref` per stamped shape.
 * Generated client type names then follow the document's names.
 */
export function stampedResponseSchema<S extends z.ZodTypeAny>(schema: S, name: string) {
	return z
		.intersection(schema, z.object({ engine: EngineStampSchema.optional() }))
		.meta({ id: name, description: z.globalRegistry.get(schema)?.description })
}

/**
 * `Server` names the engine and its license branch; `Link: rel="license"` is the registered relation
 * (RFC 8288) that lets a proxy, a browser, or `curl -I` find the terms without a body change.
 *
 * Set before the handler runs, so the headers are on the context when any `c.json` —
 * the route's or the error net's — builds its response.
 */
export function engineHeaders(stamp: EngineStamp): MiddlewareHandler {
	const server = `mailwoman/${stamp.version} (${stamp.license})`
	const link = `<${stamp.license_url}>; rel="license"`

	return async (c, next) => {
		c.header("Server", server)
		c.header("Link", link)

		await next()
	}
}

/**
 * Attach the `engine` field when a stamp is configured.
 *
 * The field goes last, so a body that already spells a key of the same name keeps the stamp's value.
 */
export function withEngineStamp<T extends object>(
	body: T,
	stamp: EngineStamp | undefined
): T & { engine?: EngineStamp } {
	return stamp ? { ...body, engine: stamp } : body
}

/**
 * Options every compatibility app factory (`nominatim`, `photon`, `libpostal`) takes.
 */
export interface CompatibilityAppOptions {
	/**
	 * Whether to send permissive CORS headers and answer preflight `OPTIONS` requests.
	 *
	 * Set it to `false` when a reverse proxy already sets the CORS headers.
	 *
	 * @defaultValue `true` because browser clients call these APIs from other origins.
	 */
	cors?: boolean

	/**
	 * The engine stamp added to each response body and sent in the `Server`
	 * and `Link: rel="license"` headers.
	 *
	 * The package's CLI always passes one.
	 * An embedding application may omit it.
	 */
	engine?: EngineStamp
}
