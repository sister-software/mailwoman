// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { contentRangeTotal, parseContentLength, rangedResponseTotal } from "#http/headers"

describe("http/headers", () => {
	it("reads total length from Content-Range", () => {
		expect(contentRangeTotal("bytes 0-99/1024")).toBe(1024)
		expect(contentRangeTotal("bytes */512")).toBe(512)
		expect(contentRangeTotal("bytes 0-99/*")).toBeNull()
		expect(contentRangeTotal(null)).toBeNull()
	})

	it("computes ranged response total with offset fallback", () => {
		expect(rangedResponseTotal({ headers: new Headers({ "content-range": "bytes 10-19/50" }) }, 10)).toBe(50)
		expect(rangedResponseTotal({ headers: new Headers({ "content-length": "20" }) }, 10)).toBe(30)
		expect(rangedResponseTotal({ headers: new Headers() }, 10)).toBeNull()
	})

	it("prefers Content-Range over Content-Length in parseContentLength", () => {
		expect(parseContentLength(new Headers({ "content-range": "bytes 0-9/200", "content-length": "10" }))).toBe(200)
		expect(parseContentLength(new Headers({ "content-length": "42" }))).toBe(42)
		expect(parseContentLength(new Headers())).toBe(0)
	})
})
