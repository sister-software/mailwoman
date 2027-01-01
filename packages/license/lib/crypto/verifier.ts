// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Algorithm-agile signature verification interface for Mailwoman product tokens.
 *
 * Defaults to `globalThis.crypto.subtle` for `ed25519` and supported `ml-dsa-65` runtimes.
 * Callers may inject Node (`node:crypto`), Rust/WASM, or React Native JSI verifiers.
 */

import { ED25519_SIGNATURE_BYTES, verifyEd25519 } from "#crypto/ed25519"

/**
 * Supported signature algorithms for Mailwoman product tokens and provenance manifests.
 */
export type SignatureAlgorithm = "ed25519" | "ml-dsa-65"

/**
 * Input passed to a {@link SignatureVerifier}.
 */
export interface SignatureVerificationInput {
	readonly algorithm: SignatureAlgorithm
	readonly data: Uint8Array<ArrayBuffer>
	readonly publicKeyPEM: string
	readonly signature: Uint8Array<ArrayBuffer>
}

/**
 * Pluggable cryptographic verifier keyed by explicit {@link SignatureAlgorithm}.
 */
export interface SignatureVerifier {
	verify(input: SignatureVerificationInput): Promise<boolean>
}

function pemToDER(pem: string): Uint8Array<ArrayBuffer> {
	const base64 = pem
		.replace(/-----BEGIN [A-Z ]+-----/u, "")
		.replace(/-----END [A-Z ]+-----/u, "")
		.replaceAll(/\s+/gu, "")

	const binary = atob(base64)
	const bytes = new Uint8Array(binary.length)

	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i)
	}

	return bytes
}

/**
 * Builds the default WebCrypto {@link SignatureVerifier}.
 *
 * Supports `"ed25519"` universally on Node 24+, Cloudflare Workers, and modern browsers,
 * and delegates `"ml-dsa-65"` to `crypto.subtle` when the runtime exposes FIPS 204 ML-DSA-65.
 */
export function createWebCryptoSignatureVerifier(): SignatureVerifier {
	return {
		async verify({ algorithm, data, publicKeyPEM, signature }: SignatureVerificationInput): Promise<boolean> {
			if (algorithm === "ed25519") {
				if (signature.byteLength !== ED25519_SIGNATURE_BYTES) return false

				return verifyEd25519(data, publicKeyPEM, signature)
			}

			const key = await crypto.subtle.importKey("spki", pemToDER(publicKeyPEM), { name: "ML-DSA-65" }, false, [
				"verify",
			])

			return crypto.subtle.verify({ name: "ML-DSA-65" }, key, signature, data)
		},
	}
}

/**
 * Shared default WebCrypto signature verifier used when callers do not inject a custom verifier.
 */
export const DEFAULT_SIGNATURE_VERIFIER: SignatureVerifier = createWebCryptoSignatureVerifier()
