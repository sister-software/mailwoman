// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The process's engine stamp is resolved once.
 *
 *   Only the `mailwoman` package can read its manifest and configured key.
 *   An HTTP surface's app factory must not import it, so each bin builds the stamp
 *   and passes it to the app as an option value.
 */

import type { LicenseKeyVerification } from "@mailwoman/license/product/token"
import { buildEngineStamp, licenseNoticeLines, verifyConfiguredLicenseKey } from "@mailwoman/license/runtime"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"

import { readMailwomanManifest } from "#package/metadata"

export interface ResolvedEngineStamp {
	stamp: EngineStamp
	/**
	 * The offline verification the stamp was built from, so the notice can name an expiry date.
	 */
	key: LicenseKeyVerification | null
}

let resolved: Promise<ResolvedEngineStamp> | null = null

/**
 * Memoized for the process, because the manifest and configured key do not change
 * while it runs and every stamped output must agree.
 */
export function resolveEngineStamp(): Promise<ResolvedEngineStamp> {
	resolved ??= (async () => {
		const [manifest, key] = await Promise.all([readMailwomanManifest(), verifyConfiguredLicenseKey()])
		const stamp = buildEngineStamp({ version: manifest.version, expression: manifest.license, key: key ?? undefined })

		return { stamp, key }
	})()

	return resolved
}

/**
 * Returns the license notice lines for stderr or an Ink surface.
 * Returns `null` when a valid commercial key applies.
 */
export function formatLicenseNotice(resolvedStamp: ResolvedEngineStamp): readonly string[] | null {
	return licenseNoticeLines(resolvedStamp.stamp, resolvedStamp.key ?? undefined)
}

/**
 * Written to stderr so stdout stays machine-readable for every `--json` consumer.
 * No notice is written when the commercial branch applies.
 */
export function printLicenseNotice(resolvedStamp: ResolvedEngineStamp): void {
	const lines = formatLicenseNotice(resolvedStamp)

	if (!lines) return

	for (const line of lines) {
		console.error(line)
	}
}
