// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Fetch Taiwan's company and business registers (公司登記資料, 商業登記資料) from the Ministry
 *   of Economic Affairs' commerce open-data platform, data.gcis.nat.gov.tw.
 *
 *   The platform publishes the full registers as CSV files split by region
 *   (the six special municipalities each on their own, the rest of the island in four bands)
 *   and by industry letter, 148 files in all, each row carrying the registered address (公司地址)
 *   and, for companies, the tax office's business address (營業地址) as free text.
 *
 *   The ministry issues the company number, so the identifier is an `identity` assertion.
 *   Both address columns are `observation`s — a person typed them — and they serve different roles on
 *   the same row: 公司地址 is the entity's `registered-office`, 營業地址 the `facility` it operates from.
 *
 *   An adapter that reads the file must set `addressRole` per column, or it teaches
 *   the premise parser registered-office grammar.
 *
 *   License: 政府資料開放授權條款－第1版 (Open Government Data License, Taiwan, v1.0).
 *   The platform's own dialog states the condition that binds: attribution in the form
 *   it prescribes, or the grant is void from the start ("未盡顯名標示義務者，視為自始未取得開放資料之授權").
 *
 *   The manifest records the prescribed wording per file so the corpus build
 *   and the model card can include it.
 *
 *   Invoke via `mailwoman corpus fetch gcis-tw --out-root <path>`.
 */

import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { BYTES_PER_KIB } from "@mailwoman/platform-node/fs/formatters"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { sleep } from "@mailwoman/platform-node/utils/sleep"

import type { BaseFetchOptions, FetchSummary, SourceCollectionManifest, SourceManifest } from "#sdk/fetch/download"
import { loadCollectionFiles, streamBodyToFile, withRetries, writeManifest } from "#sdk/fetch/download"

const SLUG = "gcis-tw"
const PORTAL = "https://data.gcis.nat.gov.tw"
const CATALOG_URL = `${PORTAL}/od/datacategory`
const LICENSE = "政府資料開放授權條款－第1版 (Open Government Data License, Taiwan, v1.0) — http://data.gov.tw/license"
const ATTRIBUTION = "提供機關／經濟部商業發展署 [<dataset title>] — the 顯名聲明 each file's dialog prescribes"
const PACE_MS = 300

/**
 * The bulk register files: `<region><register>資料-<industry letter><industry>`.
 *
 * The per-industry API datasets and the monthly new-registration lists share the catalog and are not these.
 */
const BULK_TITLE = /(公司登記資料|商業登記資料)-[A-Z]/

export type FetchGCISTWOptions = BaseFetchOptions

interface Dataset {
	title: string
	detailPath: string
}

/**
 * A file name a shell and a manifest can use: the title with its punctuation folded to underscores.
 */
function filenameFor(title: string): string {
	return `${title
		.replaceAll(/[()（）、，/\\\s]+/g, "_")
		.replaceAll(/_+/g, "_")
		.replaceAll(/^_|_$/g, "")}.csv`
}

async function listBulkDatasets(): Promise<Dataset[]> {
	const res = await fetch(CATALOG_URL, { headers: { accept: "text/html" } })

	if (!res.ok) throw new Error(`gcis-tw: the catalog answered HTTP ${res.status}`)
	const html = await res.text()
	const datasets: Dataset[] = []

	for (const [, path, rawTitle] of html.matchAll(/<a[^>]*href="(\/od\/detail[^"]*)"[^>]*>([^<]+)<\/a>/g)) {
		const title = rawTitle?.trim()

		if (!path || !title || !BULK_TITLE.test(title)) continue
		datasets.push({ title, detailPath: path.replace(/;jsessionid=[^?]*/, "") })
	}

	return datasets
}

/**
 * The `/od/file?oid=…` link a dataset's detail page hands its download dialog.
 */
async function fileURLFor(dataset: Dataset): Promise<string | null> {
	const res = await fetch(`${PORTAL}${dataset.detailPath}`, { headers: { accept: "text/html" } })

	if (!res.ok) return null
	const html = await res.text()
	const path = /showDialog\('(\/od\/file\?oid=[^']+)'\)/.exec(html)?.[1]

	return path ? `${PORTAL}${path}` : null
}

/**
 * Downloads every bulk register file the catalog lists and writes a collection manifest after each file.
 *
 * Every run downloads every file again.
 * The platform states no version to compare: the detail page gives an update frequency (每月) but no date,
 * and the file response, measured on 2026-11-10, sends no `ETag` or `Last-Modified` header.
 *
 * A file already on disk is replaced only once its new copy has arrived whole.
 */
export async function fetchGCISTW(options: FetchGCISTWOptions, report?: (line: string) => void): Promise<FetchSummary> {
	const destDir = options.outRoot(SLUG)
	await makeDirectories(destDir)
	const manifestPath = destDir("MANIFEST.json")

	const datasets = await listBulkDatasets()
	report?.(`=== ${SLUG}: ${datasets.length} bulk register files in the catalog`)

	const previous = await loadCollectionFiles(manifestPath)
	// Each earlier entry stands until its file's new copy arrives, so an interrupted
	// or failed run leaves every file on disk described by the manifest.
	const files = new Map<string, SourceManifest>()

	for (const [filename, entry] of previous) {
		if (await pathExists(destDir(filename))) {
			files.set(filename, entry)
		}
	}

	let fetched = 0
	const failedCodes: string[] = []

	const record = () =>
		writeManifest(manifestPath, {
			source: SLUG,
			source_url: CATALOG_URL,
			license: LICENSE,
			attribution: ATTRIBUTION,
			downloaded_at: new Date().toISOString(),
			files: [...files.values()],
		} satisfies SourceCollectionManifest)

	for (const dataset of datasets) {
		const filename = filenameFor(dataset.title)
		const dest = destDir(filename)

		await sleep(PACE_MS)
		const url = await fileURLFor(dataset)

		if (!url) {
			report?.(`  ✗ no file link on the detail page for ${dataset.title}`)
			failedCodes.push(dataset.title)

			continue
		}

		report?.(`--- ${dataset.title}`)
		let bytes: number

		try {
			bytes = await withRetries(
				async () => {
					const res = await fetch(url, { headers: { accept: "*/*" }, signal: AbortSignal.timeout(1_800_000) })

					if (!res.ok) throw new Error(`HTTP ${res.status} for ${dataset.title}`)

					return streamBodyToFile(res, dest)
				},
				{ report, label: dataset.title }
			)
		} catch (error) {
			report?.(`  ✗ ${(error as Error).message}`)
			failedCodes.push(dataset.title)

			continue
		}

		if (bytes < BYTES_PER_KIB) {
			report?.(`  ✗ ${bytes} bytes — an error page, not the register`)
			failedCodes.push(dataset.title)
			// The page replaced the earlier copy, so the earlier entry no longer describes the file.
			files.delete(filename)
			await record()

			continue
		}

		const sha = await sha256File(dest)
		files.set(filename, { source_url: url, downloaded_at: new Date().toISOString(), filename, sha256: sha, bytes })

		fetched++
		report?.(`  ✓ ${(bytes / 1024 / 1024).toFixed(1)} MB  sha256=${sha}`)

		await record()
	}

	return { fetched, skipped: 0, failed: failedCodes.length, failedCodes }
}
