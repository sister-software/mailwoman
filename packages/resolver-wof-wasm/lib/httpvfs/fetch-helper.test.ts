// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unit tests for `fetch-helper.ts`: shared-memory protocol, 206 range reads,
 * and cancelling whole-file HTTP 200 or oversized bodies without buffering them.
 */

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"

import type { RangeFetchHelperMessage } from "#httpvfs/worker-protocol"

const SLOT_STATE = 0
const SLOT_HTTP_STATUS = 1
const SLOT_BODY_BYTES = 2
const SLOT_CONTENT_RANGE_BYTES = 3
const HEADER_INT32_COUNT = 4

const CONTENT_RANGE_OFFSET = HEADER_INT32_COUNT * Int32Array.BYTES_PER_ELEMENT
const CONTENT_RANGE_CAPACITY = 256
const PAYLOAD_OFFSET = CONTENT_RANGE_OFFSET + CONTENT_RANGE_CAPACITY

const STATE_PENDING = 1
const STATE_OK = 2
const STATE_ERROR = 3

const WHOLE_CHUNK_BYTES = 64 * 1024
const BODY_CHUNKS = 16_384

const decoder = new TextDecoder()

let listener: ((event: MessageEvent<RangeFetchHelperMessage>) => void) | null = null

function postToHelper(message: RangeFetchHelperMessage): void {
	listener!({ data: message } as MessageEvent<RangeFetchHelperMessage>)
}

async function waitForCompletion(control: Int32Array): Promise<number> {
	const result = Atomics.waitAsync(control, SLOT_STATE, STATE_PENDING, 5000)

	if (result.async) {
		await result.value
	}

	return Atomics.load(control, SLOT_STATE)
}

function createSharedChannel(payloadBytes: number): { buffer: SharedArrayBuffer; control: Int32Array } {
	const buffer = new SharedArrayBuffer(PAYLOAD_OFFSET + payloadBytes)
	const control = new Int32Array(buffer, 0, HEADER_INT32_COUNT)

	postToHelper({ type: "configure", buffer })

	return { buffer, control }
}

beforeAll(async () => {
	vi.stubGlobal("addEventListener", (type: string, handler: (event: MessageEvent<RangeFetchHelperMessage>) => void) => {
		if (type === "message") {
			listener = handler
		}
	})

	vi.stubGlobal("postMessage", () => {})

	await import("#httpvfs/fetch-helper")
})

afterAll(() => {
	vi.unstubAllGlobals()
})

describe("range-fetch-helper", () => {
	test("writes validated 206 range bytes and Content-Range into shared memory and notifies", async () => {
		const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])

		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(payload, {
						status: 206,
						headers: {
							"Content-Range": "bytes 4096-4103/8192",
							"Content-Length": String(payload.byteLength),
						},
					})
			)
		)

		const { buffer, control } = createSharedChannel(4096)

		Atomics.store(control, SLOT_STATE, STATE_PENDING)
		postToHelper({ type: "fetch", url: "https://example.test/data.db", start: 4096, end: 4103 })

		const state = await waitForCompletion(control)

		expect(state).toBe(STATE_OK)
		expect(Atomics.load(control, SLOT_HTTP_STATUS)).toBe(206)
		expect(Atomics.load(control, SLOT_BODY_BYTES)).toBe(payload.byteLength)

		const contentRangeBytes = Atomics.load(control, SLOT_CONTENT_RANGE_BYTES)
		const contentRange = decoder.decode(new Uint8Array(buffer, CONTENT_RANGE_OFFSET, contentRangeBytes).slice())
		const received = new Uint8Array(buffer, PAYLOAD_OFFSET, payload.byteLength).slice()

		expect(contentRange).toBe("bytes 4096-4103/8192")
		expect(received).toEqual(payload)
	})

	test("cancels a whole-file HTTP 200 answer immediately without buffering its body", async () => {
		let pulled = 0
		let cancelled = false

		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++

				if (pulled > BODY_CHUNKS) {
					controller.close()

					return
				}

				controller.enqueue(new Uint8Array(WHOLE_CHUNK_BYTES))
			},
			cancel() {
				cancelled = true
			},
		})

		const fetchMock = vi.fn(async () => new Response(body, { status: 200 }))

		vi.stubGlobal("fetch", fetchMock)

		const { buffer, control } = createSharedChannel(WHOLE_CHUNK_BYTES)

		Atomics.store(control, SLOT_STATE, STATE_PENDING)

		postToHelper({
			type: "fetch",
			url: "https://example.test/candidate.db",
			start: WHOLE_CHUNK_BYTES,
			end: WHOLE_CHUNK_BYTES * 2 - 1,
		})

		const state = await waitForCompletion(control)

		expect(state).toBe(STATE_ERROR)
		expect(Atomics.load(control, SLOT_HTTP_STATUS)).toBe(200)
		expect(cancelled).toBe(true)
		expect(pulled).toBeLessThanOrEqual(1)

		const errorBytes = Atomics.load(control, SLOT_BODY_BYTES)
		const message = decoder.decode(new Uint8Array(buffer, PAYLOAD_OFFSET, errorBytes).slice())

		expect(message).toContain("returned HTTP 200")

		expect(fetchMock).toHaveBeenCalledWith("https://example.test/candidate.db", {
			headers: { Range: `bytes=${WHOLE_CHUNK_BYTES}-${WHOLE_CHUNK_BYTES * 2 - 1}` },
		})
	})

	test("cancels a 206 response missing Content-Range total without reading its body", async () => {
		let cancelled = false
		let pulled = 0

		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++
				controller.enqueue(new Uint8Array(1024))
			},
			cancel() {
				cancelled = true
			},
		})

		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(body, { status: 206 }))
		)

		const { buffer, control } = createSharedChannel(4096)

		Atomics.store(control, SLOT_STATE, STATE_PENDING)
		postToHelper({ type: "fetch", url: "https://example.test/data.db", start: 0, end: 4095 })

		const state = await waitForCompletion(control)

		expect(state).toBe(STATE_ERROR)
		expect(cancelled).toBe(true)
		expect(pulled).toBeLessThanOrEqual(1)

		const errorBytes = Atomics.load(control, SLOT_BODY_BYTES)
		const message = decoder.decode(new Uint8Array(buffer, PAYLOAD_OFFSET, errorBytes).slice())

		expect(message).toContain("returned no Content-Range total")
	})

	test("cancels an oversized streaming 206 response once it exceeds shared buffer capacity", async () => {
		let cancelled = false
		let pulled = 0

		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++
				controller.enqueue(new Uint8Array(2048))
			},
			cancel() {
				cancelled = true
			},
		})

		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(body, {
						status: 206,
						headers: { "Content-Range": "bytes 0-4095/8192" },
					})
			)
		)

		const { buffer, control } = createSharedChannel(4096)

		Atomics.store(control, SLOT_STATE, STATE_PENDING)
		postToHelper({ type: "fetch", url: "https://example.test/data.db", start: 0, end: 4095 })

		const state = await waitForCompletion(control)

		expect(state).toBe(STATE_ERROR)
		expect(cancelled).toBe(true)
		expect(pulled).toBeLessThanOrEqual(4)

		const errorBytes = Atomics.load(control, SLOT_BODY_BYTES)
		const message = decoder.decode(new Uint8Array(buffer, PAYLOAD_OFFSET, errorBytes).slice())

		expect(message).toContain("returned more than 4096 bytes")
	})

	test("reports network errors through shared memory so the waiting worker never hangs", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				throw new TypeError("network down")
			})
		)

		const { buffer, control } = createSharedChannel(4096)

		Atomics.store(control, SLOT_STATE, STATE_PENDING)
		postToHelper({ type: "fetch", url: "https://example.test/data.db", start: 0, end: 4095 })

		const state = await waitForCompletion(control)

		expect(state).toBe(STATE_ERROR)
		expect(Atomics.load(control, SLOT_HTTP_STATUS)).toBe(0)

		const errorBytes = Atomics.load(control, SLOT_BODY_BYTES)
		const message = decoder.decode(new Uint8Array(buffer, PAYLOAD_OFFSET, errorBytes).slice())

		expect(message).toContain("network down")
	})
})
