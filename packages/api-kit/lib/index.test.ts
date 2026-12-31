// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi"
import { expect, test } from "vitest"

import { attachOpenAPIDocs, emitOpenAPIDocuments, serveNode } from "#index"

/**
 * A minimal one-route app shared by the doc + serve tests.
 */
function createPingApp(): OpenAPIHono {
	const app = new OpenAPIHono()

	app.openapi(
		createRoute({
			method: "get",
			path: "/ping",
			responses: {
				200: {
					description: "pong",
					content: { "application/json": { schema: z.object({ ok: z.boolean() }) } },
				},
			},
		}),
		(c) => c.json({ ok: true }, 200)
	)

	return app
}

const info = { title: "@mailwoman/api-kit test", version: "0.0.0" }

test("attachOpenAPIDocs: mounts a 3.1 document at /openapi.json", async () => {
	const app = createPingApp()
	attachOpenAPIDocs(app, info)

	const res = await app.request("/openapi.json")
	expect(res.status).toBe(200)
	const doc = (await res.json()) as { openapi: string; paths: Record<string, unknown> }
	expect(doc.openapi).toBe("3.1.0")
	expect(Object.keys(doc.paths)).toContain("/ping")
})

test("emitOpenAPIDocuments: returns both 3.1 and 3.0 flavors from the same route table", () => {
	const app = createPingApp()
	const { v31, v30 } = emitOpenAPIDocuments(app, info)

	expect((v31 as { openapi: string }).openapi).toBe("3.1.0")
	expect((v30 as { openapi: string }).openapi).toBe("3.0.3")
	expect(Object.keys((v31 as { paths: object }).paths)).toContain("/ping")
	expect(Object.keys((v30 as { paths: object }).paths)).toContain("/ping")
})

test("emitOpenAPIDocuments: full-info options land servers/security/license/tags on the v31 document", () => {
	const app = createPingApp()

	const { v31 } = emitOpenAPIDocuments(app, {
		title: "@mailwoman/api-kit test",
		version: "0.0.0",
		servers: [{ url: "http://localhost" }],
		security: [],
		license: { name: "AGPL-3.0-only" },
		tags: [{ name: "meta" }],
	})

	const doc = v31 as {
		servers?: unknown[]
		security?: unknown[]
		tags?: unknown[]
		info: { license?: { name: string } }
	}

	expect(doc.servers).toEqual([{ url: "http://localhost" }])
	expect(doc.security).toEqual([])
	expect(doc.info.license?.name).toBe("AGPL-3.0-only")
	expect(doc.tags).toEqual([{ name: "meta" }])
})

test("serveNode: binds, answers over real HTTP, closes cleanly", async () => {
	const app = createPingApp()

	await using server = await serveNode({
		fetch: app.fetch,
		port: 0,
		hostname: "127.0.0.1",
	})

	expect(server.port).toBeGreaterThan(0)
	const res = await fetch(`http://127.0.0.1:${server.port}/ping`)
	await expect(res.json()).resolves.toEqual({ ok: true })
})

test("serveNode: binds dual-stack :: and answers both IPv4 and IPv6 loopback", async () => {
	const app = createPingApp()

	await using server = await serveNode({
		fetch: app.fetch,
		port: 0,
		hostname: "::",
	})

	expect(server.port).toBeGreaterThan(0)
	const ipv4Res = await fetch(`http://127.0.0.1:${server.port}/ping`)
	await expect(ipv4Res.json()).resolves.toEqual({ ok: true })
	const ipv6Res = await fetch(`http://[::1]:${server.port}/ping`)
	await expect(ipv6Res.json()).resolves.toEqual({ ok: true })
})
