// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * @file `streamToDisk` hands each chunk and the response to its callbacks, so a caller can hash the bytes in one pass.
 */

import { createHash } from "@mailwoman/platform-node/crypto/hash"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { createFakeClock } from "@mailwoman/platform-node/test/clocks"
import { afterEach, describe, expect, it, vi } from "vitest"

import { ResumeRefusedError, StreamHTTPStatusError, streamToDisk, type StreamRetryEvent } from "#stream-to-disk"

const CHUNKS = ["first chunk ", "second chunk ", "third chunk"]
const LAST_MODIFIED = "Fri, 02 Oct 2026 22:13:30 GMT"

function chunkedResponse(): Response {
	const encoder = new TextEncoder()

	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of CHUNKS) {
				controller.enqueue(encoder.encode(chunk))
			}

			controller.close()
		},
	})

	return new Response(body, { status: 200, headers: { "last-modified": LAST_MODIFIED } })
}

afterEach(() => {
	vi.unstubAllGlobals()
})

describe("streamToDisk", () => {
	it("passes every chunk and the response to its callbacks while writing the file", async () => {
		vi.stubGlobal("fetch", async () => chunkedResponse())
		await using scratch = await temporaryDirectory()
		const destination = scratch.path("file.bin")
		const hash = createHash("sha256")
		let modified: string | null = null

		const bytes = await streamToDisk({
			url: "https://example.test/file",
			destination,
			context: "test",
			onChunk: (chunk) => hash.update(chunk),
			onResponse: (response) => {
				modified = response.headers.get("last-modified")
			},
		})

		const body = CHUNKS.join("")

		expect(bytes).toBe(body.length)
		await expect(readLocalTextFile(destination)).resolves.toBe(body)
		expect(hash.digest("hex")).toBe(createHash("sha256").update(body).digest("hex"))
		expect(modified).toBe(LAST_MODIFIED)
	})

	it("refuses a non-OK response and leaves neither the file nor its partial sibling", async () => {
		vi.stubGlobal("fetch", async () => new Response("absent", { status: 404 }))
		await using scratch = await temporaryDirectory()
		const destination = scratch.path("missing.bin")

		await expect(streamToDisk({ url: "https://example.test/missing", destination, context: "test" })).rejects.toThrow(
			/HTTP 404/u
		)

		await expect(pathExists(destination)).resolves.toBe(false)
		await expect(pathExists(`${destination}.part`)).resolves.toBe(false)
	})

	it("resumes after the partial bytes when the host answers the requested range", async () => {
		const body = CHUNKS.join("")
		const offset = CHUNKS[0]!.length
		let requested: string | null = null

		vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
			requested = new Headers(init.headers).get("range")

			return new Response(body.slice(offset), {
				status: 206,
				headers: { "content-range": `bytes ${offset}-${body.length - 1}/${body.length}` },
			})
		})

		await using scratch = await temporaryDirectory()
		const destination = scratch.path("resumed.bin")
		const partialPath = scratch.path("resumed.partial").toString()

		await writeLocalTextFile(CHUNKS[0]!, partialPath)

		const bytes = await streamToDisk({
			url: "https://example.test/file",
			destination,
			context: "test",
			partialPath,
			resumeFrom: offset,
		})

		expect(requested).toBe(`bytes=${offset}-`)
		expect(bytes).toBe(body.length)
		await expect(readLocalTextFile(destination)).resolves.toBe(body)
	})

	it("reports the bytes on disk against the stated length to onBytes in place of the stride lines", async () => {
		const body = CHUNKS.join("")

		vi.stubGlobal("fetch", async () => {
			const response = chunkedResponse()

			response.headers.set("content-length", String(body.length))

			return response
		})

		await using scratch = await temporaryDirectory()
		const reports: Array<[number, number | null]> = []
		const messages: string[] = []

		await streamToDisk({
			url: "https://example.test/file",
			destination: scratch.path("sized.bin"),
			context: "test",
			progressStrideBytes: 1,
			onProgress: (message) => messages.push(message),
			onBytes: (received, total) => reports.push([received, total]),
		})

		expect(reports[0]).toEqual([0, body.length])
		expect(reports.at(-1)).toEqual([body.length, body.length])
		const counts = reports.map(([received]) => received)

		expect(counts).toEqual(counts.toSorted((a, b) => a - b))

		expect(messages).toEqual([
			"downloading https://example.test/file",
			`downloaded ${body.length.toLocaleString()} bytes`,
		])
	})

	it("reports a resumed transfer from its offset against the range's total", async () => {
		const body = CHUNKS.join("")
		const offset = CHUNKS[0]!.length

		vi.stubGlobal(
			"fetch",
			async () =>
				new Response(body.slice(offset), {
					status: 206,
					headers: { "content-range": `bytes ${offset}-${body.length - 1}/${body.length}` },
				})
		)

		await using scratch = await temporaryDirectory()
		const partialPath = scratch.path("resumed.partial").toString()
		const reports: Array<[number, number | null]> = []

		await writeLocalTextFile(CHUNKS[0]!, partialPath)

		await streamToDisk({
			url: "https://example.test/file",
			destination: scratch.path("resumed.bin"),
			context: "test",
			partialPath,
			resumeFrom: offset,
			onBytes: (received, total) => reports.push([received, total]),
		})

		expect(reports[0]).toEqual([offset, body.length])
		expect(reports.at(-1)).toEqual([body.length, body.length])
	})

	it("refuses a resume the host answers with the whole object and keeps the partial bytes", async () => {
		vi.stubGlobal("fetch", async () => chunkedResponse())
		await using scratch = await temporaryDirectory()
		const destination = scratch.path("whole.bin")
		const partialPath = scratch.path("whole.partial").toString()

		await writeLocalTextFile("first ", partialPath)

		await expect(
			streamToDisk({ url: "https://example.test/file", destination, context: "test", partialPath, resumeFrom: 6 })
		).rejects.toBeInstanceOf(ResumeRefusedError)

		await expect(readLocalTextFile(partialPath)).resolves.toBe("first ")
		await expect(pathExists(destination)).resolves.toBe(false)
	})

	it("preserves HTTP status and Retry-After on StreamHTTPStatusError", async () => {
		vi.stubGlobal("fetch", async () => new Response("slow down", { status: 429, headers: { "retry-after": "15" } }))
		await using scratch = await temporaryDirectory()
		const destination = scratch.path("throttled.bin")

		const error = await streamToDisk({ url: "https://example.test/file", destination, context: "test" }).catch(
			(caught: unknown) => caught
		)

		expect(error).toBeInstanceOf(StreamHTTPStatusError)
		expect((error as StreamHTTPStatusError).status).toBe(429)
		expect((error as StreamHTTPStatusError).retryAfter).toBe("15")
	})

	it("retries HTTP 429 honoring delta-seconds Retry-After and writes the recovered body", async () => {
		const responses = [
			new Response("rate limited", { status: 429, headers: { "retry-after": "7" } }),
			chunkedResponse(),
		]

		let calls = 0

		vi.stubGlobal("fetch", async () => responses[calls++]!)

		const clock = createFakeClock(1000)
		const retryEvents: StreamRetryEvent[] = []
		await using scratch = await temporaryDirectory()
		const destination = scratch.path("recovered.bin")

		const bytes = await streamToDisk({
			url: "https://example.test/file",
			destination,
			context: "test",
			retry: { maxAttempts: 3, baseDelayMs: 2000 },
			clock,
			onRetry: (event) => retryEvents.push(event),
		})

		expect(calls).toBe(2)
		expect(clock.sleepCalls).toEqual([7000])
		expect(retryEvents).toHaveLength(1)
		expect(retryEvents[0]).toMatchObject({ attempt: 1, maxAttempts: 3, delayMs: 7000, status: 429 })
		expect(bytes).toBe(CHUNKS.join("").length)
		await expect(readLocalTextFile(destination)).resolves.toBe(CHUNKS.join(""))
	})

	it("retries HTTP 429 honoring HTTP-date Retry-After against the injected clock", async () => {
		const startAt = Date.parse("Sat, 05 Dec 2026 18:00:00 GMT")
		const retryAt = "Sat, 05 Dec 2026 18:00:12 GMT"

		const responses = [
			new Response("rate limited", { status: 429, headers: { "retry-after": retryAt } }),
			chunkedResponse(),
		]

		let calls = 0

		vi.stubGlobal("fetch", async () => responses[calls++]!)

		const clock = createFakeClock(startAt)
		await using scratch = await temporaryDirectory()
		const destination = scratch.path("http-date.bin")

		await streamToDisk({
			url: "https://example.test/file",
			destination,
			context: "test",
			retry: { maxAttempts: 3, baseDelayMs: 2000 },
			clock,
		})

		expect(calls).toBe(2)
		expect(clock.sleepCalls).toEqual([12_000])
		await expect(readLocalTextFile(destination)).resolves.toBe(CHUNKS.join(""))
	})

	it("uses bounded exponential backoff with jitter when 429 omits Retry-After", async () => {
		const responses = [
			new Response("rate limited", { status: 429 }),
			new Response("rate limited", { status: 429 }),
			new Response("rate limited", { status: 429 }),
			chunkedResponse(),
		]

		let calls = 0

		vi.stubGlobal("fetch", async () => responses[calls++]!)

		const clock = createFakeClock()
		await using scratch = await temporaryDirectory()
		const destination = scratch.path("backoff.bin")

		await streamToDisk({
			url: "https://example.test/file",
			destination,
			context: "test",
			retry: { maxAttempts: 5, baseDelayMs: 2000, maxDelayMs: 5000 },
			clock,
			random: () => 0.5,
		})

		// Attempt 1 sleeps 1500 ms (2000 * 0.75).
		// Attempt 2 sleeps 3000 ms (4000 * 0.75).
		// Attempt 3 caps at 5000 ms and sleeps 3750 ms (5000 * 0.75).
		expect(calls).toBe(4)
		expect(clock.sleepCalls).toEqual([1500, 3000, 3750])
		await expect(readLocalTextFile(destination)).resolves.toBe(CHUNKS.join(""))
	})

	it("retries transport failures and 5xx statuses, and throws after maxAttempts are exhausted", async () => {
		let calls = 0

		vi.stubGlobal("fetch", async () => {
			calls++

			if (calls === 1) throw new TypeError("fetch failed")

			return new Response("too many requests", { status: 429, headers: { "retry-after": "2" } })
		})

		const clock = createFakeClock()
		await using scratch = await temporaryDirectory()
		const destination = scratch.path("exhausted.bin")

		const error = await streamToDisk({
			url: "https://example.test/file",
			destination,
			context: "test",
			retry: { maxAttempts: 3, baseDelayMs: 1000 },
			clock,
			random: () => 1,
		}).catch((caught: unknown) => caught)

		expect(calls).toBe(3)
		expect(clock.sleepCalls).toEqual([1000, 2000])
		expect(error).toBeInstanceOf(StreamHTTPStatusError)
		expect((error as StreamHTTPStatusError).status).toBe(429)
		await expect(pathExists(destination)).resolves.toBe(false)
		await expect(pathExists(`${destination}.part`)).resolves.toBe(false)
	})

	it("does not retry non-transient 4xx statuses even when Retry-After is present", async () => {
		let calls = 0

		vi.stubGlobal("fetch", async () => {
			calls++

			return new Response("forbidden", { status: 403, headers: { "retry-after": "1" } })
		})

		const clock = createFakeClock()
		await using scratch = await temporaryDirectory()

		await expect(
			streamToDisk({
				url: "https://example.test/file",
				destination: scratch.path("forbidden.bin"),
				context: "test",
				retry: { maxAttempts: 4, baseDelayMs: 1000 },
				clock,
			})
		).rejects.toBeInstanceOf(StreamHTTPStatusError)

		expect(calls).toBe(1)
		expect(clock.sleepCalls).toEqual([])
	})
})
