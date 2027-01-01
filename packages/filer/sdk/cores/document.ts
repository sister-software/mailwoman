// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file cores registration document lookup.
 */

import { ResourceError } from "@mailwoman/sdk/errors/schema"
import { stringifyJSON } from "@mailwoman/sdk/values/json"

import { isFRN, type FRN } from "#frn"
import { parseCORESRegistration, type CORESRegistration } from "#sdk/cores/registration"

const CORES_BASE_URL = "https://apps.fcc.gov"

/**
 * The subset of {@linkcode CORESClient} a caller needs to fetch one registration.
 *
 * One method suffices, so a test can substitute a trivial stub instead of building an axios harness.
 *
 * Mirrors `exhibit21.ts`'s `SECDocumentClient` precedent.
 * A real `createCORESClient()` instance satisfies it structurally.
 */
export interface CORESDocumentClient {
	getDocument(input: string | URL): Promise<string>
}

/**
 * The detail-page URL for one FRN.
 */
export function coresDetailURL(frn: FRN): string {
	return `${CORES_BASE_URL}/cores/searchDetail.do?frn=${frn}`
}

/**
 * Fetch and parse one FRN's registration.
 *
 * `null` when cores has no record to state.
 * See {@linkcode parseCORESRegistration} for when that happens and why it isn't an error.
 */
export async function fetchCORESRegistration(client: CORESDocumentClient, frn: FRN): Promise<CORESRegistration | null> {
	if (!isFRN(frn)) {
		throw ResourceError.from(400, `fetchCORESRegistration: invalid FRN ${stringifyJSON(frn)}`, "cores", "request")
	}

	return parseCORESRegistration(frn, await client.getDocument(coresDetailURL(frn)))
}
