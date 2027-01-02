// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { escapeHTML, formatBytes, formatDuration, normalizeWhitespace, withoutTrailingSlashes } from "#strings/format"

describe("strings/format", () => {
	it("normalizes whitespace and strips trailing slashes", () => {
		expect(normalizeWhitespace("  a\u00A0\t b\n c  ")).toBe("a b c")
		expect(withoutTrailingSlashes("https://mailwoman.post///")).toBe("https://mailwoman.post")
		expect(withoutTrailingSlashes("///")).toBe("")
	})

	it("escapes HTML entities", () => {
		expect(escapeHTML(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;")
	})

	it("formats byte counts and millisecond durations", () => {
		expect(formatBytes(512)).toBe("512 B")
		expect(formatBytes(2048)).toBe("2 KB")
		expect(formatBytes(2 * 1024 * 1024 + 512 * 1024)).toBe("2.5 MB")
		expect(formatDuration(45_000)).toBe("45s")
		expect(formatDuration(123_456)).toBe("2m 3s")
	})
})
