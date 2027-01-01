// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ObjectByteEtagMismatchError } from "@mailwoman/sdk/storage/object-byte-source"
import { describe, expect, test } from "vitest"

import { createGCSByteSource, createHTTPByteSource, createS3ByteSource } from "#storage/cloud-byte-sources"

function createMockRangeFetch(
	payload: Uint8Array,
	etag: string,
	onRequest?: (url: string, init?: RequestInit) => void
): typeof fetch {
	return async (input, init) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url

		onRequest?.(url, init)

		const method = (init?.method ?? "GET").toUpperCase()
		const headers = new Headers(init?.headers)

		if (method === "HEAD") {
			return new Response(null, {
				status: 200,
				headers: { "content-length": String(payload.byteLength), etag },
			})
		}

		const ifMatch = headers.get("if-match")

		if (ifMatch && ifMatch !== etag) {
			return new Response("Precondition Failed", { status: 412, headers: { etag } })
		}

		const range = headers.get("range")
		const match = range ? /^bytes=(\d+)-(\d+)$/u.exec(range) : null

		if (!match) {
			return new Response(new Uint8Array(payload), { status: 200, headers: { etag } })
		}

		const start = Number(match[1])
		const end = Math.min(payload.byteLength - 1, Number(match[2]))
		const slice = payload.subarray(start, end + 1)

		return new Response(new Uint8Array(slice), {
			status: 206,
			headers: {
				etag,
				"content-range": `bytes ${start}-${end}/${payload.byteLength}`,
				"content-length": String(slice.byteLength),
			},
		})
	}
}

describe("cloud ObjectByteSource drivers", () => {
	const payload = new TextEncoder().encode("SQLite format 3\0mailwoman-range-vfs-test-payload")

	test("HTTPByteSource reads HEAD metadata, byte ranges, and throws ObjectByteEtagMismatchError on 412", async () => {
		const source = createHTTPByteSource("https://cdn.example.com/candidate.db", {
			fetch: createMockRangeFetch(payload, '"v1"'),
		})

		const head = await source.head()
		expect(head?.size).toBe(payload.byteLength)
		expect(head?.etag).toBe('"v1"')

		const range = await source.readRange(0, 16, { etag: '"v1"' })
		expect(new TextDecoder().decode(range?.data)).toBe("SQLite format 3\0")

		await expect(source.readRange(0, 16, { etag: '"stale"' })).rejects.toBeInstanceOf(ObjectByteEtagMismatchError)
	})

	test("S3ByteSource signs requests with AWS4-HMAC-SHA256 and reads byte ranges", async () => {
		const seenHeaders: Headers[] = []

		const source = createS3ByteSource({
			bucket: "mailwoman-data",
			key: "db/wof/candidate.db",
			region: "us-east-1",
			accessKeyID: "AKIAIOSFODNN7EXAMPLE",
			secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
			now: () => new Date("2026-12-26T00:00:00Z"),
			fetch: createMockRangeFetch(payload, '"s3-etag"', (_url, init) => {
				seenHeaders.push(new Headers(init?.headers))
			}),
		})

		expect(source.key).toBe("s3://mailwoman-data/db/wof/candidate.db")

		const head = await source.head()
		expect(head?.size).toBe(payload.byteLength)

		expect(seenHeaders[0]?.get("authorization")).toContain(
			"AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261226/us-east-1/s3/aws4_request"
		)

		expect(seenHeaders[0]?.get("x-amz-date")).toBe("20261226T000000Z")

		const range = await source.readRange(16, 9, { etag: '"s3-etag"' })
		expect(new TextDecoder().decode(range?.data)).toBe("mailwoman")
		expect(seenHeaders[1]?.get("range")).toBe("bytes=16-24")
	})

	test("GCSByteSource sends Bearer tokens and reads byte ranges", async () => {
		const seenHeaders: Headers[] = []

		const source = createGCSByteSource({
			bucket: "mailwoman-gcs",
			object: "db/wof/candidate.db",
			getAccessToken: async () => "ya29.test-token",
			fetch: createMockRangeFetch(payload, '"gcs-etag"', (_url, init) => {
				seenHeaders.push(new Headers(init?.headers))
			}),
		})

		expect(source.key).toBe("gs://mailwoman-gcs/db/wof/candidate.db")

		const range = await source.readRange(0, 6, { etag: '"gcs-etag"' })
		expect(new TextDecoder().decode(range?.data)).toBe("SQLite")
		expect(seenHeaders[0]?.get("authorization")).toBe("Bearer ya29.test-token")
		expect(seenHeaders[0]?.get("range")).toBe("bytes=0-5")
	})
})
