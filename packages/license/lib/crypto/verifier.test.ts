// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { utf8Bytes } from "@mailwoman/sdk/crypto/encoding"
import { describe, expect, it, vi } from "vitest"

import { generateEd25519KeyPair, signEd25519 } from "#crypto/ed25519"
import { DEFAULT_SIGNATURE_VERIFIER, type SignatureVerifier } from "#crypto/verifier"

describe("SignatureVerifier", () => {
	it("verifies valid Ed25519 signatures and rejects tampered payloads or wrong lengths", async () => {
		const { privateKeyPEM, publicKeyPEM } = await generateEd25519KeyPair()
		const payload = utf8Bytes("mwl1.payload")
		const signature = await signEd25519(payload, privateKeyPEM)

		await expect(
			DEFAULT_SIGNATURE_VERIFIER.verify({
				algorithm: "ed25519",
				data: payload,
				publicKeyPEM,
				signature,
			})
		).resolves.toBe(true)

		await expect(
			DEFAULT_SIGNATURE_VERIFIER.verify({
				algorithm: "ed25519",
				data: utf8Bytes("mwl1.tampered"),
				publicKeyPEM,
				signature,
			})
		).resolves.toBe(false)

		await expect(
			DEFAULT_SIGNATURE_VERIFIER.verify({
				algorithm: "ed25519",
				data: payload,
				publicKeyPEM,
				signature: new Uint8Array(4),
			})
		).resolves.toBe(false)
	})

	it("accepts injected verifiers for ml-dsa-65 or native JSI runtimes", async () => {
		const verify = vi.fn(async () => true)
		const injected: SignatureVerifier = { verify }

		const ok = await injected.verify({
			algorithm: "ml-dsa-65",
			data: utf8Bytes("mwl2.payload"),
			publicKeyPEM: "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----",
			signature: new Uint8Array(32),
		})

		expect(ok).toBe(true)
		expect(verify).toHaveBeenCalledTimes(1)
	})
})
