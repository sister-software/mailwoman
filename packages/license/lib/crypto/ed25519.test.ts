// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Compare the WebCrypto Ed25519 module with the replaced `node:crypto` implementation.
 *
 *   The fixture token supplies the reference signature, produced by the old module over `mwl1.<payload>`.
 *   The new module must verify it.
 *
 *   Ed25519 is deterministic, so the same key and bytes must produce the same signature.
 *   The key ID is the first eight hex digits of SHA-256 over the spki DER.
 *
 *   The fixture therefore checks the DER decoder and digest.
 *   The test imports no builtin.
 *   That's the property under test.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { fromBase64URL, utf8Bytes } from "@mailwoman/sdk/crypto/encoding"
import { describe, expect, it } from "vitest"

import { hexOf, sha256Bytes } from "#crypto/digest"
import {
	generateEd25519KeyPair,
	publicKeyDER,
	publicKeyFromPrivateKey,
	signEd25519,
	verifyEd25519,
} from "#crypto/ed25519"

interface LegacyFixture {
	privateKeyPEM: string
	publicKeyPEM: string
	kid: string
	token: string
}

const fixture = await readLocalJSONFile<LegacyFixture>(
	resolvePackagePath("@mailwoman/license", "test", "fixtures", "license", "legacy-token.json")
)

const [prefix, payloadPart, signaturePart] = fixture.token.split(".") as [string, string, string]
const signedBytes = utf8Bytes(`${prefix}.${payloadPart}`)
const legacySignature = fromBase64URL(signaturePart)

/**
 * An Ed25519 public key in spki DER is a 12-byte algorithm header plus the 32-byte key.
 */
const SPKI_ED25519_DER_LENGTH = 44

describe("Ed25519 on WebCrypto", () => {
	it("verifies the signature the node:crypto signer produced over the fixture token", async () => {
		expect(legacySignature).toHaveLength(64)
		await expect(verifyEd25519(signedBytes, fixture.publicKeyPEM, legacySignature)).resolves.toBe(true)
	})

	it("produces the signature node:crypto produced for the same key and bytes", async () => {
		await expect(signEd25519(signedBytes, fixture.privateKeyPEM)).resolves.toEqual(legacySignature)
	})

	it("refuses the same signature over other bytes and a signature of the wrong length, without throwing", async () => {
		await expect(
			verifyEd25519(utf8Bytes(`${prefix}.x${payloadPart}`), fixture.publicKeyPEM, legacySignature)
		).resolves.toBe(false)

		await expect(verifyEd25519(signedBytes, fixture.publicKeyPEM, new Uint8Array(3))).resolves.toBe(false)
	})

	it("decodes the fixture's SPKI DER and digests it to the fixture's key id", async () => {
		const der = publicKeyDER(fixture.publicKeyPEM)

		expect(der).toHaveLength(SPKI_ED25519_DER_LENGTH)
		expect(hexOf(await sha256Bytes(der)).slice(0, 8)).toBe(fixture.kid.replace(/^v\d+-/u, ""))
	})

	it("generates a pair whose halves sign and verify, in PEM with 64-column lines", async () => {
		const pair = await generateEd25519KeyPair()

		expect(pair.privateKeyPEM).toMatch(
			/^-----BEGIN PRIVATE KEY-----\n(?:[A-Za-z0-9+/=]{1,64}\n)+-----END PRIVATE KEY-----\n$/u
		)

		expect(pair.publicKeyPEM).toMatch(
			/^-----BEGIN PUBLIC KEY-----\n(?:[A-Za-z0-9+/=]{1,64}\n)+-----END PUBLIC KEY-----\n$/u
		)

		expect(publicKeyDER(pair.publicKeyPEM)).toHaveLength(SPKI_ED25519_DER_LENGTH)

		const signature = await signEd25519(signedBytes, pair.privateKeyPEM)

		await expect(verifyEd25519(signedBytes, pair.publicKeyPEM, signature)).resolves.toBe(true)
		await expect(verifyEd25519(signedBytes, fixture.publicKeyPEM, signature)).resolves.toBe(false)
	})

	it("derives the public key from the private one, byte for byte in DER, for the fixture and a fresh pair", async () => {
		expect(publicKeyDER(await publicKeyFromPrivateKey(fixture.privateKeyPEM))).toEqual(
			publicKeyDER(fixture.publicKeyPEM)
		)

		const pair = await generateEd25519KeyPair()

		expect(publicKeyDER(await publicKeyFromPrivateKey(pair.privateKeyPEM))).toEqual(publicKeyDER(pair.publicKeyPEM))
	})
})
