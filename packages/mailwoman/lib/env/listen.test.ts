// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { MAILWOMAN_API_DEFAULT_PORT } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"
import { afterEach, describe, expect, test, vi } from "vitest"

import { resolveContainerListenOptions } from "#env/listen"

afterEach(() => vi.unstubAllEnvs())

describe("resolveContainerListenOptions", () => {
	test("defaults to dual-stack IPv6 (::) on port 9895 when env vars are absent", () => {
		vi.stubEnv("MAILWOMAN_PORT", "")
		vi.stubEnv("PORT", "")
		vi.stubEnv("MAILWOMAN_HOST", "")
		vi.stubEnv("HOST", "")

		expect(resolveContainerListenOptions()).toEqual({
			hostname: "::",
			port: MAILWOMAN_API_DEFAULT_PORT,
		})
	})

	test("honors standard PORT and HOST environment variables", () => {
		vi.stubEnv("MAILWOMAN_PORT", "")
		vi.stubEnv("PORT", "8080")
		vi.stubEnv("MAILWOMAN_HOST", "")
		vi.stubEnv("HOST", "0.0.0.0")

		expect(resolveContainerListenOptions()).toEqual({
			hostname: "0.0.0.0",
			port: 8080,
		})
	})

	test("prefers MAILWOMAN_PORT and MAILWOMAN_HOST over PORT and HOST", () => {
		vi.stubEnv("MAILWOMAN_PORT", "7070")
		vi.stubEnv("PORT", "8080")
		vi.stubEnv("MAILWOMAN_HOST", "127.0.0.1")
		vi.stubEnv("HOST", "0.0.0.0")

		expect(resolveContainerListenOptions()).toEqual({
			hostname: "127.0.0.1",
			port: 7070,
		})
	})

	test("falls back from blank MAILWOMAN_PORT and MAILWOMAN_HOST to PORT and HOST", () => {
		vi.stubEnv("MAILWOMAN_PORT", "")
		vi.stubEnv("PORT", "30095")
		vi.stubEnv("MAILWOMAN_HOST", "")
		vi.stubEnv("HOST", "::1")

		expect(resolveContainerListenOptions()).toEqual({
			hostname: "::1",
			port: 30_095,
		})
	})

	test("ignores Kubernetes service-link values injected into MAILWOMAN_PORT", () => {
		vi.stubEnv("MAILWOMAN_HOST", "")
		vi.stubEnv("HOST", "")

		for (const serviceLink of [
			"tcp://10.96.45.253:9895",
			"udp://10.96.45.253:9895",
			"sctp://10.96.45.253:9895",
			" TCP://10.96.45.253:9895 ",
		]) {
			vi.stubEnv("MAILWOMAN_PORT", serviceLink)
			vi.stubEnv("PORT", "")

			expect(resolveContainerListenOptions().port).toBe(MAILWOMAN_API_DEFAULT_PORT)

			vi.stubEnv("PORT", "8080")

			expect(resolveContainerListenOptions().port).toBe(8080)
		}
	})

	test("trims whitespace and strips outer brackets from IPv6 host literals", () => {
		vi.stubEnv("MAILWOMAN_HOST", " [::1] ")
		vi.stubEnv("HOST", "")
		vi.stubEnv("MAILWOMAN_PORT", "")
		vi.stubEnv("PORT", "")

		expect(resolveContainerListenOptions().hostname).toBe("::1")

		vi.stubEnv("MAILWOMAN_HOST", "")
		vi.stubEnv("HOST", "[::]")

		expect(resolveContainerListenOptions().hostname).toBe("::")
	})

	test("rejects invalid port values and whitespace-only host values", () => {
		for (const invalidPort of ["0", "-1", "65536", "8080.5", "not-a-port", "   "]) {
			vi.stubEnv("MAILWOMAN_PORT", "")
			vi.stubEnv("PORT", invalidPort)
			expect(() => resolveContainerListenOptions()).toThrow(/PORT/i)

			vi.stubEnv("MAILWOMAN_PORT", invalidPort)
			vi.stubEnv("PORT", "")
			expect(() => resolveContainerListenOptions()).toThrow(/MAILWOMAN_PORT/i)
		}

		vi.stubEnv("MAILWOMAN_PORT", "")
		vi.stubEnv("PORT", "")
		vi.stubEnv("MAILWOMAN_HOST", "")
		vi.stubEnv("HOST", "   ")
		expect(() => resolveContainerListenOptions()).toThrow(/HOST/i)
	})

	test("binding the default :: host serves both IPv4 (127.0.0.1) and IPv6 ([::1]) requests", async () => {
		vi.stubEnv("MAILWOMAN_HOST", "")
		vi.stubEnv("HOST", "")

		const { hostname } = resolveContainerListenOptions()
		expect(hostname).toBe("::")

		await using server = await serveNode({
			fetch: () => Response.json({ status: "ok" }),
			port: 0,
			hostname,
			onListen: () => {},
		})

		const ipv4Response = await fetch(`http://127.0.0.1:${server.port}/health`)
		expect(ipv4Response.status).toBe(200)
		await expect(ipv4Response.json()).resolves.toEqual({ status: "ok" })

		const ipv6Response = await fetch(`http://[::1]:${server.port}/health`)
		expect(ipv6Response.status).toBe(200)
		await expect(ipv6Response.json()).resolves.toEqual({ status: "ok" })
	})
})
