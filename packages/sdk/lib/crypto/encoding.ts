// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Web-platform hex, base64url, and UTF-8 encoding helpers with zero Node dependencies.
 */

/**
 * Encodes bytes as lowercase hexadecimal.
 */
export function toHex(input: ArrayBuffer | Uint8Array): string {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
	let out = ""

	for (const byte of bytes) {
		out += byte.toString(16).padStart(2, "0")
	}

	return out
}

/**
 * Encodes bytes as unpadded base64url text.
 */
export function toBase64URL(bytes: Uint8Array<ArrayBuffer>): string {
	let binary = ""

	for (const byte of bytes) {
		binary += String.fromCharCode(byte)
	}

	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "")
}

/**
 * Decodes base64url text (padded or unpadded) into bytes.
 */
export function fromBase64URL(text: string): Uint8Array<ArrayBuffer> {
	const padded = text
		.replaceAll("-", "+")
		.replaceAll("_", "/")
		.padEnd(Math.ceil(text.length / 4) * 4, "=")

	const binary = atob(padded)
	const bytes = new Uint8Array(binary.length)

	for (let index = 0; index < binary.length; index++) {
		bytes[index] = binary.charCodeAt(index)
	}

	return bytes
}

/**
 * Encodes a UTF-8 string into bytes.
 */
export function utf8Bytes(text: string): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(text)
}
