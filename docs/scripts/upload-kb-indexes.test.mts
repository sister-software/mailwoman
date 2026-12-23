// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { gzipSync } from "@mailwoman/core/fs/compression"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalFile } from "@mailwoman/core/fs/writers"
import { resolvePath } from "path-ts"
import { describe, expect, test } from "vitest"

import { SEARCH_INDEX_FILENAME } from "../src/search/constants.ts"
import { buildR2ObjectURL, discoverLocaleIndexes, uploadKBIndexes } from "./upload-kb-indexes.mts"

describe("buildR2ObjectURL", () => {
	test("targets the jurisdiction-scoped R2 S3 host when a jurisdiction is provided", () => {
		const euURL = buildR2ObjectURL("acct123", "mailwoman-kb", "kb/en/search-index.db", "eu")

		expect(euURL.toString()).toBe("https://acct123.eu.r2.cloudflarestorage.com/mailwoman-kb/kb/en/search-index.db")

		const globalURL = buildR2ObjectURL("acct123", "mailwoman-kb", "kb/en/search-index.db", "")

		expect(globalURL.toString()).toBe("https://acct123.r2.cloudflarestorage.com/mailwoman-kb/kb/en/search-index.db")
	})
})

describe("uploadKBIndexes", () => {
	test("discovers present locale archives, inflates them, and signs SigV4 PUT requests", async () => {
		await using scratch = await temporaryDirectory("kb-upload-")
		const enBytes = Buffer.from("SQLite format 3\0english-fixture")
		const jaBytes = Buffer.from("SQLite format 3\0japanese-fixture")

		await writeLocalFile(gzipSync(enBytes), resolvePath(scratch.path, SEARCH_INDEX_FILENAME))
		await makeDirectories(resolvePath(scratch.path, "ja"))
		await writeLocalFile(gzipSync(jaBytes), resolvePath(scratch.path, "ja", SEARCH_INDEX_FILENAME))

		const discovered = await discoverLocaleIndexes(scratch.path)

		expect(discovered.map((item) => [item.locale, item.key])).toEqual([
			["en", "kb/en/search-index.db"],
			["ja", "kb/ja/search-index.db"],
		])

		const received: Array<{
			url: string
			method: string
			auth: string | null
			contentType: string | null
			body: string
		}> = []

		const fakeFetch = (async (input: RequestInfo | URL) => {
			const request = input as Request

			received.push({
				url: request.url,
				method: request.method,
				auth: request.headers.get("authorization"),
				contentType: request.headers.get("content-type"),
				body: await request.text(),
			})

			return new Response(null, { status: 200 })
		}) as typeof fetch

		const uploaded = await uploadKBIndexes({
			buildDir: scratch.path,
			accountID: "0123456789abcdef0123456789abcdef",
			accessKeyID: "testaccesskeyid00000000000000000",
			secretAccessKey: "testsecretaccesskey000000000000000000000000000000000000000000000",
			fetchImpl: fakeFetch,
		})

		expect(uploaded.map((item) => [item.locale, item.rawBytes])).toEqual([
			["en", enBytes.byteLength],
			["ja", jaBytes.byteLength],
		])

		const byURL = new Map(received.map((entry) => [entry.url, entry]))

		const enReq = byURL.get(
			"https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com/mailwoman-kb/kb/en/search-index.db"
		)

		const jaReq = byURL.get(
			"https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com/mailwoman-kb/kb/ja/search-index.db"
		)

		expect(enReq?.method).toBe("PUT")
		expect(enReq?.contentType).toBe("application/vnd.sqlite3")
		expect(enReq?.auth).toMatch(/^AWS4-HMAC-SHA256 Credential=testaccesskeyid00000000000000000\//)
		expect(enReq?.body).toBe(enBytes.toString())

		expect(jaReq?.method).toBe("PUT")
		expect(jaReq?.body).toBe(jaBytes.toString())
	})

	test("throws when a PUT request fails with a non-2xx status", async () => {
		await using scratch = await temporaryDirectory("kb-upload-fail-")

		await writeLocalFile(
			gzipSync(Buffer.from("SQLite format 3\0test")),
			resolvePath(scratch.path, SEARCH_INDEX_FILENAME)
		)

		const failingFetch = (async () => new Response("AccessDenied", { status: 403 })) as typeof fetch

		await expect(
			uploadKBIndexes({
				buildDir: scratch.path,
				accountID: "acct123",
				accessKeyID: "key",
				secretAccessKey: "secret",
				fetchImpl: failingFetch,
			})
		).rejects.toThrow(/HTTP 403: AccessDenied/)
	})

	test("throws when the build directory contains zero search indexes", async () => {
		await using scratch = await temporaryDirectory("kb-upload-empty-")

		await expect(
			uploadKBIndexes({
				buildDir: scratch.path,
				accountID: "acct123",
				accessKeyID: "key",
				secretAccessKey: "secret",
			})
		).rejects.toThrow(/No search-index\.db\.gz files found/)
	})
})
