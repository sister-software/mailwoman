// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The dedicated helper worker behind asynchronous byte-range reads in `range-worker.ts`.
 *
 * On a cross-origin isolated page, `range-worker.ts` spawns one instance of this worker
 * and shares a `SharedArrayBuffer` with it.
 * Each `fetch` message runs an asynchronous HTTP range request so a whole-file HTTP 200
 * answer is cancelled from its response headers before its body is buffered.
 *
 * The helper then writes the validated range bytes or error text into shared memory
 * and wakes `range-worker.ts` through `Atomics.notify`.
 *
 * A host stages the compiled script beside `range-worker.js` and the sqlite-wasm runtime.
 * The script therefore keeps only type-only imports so no bundler is required.
 */

import type { RangeFetchHelperMessage, RangeFetchHelperReply } from "./worker-protocol.ts"

const HTTP_PARTIAL_CONTENT = 206

const SLOT_STATE = 0
const SLOT_HTTP_STATUS = 1
const SLOT_BODY_BYTES = 2
const SLOT_CONTENT_RANGE_BYTES = 3
const HEADER_INT32_COUNT = 4

const CONTENT_RANGE_OFFSET = HEADER_INT32_COUNT * Int32Array.BYTES_PER_ELEMENT
const CONTENT_RANGE_CAPACITY = 256
const PAYLOAD_OFFSET = CONTENT_RANGE_OFFSET + CONTENT_RANGE_CAPACITY

const STATE_OK = 2
const STATE_ERROR = 3

const encoder = new TextEncoder()

let sharedBuffer: SharedArrayBuffer | null = null
let control: Int32Array | null = null

function writeError(httpStatus: number, message: string): void {
	if (!sharedBuffer || !control) return

	const payloadCapacity = sharedBuffer.byteLength - PAYLOAD_OFFSET
	const encoded = encoder.encode(message)
	const length = Math.min(encoded.byteLength, payloadCapacity)

	new Uint8Array(sharedBuffer, PAYLOAD_OFFSET, length).set(encoded.subarray(0, length))

	Atomics.store(control, SLOT_HTTP_STATUS, httpStatus)
	Atomics.store(control, SLOT_CONTENT_RANGE_BYTES, 0)
	Atomics.store(control, SLOT_BODY_BYTES, length)
	Atomics.store(control, SLOT_STATE, STATE_ERROR)
	Atomics.notify(control, SLOT_STATE, 1)
}

async function handleFetch(url: string, start: number, end: number): Promise<void> {
	if (!sharedBuffer || !control) return

	const payloadCapacity = sharedBuffer.byteLength - PAYLOAD_OFFSET

	try {
		const response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } })

		if (response.status !== HTTP_PARTIAL_CONTENT) {
			await response.body?.cancel().catch(() => {})
			writeError(response.status, `Range ${start}-${end} of ${url} returned HTTP ${response.status}`)

			return
		}

		const contentRange = response.headers.get("Content-Range")
		const totalMatch = /\/(\d+)$/u.exec(contentRange ?? "")

		if (!totalMatch) {
			await response.body?.cancel().catch(() => {})
			writeError(response.status, `Range ${start}-${end} of ${url} returned no Content-Range total`)

			return
		}

		const expected = Math.min(end, Number(totalMatch[1]) - 1) - start + 1
		const declaredLengthHeader = response.headers.get("Content-Length")

		if (declaredLengthHeader != null) {
			const declaredLength = Number(declaredLengthHeader)

			if (Number.isFinite(declaredLength) && declaredLength > payloadCapacity) {
				await response.body?.cancel().catch(() => {})

				writeError(
					response.status,
					`Range ${start}-${end} of ${url} returned ${declaredLength} bytes, expected ${expected}`
				)

				return
			}
		}

		let bodyBytes = 0

		if (response.body) {
			const reader = response.body.getReader()
			const target = new Uint8Array(sharedBuffer, PAYLOAD_OFFSET, payloadCapacity)

			try {
				while (true) {
					const { done, value } = await reader.read()

					if (done) break

					if (bodyBytes + value.byteLength > payloadCapacity) {
						await reader.cancel().catch(() => {})

						writeError(
							response.status,
							`Range ${start}-${end} of ${url} returned more than ${payloadCapacity} bytes, expected ${expected}`
						)

						return
					}

					target.set(value, bodyBytes)
					bodyBytes += value.byteLength
				}
			} finally {
				reader.releaseLock()
			}
		} else {
			const body = new Uint8Array(await response.arrayBuffer())

			if (body.byteLength > payloadCapacity) {
				writeError(
					response.status,
					`Range ${start}-${end} of ${url} returned ${body.byteLength} bytes, expected ${expected}`
				)

				return
			}

			new Uint8Array(sharedBuffer, PAYLOAD_OFFSET, body.byteLength).set(body)
			bodyBytes = body.byteLength
		}

		const encodedContentRange = encoder.encode(contentRange ?? "")
		const contentRangeLength = Math.min(encodedContentRange.byteLength, CONTENT_RANGE_CAPACITY)

		new Uint8Array(sharedBuffer, CONTENT_RANGE_OFFSET, contentRangeLength).set(
			encodedContentRange.subarray(0, contentRangeLength)
		)

		Atomics.store(control, SLOT_HTTP_STATUS, response.status)
		Atomics.store(control, SLOT_CONTENT_RANGE_BYTES, contentRangeLength)
		Atomics.store(control, SLOT_BODY_BYTES, bodyBytes)
		Atomics.store(control, SLOT_STATE, STATE_OK)
		Atomics.notify(control, SLOT_STATE, 1)
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error)

		writeError(0, `Range ${start}-${end} of ${url} failed: ${message}`)
	}
}

globalThis.addEventListener("message", (event: MessageEvent<RangeFetchHelperMessage>) => {
	const message = event.data

	if (message.type === "configure") {
		sharedBuffer = message.buffer
		control = new Int32Array(sharedBuffer, 0, HEADER_INT32_COUNT)

		const reply: RangeFetchHelperReply = { type: "ready" }

		globalThis.postMessage(reply)

		return
	}

	if (message.type === "fetch") {
		void handleFetch(message.url, message.start, message.end)
	}
})
