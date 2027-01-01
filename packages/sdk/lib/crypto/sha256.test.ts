// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { sha256Hex } from "#crypto/sha256"

describe("sha256Hex", () => {
	it("matches NIST FIPS 180-4 SHA-256 test vectors", () => {
		expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
		expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")

		expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
			"248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
		)
	})

	it("matches WebCrypto SHA-256 on multi-block UTF-8 payloads", async () => {
		const payload = "Mailwoman Earth — café 日本語 1234567890 ".repeat(20)
		const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload))
		const expected = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")

		expect(sha256Hex(payload)).toBe(expected)
	})
})
