// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ResourceError } from "@mailwoman/sdk/errors/schema"
import { describe, expect, test } from "vitest"

import {
	buildOSAPIClientConfig,
	DEFAULT_OS_API_BASE_URL,
	mapOSAPIClientError,
	normalizeOSBaseURL,
	OSAPIError,
	OSAPIErrorCode,
	OSAuthMode,
	redactOSKeyFromURL,
} from "#os/errors"

describe("OS API error and config helpers", () => {
	test("normalizes baseURL and rejects non-HTTP schemes or malformed URLs", () => {
		expect(normalizeOSBaseURL(undefined)).toBe(DEFAULT_OS_API_BASE_URL)
		expect(normalizeOSBaseURL("http://127.0.0.1:4123///")).toBe("http://127.0.0.1:4123")

		expect(() => normalizeOSBaseURL("not-a-url")).toThrow(OSAPIError)
		expect(() => normalizeOSBaseURL("ftp://api.os.uk")).toThrow(OSAPIError)
	})

	test("rejects empty API keys before creating a client", () => {
		expect(() => buildOSAPIClientConfig("OS Places API", { apiKey: "   " })).toThrow(
			expect.objectContaining({
				name: "OSAPIError",
				code: OSAPIErrorCode.Unauthorized,
			})
		)
	})

	test("redacts query API keys from URLs and mapped error messages", () => {
		const secret = "test-secret-os-key-999"

		expect(redactOSKeyFromURL(`http://127.0.0.1:9999/search/places/v1/find?query=EX1&key=${secret}`)).toBe(
			"http://127.0.0.1:9999/search/places/v1/find?query=EX1&key=%5Bredacted%5D"
		)

		const cause = {
			config: {
				url: `/search/places/v1/find?key=${secret}`,
				headers: { key: secret },
				params: { key: secret },
			},
		}

		const resourceError = ResourceError.from(
			401,
			`401 Unauthorized for key=${secret}`,
			"axios",
			"response",
			"unauthorized"
		)

		resourceError.cause = cause

		const mapped = mapOSAPIClientError(resourceError, `http://127.0.0.1:9999/search/places/v1/find?key=${secret}`)

		expect(mapped).toBeInstanceOf(OSAPIError)
		expect(mapped.code).toBe(OSAPIErrorCode.Unauthorized)
		expect(mapped.status).toBe(401)
		expect(mapped.retryable).toBe(false)
		expect(mapped.message).not.toContain(secret)
		expect(mapped.endpoint).not.toContain(secret)
		expect(cause.config.headers.key).toBe("[redacted]")
		expect(cause.config.params.key).toBe("[redacted]")
	})

	test("maps ResourceError categories to typed OSAPIError codes", () => {
		const cases: Array<[ResourceError, OSAPIErrorCode, number | null, boolean]> = [
			[ResourceError.from(403, "Forbidden", "axios", "response", "forbidden"), OSAPIErrorCode.Forbidden, 403, false],
			[ResourceError.from(404, "Not Found", "axios", "response", "not-found"), OSAPIErrorCode.NotFound, 404, false],
			[
				ResourceError.from(429, "Too Many Requests", "axios", "response", "rate-limited"),
				OSAPIErrorCode.RateLimited,
				429,
				true,
			],
			[
				ResourceError.from(503, "Service Unavailable", "axios", "response", "server-error"),
				OSAPIErrorCode.ServerError,
				503,
				true,
			],
			[ResourceError.from(504, "Timed out", "axios", "network", "timeout"), OSAPIErrorCode.Timeout, 504, true],
			[
				ResourceError.from(502, "Bad JSON", "axios", "payload", "unreadable"),
				OSAPIErrorCode.InvalidResponse,
				502,
				false,
			],
			[ResourceError.from(400, "Canceled", "axios", "request", "canceled"), OSAPIErrorCode.Aborted, null, false],
		]

		for (const [input, expectedCode, expectedStatus, expectedRetryable] of cases) {
			const mapped = mapOSAPIClientError(input, "http://127.0.0.1/test")

			expect(mapped.code).toBe(expectedCode)
			expect(mapped.status).toBe(expectedStatus)
			expect(mapped.retryable).toBe(expectedRetryable)
		}
	})

	test("attaches key header only when authMode is Header", () => {
		const headerConfig = buildOSAPIClientConfig("OS Places API", {
			apiKey: "synthetic-key",
			authMode: OSAuthMode.Header,
		})

		const queryConfig = buildOSAPIClientConfig("OS Places API", {
			apiKey: "synthetic-key",
			authMode: OSAuthMode.Query,
		})

		const headerHeaders = headerConfig.axios?.headers as Record<string, string> | undefined
		const queryHeaders = queryConfig.axios?.headers as Record<string, string> | undefined

		expect(headerHeaders?.["key"]).toBe("synthetic-key")
		expect(queryHeaders?.["key"]).toBeUndefined()
	})
})
