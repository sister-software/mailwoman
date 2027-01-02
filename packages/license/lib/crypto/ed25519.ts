// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Ed25519 on `crypto.subtle`, the one implementation Node, a Cloudflare Worker and a browser share.
 *
 *   Keys travel as PEM: PKCS8 for the private half and spki for the public half.
 *   The PEM codec is a base64 transform of the DER bytes the WebCrypto API imports and exports.
 *
 *   Ed25519 signing is deterministic, so a WebCrypto signature over the same key
 *   and bytes equals `node:crypto`'s byte for byte.
 */

import { fromBase64URL, toBase64URL } from "@mailwoman/sdk/crypto/encoding"

export interface Ed25519KeyPairPEM {
	privateKeyPEM: string
	publicKeyPEM: string
}

const ALGORITHM = { name: "Ed25519" } as const

/**
 * The byte length of an Ed25519 signature (RFC 8032 section 5.1.6).
 *
 * A verifier refuses a signature of another length before it calls WebCrypto,
 * as the Rust verifier's `Signature::from_slice` does.
 */
export const ED25519_SIGNATURE_BYTES = 64

/**
 * PEM wraps its base64 at this width; `node:crypto` writes the same,
 * so a key round-trips through either writer.
 */
const PEM_LINE_WIDTH = 64

function pemToDER(pem: string): Uint8Array<ArrayBuffer> {
	const base64 = pem
		.replace(/-----BEGIN [A-Z ]+-----/u, "")
		.replace(/-----END [A-Z ]+-----/u, "")
		.replaceAll(/\s+/gu, "")

	// The url-safe decoder accepts standard base64 once the two alphabet characters are mapped.
	return fromBase64URL(base64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, ""))
}

function derToPEM(der: Uint8Array<ArrayBuffer>, label: "PRIVATE KEY" | "PUBLIC KEY"): string {
	const base64 = toBase64URL(der).replaceAll("-", "+").replaceAll("_", "/")
	const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")
	const lines = padded.match(new RegExp(`.{1,${PEM_LINE_WIDTH}}`, "gu")) ?? []

	return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`
}

/**
 * The spki DER bytes of a PEM public key: the stable encoding to derive an identifier from,
 * since PEM line wrapping and trailing whitespace vary between writers.
 */
export function publicKeyDER(publicKeyPEM: string): Uint8Array<ArrayBuffer> {
	return pemToDER(publicKeyPEM)
}

export async function generateEd25519KeyPair(): Promise<Ed25519KeyPairPEM> {
	const pair = await crypto.subtle.generateKey(ALGORITHM, true, ["sign", "verify"])

	// The overload answers a single key for symmetric algorithms.
	// Ed25519 always answers a pair.
	// A shape check keeps this module free of a global type name that the Node typings do not declare.
	if (!("privateKey" in pair)) throw new TypeError("Ed25519 key generation answered a single key, not a pair")

	return {
		privateKeyPEM: derToPEM(new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)), "PRIVATE KEY"),
		publicKeyPEM: derToPEM(new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)), "PUBLIC KEY"),
	}
}

/**
 * The spki DER header for an Ed25519 public key: a sequence holding the AlgorithmIdentifier
 * (OID 1.3.101.112) and a 32-byte BIT string, so the public key's DER is this header plus the point.
 */
const SPKI_ED25519_HEADER = new Uint8Array([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00])

/**
 * The public half of a PKCS8 private key, as spki PEM.
 *
 * A private key's JWK includes its public point as `x`, so an issuer holding only
 * the private key can still say which key id it signs for.
 * @public
 */
export async function publicKeyFromPrivateKey(privateKeyPEM: string): Promise<string> {
	const key = await crypto.subtle.importKey("pkcs8", pemToDER(privateKeyPEM), ALGORITHM, true, ["sign"])
	const jwk = await crypto.subtle.exportKey("jwk", key)

	if (!jwk.x) throw new TypeError("the private key's JWK carries no public point")

	const point = fromBase64URL(jwk.x)
	const der = new Uint8Array(SPKI_ED25519_HEADER.length + point.length)

	der.set(SPKI_ED25519_HEADER)
	der.set(point, SPKI_ED25519_HEADER.length)

	return derToPEM(der, "PUBLIC KEY")
}

export async function signEd25519(
	data: Uint8Array<ArrayBuffer>,
	privateKeyPEM: string
): Promise<Uint8Array<ArrayBuffer>> {
	const key = await crypto.subtle.importKey("pkcs8", pemToDER(privateKeyPEM), ALGORITHM, false, ["sign"])

	return new Uint8Array(await crypto.subtle.sign(ALGORITHM, key, data))
}

/**
 * Answers `false` for a bad signature and never throws on one.
 *
 * A malformed KEY still throws, because that's a caller error rather than an untrusted input.
 */
export async function verifyEd25519(
	data: Uint8Array<ArrayBuffer>,
	publicKeyPEM: string,
	signature: Uint8Array<ArrayBuffer>
): Promise<boolean> {
	const key = await crypto.subtle.importKey("spki", pemToDER(publicKeyPEM), ALGORITHM, false, ["verify"])

	try {
		return await crypto.subtle.verify(ALGORITHM, key, signature, data)
	} catch {
		return false
	}
}
