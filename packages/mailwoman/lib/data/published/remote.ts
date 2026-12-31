// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reads a published artifact's size from the bucket without downloading it.
 */

import type { APIClient } from "@mailwoman/core/api"
import { stringifyJSON } from "@mailwoman/core/values/json"

import { readMailwomanVersion } from "#package/metadata"

/**
 * The header every `mailwoman data` request to the public bucket sends.
 *
 * The bucket's firewall rule admits a database request that sends a browser's fetch headers
 * or this one, and refuses a plain download that sends neither.
 */
export const DATA_CLIENT_HEADER = "X-Mailwoman-Client"

/**
 * The headers a `mailwoman data` request to the public bucket sends, naming the CLI's version.
 */
export async function dataClientHeaders(): Promise<Record<string, string>> {
	return { [DATA_CLIENT_HEADER]: `mailwoman/${await readMailwomanVersion()}` }
}

/**
 * Returns the `content-length` a HEAD request against `url` reports.
 *
 * A response without a usable header throws with the URL.
 * A caller that records sizes must not record a missing one as a number.
 *
 * `data status` catches the error and falls back to the registry's surveyed size.
 * The snapshot writer records the failure in the row it couldn't fill.
 */
export async function headContentLength(client: APIClient, url: string): Promise<number> {
	const response = await client.fetch({ method: "head", url })
	const header = response.headers["content-length"] as string | undefined
	const length = Number(header)

	if (!header || !Number.isSafeInteger(length) || length < 0) {
		throw new Error(`${url}: HEAD returned no usable content-length, got ${stringifyJSON(header ?? null)}`)
	}

	return length
}
