// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Inflates each built locale's `search-index.db.gz` and uploads it to the dedicated
 * `mailwoman-kb` R2 bucket over Cloudflare's S3-compatible API using a bucket-scoped token.
 */

import { liveEnv } from "@mailwoman/core/env"
import { gunzip } from "@mailwoman/core/fs/compression"
import { ByteFormatter } from "@mailwoman/core/fs/formatters"
import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { repoRootPath } from "@mailwoman/core/paths"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { kbIndexKey, type KBLocale, SUPPORTED_KB_LOCALES } from "@mailwoman/kb-worker/r2/cache"
import { AwsClient } from "aws4fetch"
import { type PathBuilderLike, resolvePath } from "path-ts"
import { z } from "zod"

import { SEARCH_INDEX_FILENAME } from "../src/search/constants.ts"

/**
 * Dedicated R2 bucket holding knowledge-base SQLite search indexes.
 */
export const DEFAULT_KB_BUCKET = "mailwoman-kb"

/**
 * R2 jurisdiction where {@link DEFAULT_KB_BUCKET} lives.
 */
export const DEFAULT_KB_JURISDICTION = "eu"

const UPLOAD_CONCURRENCY = 4

const uploadEnvironment = liveEnv(
	z.object({
		CLOUDFLARE_ACCOUNT_ID: z.string().min(1),
		KB_R2_ACCESS_KEY_ID: z.string().min(1),
		KB_R2_SECRET_ACCESS_KEY: z.string().min(1),
	})
)

/**
 * One discovered locale search archive ready for upload.
 */
export interface DiscoveredKBIndex {
	locale: KBLocale
	gzipPath: string
	key: string
}

/**
 * Result of uploading one decompressed SQLite search index to R2.
 */
export interface UploadedKBIndex {
	locale: KBLocale
	key: string
	gzipBytes: number
	rawBytes: number
}

/**
 * Options for {@link uploadKBIndexes}.
 */
export interface UploadKBIndexesOptions {
	buildDir: PathBuilderLike
	accountID: string
	accessKeyID: string
	secretAccessKey: string
	bucket?: string
	jurisdiction?: string
	fetchImpl?: typeof fetch
}

/**
 * Builds the jurisdiction-aware Cloudflare R2 S3 object URL for `bucket` and `key`.
 */
export function buildR2ObjectURL(
	accountID: string,
	bucket: string,
	key: string,
	jurisdiction = DEFAULT_KB_JURISDICTION
): URL {
	const trimmedJurisdiction = jurisdiction.trim()

	const host = trimmedJurisdiction
		? `${accountID}.${trimmedJurisdiction}.r2.cloudflarestorage.com`
		: `${accountID}.r2.cloudflarestorage.com`

	return new URL(`${bucket}/${key}`, `https://${host}/`)
}

/**
 * Discovers every built locale's `search-index.db.gz` inside `buildDir`.
 */
export async function discoverLocaleIndexes(buildDir: PathBuilderLike): Promise<DiscoveredKBIndex[]> {
	const discovered: DiscoveredKBIndex[] = []

	for (const locale of SUPPORTED_KB_LOCALES) {
		// country-branch: English is the default Docusaurus locale emitted at the site root.
		const gzipPath =
			locale === "en"
				? resolvePath(buildDir, SEARCH_INDEX_FILENAME)
				: resolvePath(buildDir, locale, SEARCH_INDEX_FILENAME)

		if (await pathExists(gzipPath)) {
			discovered.push({
				locale,
				gzipPath: gzipPath.toString(),
				key: kbIndexKey(locale),
			})
		}
	}

	return discovered
}

/**
 * Inflates and uploads every built locale index in `options.buildDir` to R2 via SigV4 PUT.
 */
export async function uploadKBIndexes(options: UploadKBIndexesOptions): Promise<UploadedKBIndex[]> {
	const bucket = options.bucket ?? DEFAULT_KB_BUCKET
	const jurisdiction = options.jurisdiction ?? DEFAULT_KB_JURISDICTION
	const fetchFn = options.fetchImpl ?? fetch
	const discovered = await discoverLocaleIndexes(options.buildDir)

	if (!discovered.length) {
		throw new Error(`No ${SEARCH_INDEX_FILENAME} files found under ${String(options.buildDir)}`)
	}

	const client = new AwsClient({
		accessKeyId: options.accessKeyID,
		secretAccessKey: options.secretAccessKey,
		service: "s3",
		region: "auto",
	})

	const results: UploadedKBIndex[] = []
	const queue = [...discovered]

	const worker = async (): Promise<void> => {
		for (let item = queue.shift(); item; item = queue.shift()) {
			const compressed = await readLocalBuffer(item.gzipPath)
			const raw = await gunzip(compressed)
			const url = buildR2ObjectURL(options.accountID, bucket, item.key, jurisdiction)

			const signed = await client.sign(url, {
				method: "PUT",
				headers: {
					"Content-Type": "application/vnd.sqlite3",
					"Content-Length": String(raw.byteLength),
				},
				body: new Uint8Array(raw),
			})

			const response = await fetchFn(signed)

			if (!response.ok) {
				const detail = (await response.text()).trim().slice(0, 400)

				throw new Error(
					`R2 PUT ${bucket}/${item.key} failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`
				)
			}

			results.push({
				locale: item.locale,
				key: item.key,
				gzipBytes: compressed.byteLength,
				rawBytes: raw.byteLength,
			})
		}
	}

	const concurrency = Math.min(UPLOAD_CONCURRENCY, discovered.length)

	await Promise.all(Array.from({ length: concurrency }, () => worker()))

	return results.toSorted((a, b) => a.locale.localeCompare(b.locale))
}

if (import.meta.main) {
	const { values } = parseArguments({
		options: {
			"build-dir": { type: "string" },
			bucket: { type: "string" },
			jurisdiction: { type: "string" },
		},
	})

	const buildDir = values["build-dir"] ? resolvePath(values["build-dir"]) : repoRootPath("docs", "build")
	const bucket = values.bucket ?? DEFAULT_KB_BUCKET
	const jurisdiction = values.jurisdiction ?? DEFAULT_KB_JURISDICTION

	const uploaded = await uploadKBIndexes({
		buildDir,
		bucket,
		jurisdiction,
		accountID: uploadEnvironment.CLOUDFLARE_ACCOUNT_ID,
		accessKeyID: uploadEnvironment.KB_R2_ACCESS_KEY_ID,
		secretAccessKey: uploadEnvironment.KB_R2_SECRET_ACCESS_KEY,
	})

	for (const item of uploaded) {
		console.log(
			`Uploaded ${bucket}/${item.key} (${ByteFormatter.formatIEC(item.rawBytes)} raw from ${ByteFormatter.formatIEC(item.gzipBytes)} gzip)`
		)
	}
}
