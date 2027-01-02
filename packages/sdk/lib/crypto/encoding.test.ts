// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { fromBase64URL, toBase64URL, toHex, utf8Bytes } from "#crypto/encoding"

describe("crypto/encoding", () => {
	it("encodes bytes as lowercase hex", () => {
		expect(toHex(new Uint8Array([0, 15, 16, 255]))).toBe("000f10ff")
		expect(toHex(new Uint8Array([0xde, 0xad, 0xbe, 0xef]).buffer)).toBe("deadbeef")
	})

	it("round-trips UTF-8 and unpadded base64url", () => {
		const bytes = utf8Bytes("hello?world/test+123")
		const encoded = toBase64URL(bytes)

		expect(encoded).not.toMatch(/[+/=]/u)
		expect(new TextDecoder().decode(fromBase64URL(encoded))).toBe("hello?world/test+123")
	})
})
