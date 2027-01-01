// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Isolate-scoped commercial license verification and expiry-aware caching for `engine-worker`.
 */

import { licenseExpiryInstant } from "@mailwoman/license/product/token"
import { trustedLicenseSigningKeys } from "@mailwoman/license/product/trust"
import { verifyLicenseKey } from "@mailwoman/license/runtime/key"
import { buildEngineStamp } from "@mailwoman/license/runtime/stamp"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"

/**
 * Configuration for {@link createWorkerEngineStampVerifier}.
 */
export interface WorkerEngineStampVerifierOptions {
	readonly version: string
	readonly defaultExpression: string
	readonly trustedKeys?: () => Readonly<Record<string, string>>
	readonly now?: () => number
}

interface CachedEngineStamp {
	readonly token: string
	readonly stamp: EngineStamp
	readonly expiresAtMs: number | null
}

/**
 * Builds an isolate-scoped verifier that stamps `LicenseRef-Commercial` only for valid commercial
 * license tokens (`terms === "LicenseRef-Commercial"`) and re-checks token expiry on every cache hit.
 */
export function createWorkerEngineStampVerifier(
	options: WorkerEngineStampVerifierOptions
): (licenseKey?: string) => Promise<EngineStamp> {
	const defaultStamp = buildEngineStamp({
		version: options.version,
		expression: options.defaultExpression,
	})

	const commercialStamp = buildEngineStamp({
		version: options.version,
		expression: "LicenseRef-Commercial",
	})

	const readTrustedKeys = options.trustedKeys ?? trustedLicenseSigningKeys
	const now = options.now ?? Date.now
	let cached: CachedEngineStamp | null = null

	return async (licenseKey?: string): Promise<EngineStamp> => {
		const trimmed = licenseKey?.trim() ?? ""

		if (!trimmed) return defaultStamp

		const currentMs = now()

		if (cached && cached.token === trimmed) {
			if (cached.expiresAtMs != null && cached.expiresAtMs < currentMs) {
				cached = { token: trimmed, stamp: defaultStamp, expiresAtMs: cached.expiresAtMs }

				return defaultStamp
			}

			return cached.stamp
		}

		try {
			const verification = await verifyLicenseKey(trimmed, {
				trustedKeys: readTrustedKeys(),
				now: new Date(currentMs),
			})

			const isCommercial = verification.status === "valid" && verification.payload.terms === "LicenseRef-Commercial"

			const expiresAtMs =
				verification.status === "valid" && verification.payload.expires != null
					? licenseExpiryInstant(verification.payload.expires).getTime()
					: null

			cached = {
				token: trimmed,
				stamp: isCommercial ? commercialStamp : defaultStamp,
				expiresAtMs,
			}

			return cached.stamp
		} catch {
			return defaultStamp
		}
	}
}
