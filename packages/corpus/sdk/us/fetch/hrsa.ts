// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Re-fetch the HRSA Health Center Service Delivery Sites CSV.
 *
 *   Source for the `usgov-hrsa-fqhc` adapter.
 *   US Public Domain.
 *
 *   Uses Node's built-in fetch (gzip/brotli) and streaming sha256 instead of curl + sha256sum.
 *   It writes the same sibling `manifest.json` (origin URL + fetch timestamp + byte count + sha256)
 *   so downstream adapters can verify provenance.
 *
 *   Invoke via `mailwoman corpus fetch hrsa --out-root <path>`.
 */

import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"

import type { BaseFetchOptions, FetchSummary, SourceManifest } from "#sdk/fetch/download"
import { downloadToFile, writeManifest } from "#sdk/fetch/download"

const SLUG = "usgov-hrsa-fqhc"
const FILENAME = "Health_Center_Service_Delivery_and_LookAlike_Sites.csv"
const SOURCE_URL = `https://data.hrsa.gov/DataDownload/DD_Files/${FILENAME}`

export type FetchHRSAOptions = BaseFetchOptions

export async function fetchHRSA(options: FetchHRSAOptions, report?: (line: string) => void): Promise<FetchSummary> {
	const destDir = options.outRoot(SLUG)
	await makeDirectories(destDir)
	const dest = destDir(FILENAME)

	report?.(`=== ${SLUG} / ${FILENAME}`)

	const { bytes } = await downloadToFile({
		url: SOURCE_URL,
		dest,
		timeoutMs: 600_000,
		headers: { "Accept-Encoding": "gzip, br" },
		report,
	})

	const sha = await sha256File(dest)

	const manifest: SourceManifest = {
		source_url: SOURCE_URL,
		downloaded_at: new Date().toISOString(),
		filename: FILENAME,
		sha256: sha,
		bytes,
	}

	await writeManifest(destDir("MANIFEST.json"), manifest)

	report?.(`  ✓ ${(bytes / 1024 / 1024).toFixed(1)} MB  sha256=${sha}`)

	return { fetched: 1, skipped: 0, failed: 0, failedCodes: [] }
}
