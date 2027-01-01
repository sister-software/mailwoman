// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LicenseIntent, type LicenseKeyPayload, LicenseTerms } from "@mailwoman/license/product/token"
import { encodeLicenseKey, generateLicenseSigningKeyPair, licenseKeyID } from "@mailwoman/license/runtime/key"
import { describe, expect, test } from "vitest"

import { createWorkerEngineStampVerifier } from "#stamp"

describe("createWorkerEngineStampVerifier", () => {
	test("keeps DEFAULT_ENGINE_STAMP for a valid AGPL-3.0-only declaration token", async () => {
		const pair = await generateLicenseSigningKeyPair()
		const kid = await licenseKeyID(pair.publicKeyPEM, 13)

		const declarationPayload: LicenseKeyPayload = {
			v: 1,
			kid,
			licensee: "Open Source User",
			issued: "2026-10-01",
			expires: "2027-10-01",
			scope: "all",
			terms: LicenseTerms.OpenSource,
			intent: LicenseIntent.OpenSource,
			lid: "dec_test_1",
		}

		const token = await encodeLicenseKey(declarationPayload, pair.privateKeyPEM)

		const verify = createWorkerEngineStampVerifier({
			version: "13.1.0",
			defaultExpression: "AGPL-3.0-only OR LicenseRef-Commercial",
			trustedKeys: () => ({ [kid]: pair.publicKeyPEM }),
			now: () => Date.UTC(2026, 10, 1),
		})

		const stamp = await verify(token)

		expect(stamp.license).toBe("AGPL-3.0-only")
		expect(stamp.license).not.toBe("LicenseRef-Commercial")
	})

	test("stops stamping LicenseRef-Commercial on cache hits once the commercial token expires", async () => {
		const pair = await generateLicenseSigningKeyPair()
		const kid = await licenseKeyID(pair.publicKeyPEM, 13)

		const commercialPayload: LicenseKeyPayload = {
			v: 1,
			kid,
			licensee: "Commercial Customer",
			issued: "2026-10-01",
			expires: "2026-10-10",
			scope: "all",
			terms: LicenseTerms.Commercial,
		}

		const token = await encodeLicenseKey(commercialPayload, pair.privateKeyPEM)
		// `licenseExpiryInstant("2026-10-10")` expires at 2026-10-10T23:59:59.999Z.
		let clock = Date.UTC(2026, 9, 10, 23, 59, 59, 0)

		const verify = createWorkerEngineStampVerifier({
			version: "13.1.0",
			defaultExpression: "AGPL-3.0-only OR LicenseRef-Commercial",
			trustedKeys: () => ({ [kid]: pair.publicKeyPEM }),
			now: () => clock,
		})

		const beforeExpiry = await verify(token)

		expect(beforeExpiry.license).toBe("LicenseRef-Commercial")

		// Cache hit while still valid remains commercial.
		clock = Date.UTC(2026, 9, 10, 23, 59, 59, 500)
		expect((await verify(token)).license).toBe("LicenseRef-Commercial")

		// Advance clock past expiry: cached entry must immediately revert to default license.
		clock = Date.UTC(2026, 9, 11, 0, 0, 1, 0)
		expect((await verify(token)).license).toBe("AGPL-3.0-only")
	})
})
