// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { Hono } from "hono"
import { describe, expect, test } from "vitest"

import {
	API_KEY_HEADER,
	constantTimeEqual,
	createEdgeAdmissionMiddleware,
	REQUEST_TOKEN_HEADER,
	signPrefixRequestToken,
	signRequestToken,
	verifyPrefixRequestToken,
	verifyRequestToken,
} from "#admission"

describe("@mailwoman/api-kit/admission", () => {
	test("admits configured origins and optional non-browser curl requests while refusing disallowed origins", async () => {
		const app = new Hono()

		app.use(
			"*",
			createEdgeAdmissionMiddleware({
				allowedOrigins: "https://app.example.com, https://admin.example.com",
				allowNonBrowser: true,
			})
		)

		app.get("/ping", (c) => c.json({ ok: true }))

		expect((await app.request("/ping")).status).toBe(200)
		expect((await app.request("/ping", { headers: { origin: "https://app.example.com" } })).status).toBe(200)
		expect((await app.request("/ping", { headers: { origin: "https://evil.example.com" } })).status).toBe(403)
	})

	test("verifies static API key via x-api-key or Authorization Bearer and enforces rate limits", async () => {
		let calls = 0
		const app = new Hono()

		app.use(
			"*",
			createEdgeAdmissionMiddleware({
				allowedOrigins: "*",
				allowNonBrowser: true,
				apiKey: "secret-key-123",
				limiter: {
					limit: async () => {
						calls++

						return { success: calls <= 2 }
					},
				},
				limitPeriodSeconds: 45,
			})
		)

		app.post("/parse", (c) => c.json({ ok: true }))

		expect((await app.request("/parse", { method: "POST" })).status).toBe(401)
		expect((await app.request("/parse", { method: "POST", headers: { [API_KEY_HEADER]: "wrong" } })).status).toBe(401)

		expect(
			(await app.request("/parse", { method: "POST", headers: { [API_KEY_HEADER]: "secret-key-123" } })).status
		).toBe(200)

		expect(
			(await app.request("/parse", { method: "POST", headers: { authorization: "Bearer secret-key-123" } })).status
		).toBe(200)

		const limited = await app.request("/parse", {
			method: "POST",
			headers: { [API_KEY_HEADER]: "secret-key-123" },
		})

		expect(limited.status).toBe(429)
		expect(limited.headers.get("Retry-After")).toBe("45")
	})

	test("verifies HMAC-SHA256 signed request tokens", async () => {
		const secret = "hmac-test-secret"
		const now = 1_700_000_000
		const app = new Hono()

		app.use(
			"*",
			createEdgeAdmissionMiddleware({
				allowedOrigins: "https://app.example.com",
				requestSigningSecret: secret,
				nowSeconds: () => now,
			})
		)

		app.post("/geocode", (c) => c.json({ ok: true }))

		const token = await signRequestToken({
			secret,
			path: "/geocode",
			timestampSeconds: now,
			origin: "https://app.example.com",
		})

		const valid = await app.request("/geocode", {
			method: "POST",
			headers: { origin: "https://app.example.com", [REQUEST_TOKEN_HEADER]: token },
		})

		expect(valid.status).toBe(200)

		const invalid = await app.request("/geocode", {
			method: "POST",
			headers: { origin: "https://app.example.com", [REQUEST_TOKEN_HEADER]: `${now}.bad` },
		})

		expect(invalid.status).toBe(403)
	})

	test("constantTimeEqual compares equal, same-length, and different-length strings accurately", async () => {
		await expect(constantTimeEqual("secret-token-123", "secret-token-123")).resolves.toBe(true)
		await expect(constantTimeEqual("secret-token-123", "secret-token-124")).resolves.toBe(false)
		await expect(constantTimeEqual("short", "much-longer-secret-token")).resolves.toBe(false)
		await expect(constantTimeEqual("", "non-empty")).resolves.toBe(false)
		await expect(constantTimeEqual("", "")).resolves.toBe(true)
	})

	test("prefix tokens enforce slash delimiters and cross-reject exact-path tokens", async () => {
		const secret = "prefix-hmac-secret"
		const now = 1_700_000_000
		const origin = "https://earth.mailwoman.post"
		const prefix = "/earth-runtime/v1/mwc1/rev-1/"

		await expect(
			signPrefixRequestToken({ secret, prefix: "/earth-runtime/v1/mwc1/rev-1", timestampSeconds: now, origin })
		).rejects.toThrow(/must start and end with/u)

		await expect(
			signPrefixRequestToken({ secret, prefix: "earth-runtime/v1/mwc1/rev-1/", timestampSeconds: now, origin })
		).rejects.toThrow(/must start and end with/u)

		const prefixToken = await signPrefixRequestToken({ secret, prefix, timestampSeconds: now, origin })

		const exactToken = await signRequestToken({
			secret,
			path: `${prefix}15/9649/12315.bin`,
			timestampSeconds: now,
			origin,
		})

		const exactPrefixPath = await signRequestToken({
			secret,
			path: prefix,
			timestampSeconds: now,
			origin,
		})

		await expect(
			verifyPrefixRequestToken({ secret, token: prefixToken, prefix, origin, nowSeconds: now })
		).resolves.toBe(true)

		await expect(
			verifyPrefixRequestToken({
				secret,
				token: prefixToken,
				prefix: "/earth-runtime/v1/mwc1/rev-10/",
				origin,
				nowSeconds: now,
			})
		).resolves.toBe(false)

		await expect(
			verifyPrefixRequestToken({
				secret,
				token: prefixToken,
				prefix,
				origin: "https://evil.example.com",
				nowSeconds: now,
			})
		).resolves.toBe(false)

		await expect(
			verifyPrefixRequestToken({ secret, token: prefixToken, prefix, origin, nowSeconds: now + 301 })
		).resolves.toBe(false)

		await expect(
			verifyPrefixRequestToken({ secret, token: exactToken, prefix, origin, nowSeconds: now })
		).resolves.toBe(false)

		await expect(
			verifyRequestToken({ secret, token: prefixToken, path: prefix, origin, nowSeconds: now })
		).resolves.toBe(false)

		await expect(
			verifyPrefixRequestToken({ secret, token: exactPrefixPath, prefix, origin, nowSeconds: now })
		).resolves.toBe(false)
	})
})
