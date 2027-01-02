// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { afterAll, afterEach, describe, expect, it, vi } from "vitest"

const recordedDelays: number[] = []

vi.doMock("node:timers/promises", () => ({
	setTimeout: (milliseconds: number, _value?: unknown, options?: { signal?: AbortSignal }) => {
		recordedDelays.push(milliseconds)

		return new Promise<void>((resolve, reject) => {
			if (options?.signal?.aborted) {
				reject(options.signal.reason)

				return
			}

			const onAbort = () => reject(options?.signal?.reason)

			options?.signal?.addEventListener("abort", onAbort, { once: true })

			queueMicrotask(() => {
				options?.signal?.removeEventListener("abort", onAbort)
				resolve()
			})
		})
	},
}))

vi.resetModules()

const { tryWithBackoff } = await import("#utils/sleep")

afterAll(() => {
	vi.doUnmock("node:timers/promises")
	vi.resetModules()
})

afterEach(() => {
	recordedDelays.length = 0
	vi.restoreAllMocks()
})

describe("tryWithBackoff", () => {
	it("scales delay by attempt index and skips sleeping after the final failure", async () => {
		vi.spyOn(Math, "random").mockReturnValue(0)
		const error = new Error("boom")

		const fn = vi.fn(() => {
			throw error
		})

		await expect(tryWithBackoff(3, fn)).rejects.toBe(error)
		expect(fn).toHaveBeenCalledTimes(3)
		expect(recordedDelays).toEqual([1000, 2000])
	})

	it("aborts backoff sleep when signal fires", async () => {
		const controller = new AbortController()
		const reason = new Error("cancelled")

		controller.abort(reason)

		await expect(
			tryWithBackoff(
				2,
				() => {
					throw new Error("retry")
				},
				controller.signal
			)
		).rejects.toBe(reason)
	})
})
