// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Fetch Korea's local-government permit registry (지방행정인허가데이터): one CSV per permit category,
 *   every business a local authority has licensed, about 195 categories.
 *
 *   Each row includes both address forms of the same premises — `소재지전체주소`
 *   (the lot-number form, 지번) and `도로명전체주소` (the road-name form) — plus both postcodes
 *   and a planar coordinate (`좌표정보(x/y)`, epsg:5174).
 *   That The two formats together provide the cheapest dual-format signal in Korean addresses.
 *
 *   The coordinate supplies the board's coordinate half.
 *   That role gives this source its weight.
 *
 *   What it asserts differs by field.
 *   The local authority grants the permit, so the permit identifier is an `identity` assertion.
 *
 *   The address is an `observation`: a clerk typed it, in both address systems, with no validation.
 *   The registry attests only that it received the string.
 *
 *   Both sit on `premise` rows — the address of the licensed premises.
 *   One verdict over the source would discard the permit identity.
 *
 *   The public-data portal labels the category files "이용허락범위 제한 없음" and links them to
 *   `file.localdata.go.kr`, which serves them behind a session: the category page sets
 *   the xsrf cookie, `/file/validate/download-count` is the portal's own rate check
 *   (429 when it wants a pause), and `/file/download/<slug>/info` streams the CSV.
 *   The files are CP949 as delivered. the adapter decodes.
 *   The restaurant category by itself is about 700 MB.
 *
 *   Invoke via `mailwoman corpus fetch localdata-kr --out-root <path>`,
 *   optionally with `--categories general_restaurants,rest_cafes`.
 */

import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { BYTES_PER_KIB } from "@mailwoman/platform-node/fs/formatters"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { sleep } from "@mailwoman/platform-node/utils/sleep"

import type { BaseFetchOptions, FetchSummary, SourceCollectionManifest, SourceManifest } from "#sdk/fetch/download"
import { cookieHeader, loadCollectionFiles, streamBodyToFile, withRetries, writeManifest } from "#sdk/fetch/download"

const SLUG = "localdata-kr"
const PORTAL = "https://file.localdata.go.kr"
const INDEX_URL = `${PORTAL}/file/general_restaurants/info`
const LICENSE = "이용허락범위 제한 없음 (data.go.kr label on each category file, e.g. 행정안전부_식품_일반음식점)"
const ATTRIBUTION = "행정안전부 (Ministry of the Interior and Safety), 지방행정인허가데이터"
const HTTP_TOO_MANY_REQUESTS = 429
const RATE_PAUSE_MS = 30_000

export interface FetchLocaldataKROptions extends BaseFetchOptions {
	/**
	 * Category slugs to fetch (the path segment of `/file/<slug>/info`).
	 *
	 * @defaultValue every category the portal lists.
	 */
	categories?: string[] | null
}

interface Category {
	slug: string
	name: string
}

interface Session {
	cookie: string
	xsrf: string | undefined
	categories: Category[]
}

const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) mailwoman-corpus-fetch"

/**
 * Open a session on the portal: the category page answers the xsrf cookie
 * and the navigation that lists every category.
 */
async function openSession(): Promise<Session> {
	const res = await fetch(INDEX_URL, {
		headers: { "user-agent": USER_AGENT, accept: "text/html", referer: "https://www.data.go.kr/" },
	})

	if (!res.ok) throw new Error(`localdata-kr: the category page answered HTTP ${res.status}`)
	const html = await res.text()
	const cookie = cookieHeader(res)
	const xsrf = /XSRF-TOKEN=([^;]+)/.exec(cookie)?.[1]
	const categories: Category[] = []
	const seen = new Set<string>()

	for (const [, slug, name] of html.matchAll(/href="\/file\/([a-z0-9_]+)\/info"[^>]*>\s*<span>([^<]+)<\/span>/g)) {
		if (!slug || !name || seen.has(slug)) continue
		seen.add(slug)
		categories.push({ slug, name: name.trim() })
	}

	return { cookie, xsrf, categories }
}

/**
 * The portal's own rate check.
 *
 * A 429 response states the requested pause in prose, so the caller sleeps and retries.
 */
async function validateDownloadCount(session: Session): Promise<boolean> {
	const headers: Record<string, string> = { "user-agent": USER_AGENT, cookie: session.cookie, referer: INDEX_URL }

	if (session.xsrf) {
		headers["X-XSRF-TOKEN"] = session.xsrf
	}

	const res = await fetch(`${PORTAL}/file/validate/download-count`, { headers })

	return res.status !== HTTP_TOO_MANY_REQUESTS
}

/**
 * Downloads each wanted category and writes a collection manifest after each file.
 *
 * Every run downloads every wanted category again.
 * The portal states no version to compare: the category page states no date, and the
 * download response, measured on 2026-11-10, sends no `ETag` or `Last-Modified` header.
 *
 * A file already on disk is replaced only once its new copy has arrived whole.
 */
export async function fetchLocaldataKR(
	options: FetchLocaldataKROptions,
	report?: (line: string) => void
): Promise<FetchSummary> {
	const destDir = options.outRoot(SLUG)
	await makeDirectories(destDir)
	const manifestPath = destDir("MANIFEST.json")

	const session = await openSession()

	const wanted = options.categories?.length
		? session.categories.filter((category) => options.categories!.includes(category.slug))
		: session.categories

	report?.(`=== ${SLUG}: ${wanted.length} of ${session.categories.length} categories`)

	// Each earlier entry stands until its file's new copy arrives, so an interrupted
	// or failed run leaves every file on disk described by the manifest.
	const previous = await loadCollectionFiles(manifestPath)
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
			source_url: INDEX_URL,
			license: LICENSE,
			attribution: ATTRIBUTION,
			downloaded_at: new Date().toISOString(),
			files: [...files.values()],
		} satisfies SourceCollectionManifest)

	for (const category of wanted) {
		const filename = `${category.slug}.csv`
		const dest = destDir(filename)
		const url = `${PORTAL}/file/download/${category.slug}/info`

		report?.(`--- ${category.name} (${category.slug})`)

		while (!(await validateDownloadCount(session))) {
			report?.(`  portal asks for a pause — sleeping ${RATE_PAUSE_MS / 1000}s`)
			await sleep(RATE_PAUSE_MS)
		}

		let bytes: number

		try {
			bytes = await withRetries(
				async () => {
					const res = await fetch(url, {
						headers: { "user-agent": USER_AGENT, cookie: session.cookie, referer: INDEX_URL, accept: "*/*" },
						signal: AbortSignal.timeout(1_800_000),
					})

					if (!res.ok || !(res.headers.get("content-type") ?? "").includes("text/csv")) {
						throw new Error(`HTTP ${res.status} ${res.headers.get("content-type") ?? ""} for ${category.slug}`)
					}

					return streamBodyToFile(res, dest)
				},
				{ report, label: category.slug }
			)
		} catch (error) {
			report?.(`  ✗ ${(error as Error).message}`)
			failedCodes.push(category.slug)

			continue
		}

		if (bytes < BYTES_PER_KIB) {
			report?.(`  ✗ ${bytes} bytes — an error page, not the register`)
			failedCodes.push(category.slug)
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
