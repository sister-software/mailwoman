// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Fetch the GeoNames per-country postal-code exports — the only source in this family
 *   that includes a `(postcode, locality, region)` triple with the names inline.
 *
 *   Source : https://download.geonames.org/export/zip/<CC>.zip License: CC-BY-4.0, attribute "GeoNames".
 *   Tier B.
 *
 *   GeoNames publishes roughly 80 countries.
 *   An absent country fails as one entry, never as the whole run.
 */

import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"

import type { BaseFetchOptions, FetchSummary } from "#sdk/fetch/download"
import { downloadToFile, HTTPStatusError, writeManifest } from "#sdk/fetch/download"

/**
 * The status that means the source doesn't publish this country rather than that the transfer failed.
 */
const HTTP_NOT_FOUND = 404

const SLUG = "geonames-postal"

/**
 * GeoNames' own export directory, one zip per ISO alpha-2 code holding `<CC>.txt`
 * plus the shared `readme.txt`.
 */
const BASE_URL = "https://download.geonames.org/export/zip"

// country-branch: a default download selection rather than a rule over countries.
// The source register's elected postcode sources per country would replace it.
/**
 * Countries fetched when the caller names none.
 *
 * Venezuela is deliberately absent because GeoNames doesn't publish it.
 */
export const GEONAMES_POSTAL_DEFAULT_COUNTRIES = ["PT", "AU", "NZ", "IE", "BR", "ZA", "MX"] as const

export interface FetchGeonamesPostalOptions extends BaseFetchOptions {
	/**
	 * ISO alpha-2 codes in any casing.
	 *
	 * @defaultValue {@linkcode GEONAMES_POSTAL_DEFAULT_COUNTRIES}
	 */
	countries?: readonly string[] | null
	/**
	 * Export directory to read from.
	 *
	 * @defaultValue GeoNames' own, so the 404-is-coverage behavior can be exercised against a local server.
	 */
	baseURL?: string
}

interface GeonamesPostalFileEntry {
	country: string
	filename: string
	source_url: string
	sha256: string
	bytes: number
}

interface GeonamesPostalManifest {
	source: string
	base_url: string
	license: string
	attribution: string
	downloaded_at: string
	files: GeonamesPostalFileEntry[]
	/**
	 * Countries asked for and not published by GeoNames.
	 *
	 * An absence here is a fact about the source rather than about the run.
	 */
	unavailable: string[]
}

/**
 * Download the requested GeoNames postal zips into `<outRoot>/geonames-postal/` with
 * a sibling `manifest.json`; a country the source doesn't cover is counted as failed
 * and recorded in `failedCodes` without stopping the rest.
 */
export async function fetchGeonamesPostal(
	options: FetchGeonamesPostalOptions,
	report?: (line: string) => void
): Promise<FetchSummary> {
	const destDir = options.outRoot(SLUG)
	await makeDirectories(destDir)

	const countries = (options.countries ?? GEONAMES_POSTAL_DEFAULT_COUNTRIES).map((code) => code.trim().toUpperCase())
	const baseURL = options.baseURL ?? BASE_URL
	const retryDelayMs = options.retryDelayMs
	const entries: GeonamesPostalFileEntry[] = []
	const failedCodes: string[] = []
	const unavailable: string[] = []
	let fetched = 0
	let failed = 0

	for (const country of countries) {
		const filename = `${country}.zip`
		const url = `${baseURL}/${filename}`
		const dest = destDir(filename)

		report?.(`=== ${SLUG} / ${country}`)

		try {
			const { bytes } = await downloadToFile({ url, dest, timeoutMs: 300_000, retries: 2, retryDelayMs, report })

			entries.push({ country, filename, source_url: url, sha256: await sha256File(dest), bytes })

			fetched++
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error)

			// A 404 means GeoNames doesn't publish the country at all, a different
			// finding from a failed transfer.
			// Branch on the typed status rather than message prose.
			if (error instanceof HTTPStatusError && error.status === HTTP_NOT_FOUND) {
				report?.(`✗ ${country}: GeoNames does not publish a postal export for this country`)
				unavailable.push(country)
			} else {
				report?.(`✗ ${country}: ${message}`)
			}

			failedCodes.push(country)

			failed++
		}
	}

	const manifest: GeonamesPostalManifest = {
		source: "GeoNames postal codes",
		base_url: baseURL,
		license: "CC-BY-4.0",
		attribution: "GeoNames",
		downloaded_at: new Date().toISOString(),
		files: entries,
		unavailable,
	}

	await writeManifest(destDir("MANIFEST.json"), manifest)

	return { fetched, skipped: 0, failed, failedCodes }
}
