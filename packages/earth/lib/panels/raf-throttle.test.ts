// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test, vi } from "vitest"

import { createRAFThrottle } from "#panels/raf-throttle"

describe("createRAFThrottle", () => {
	test("coalesces multiple events within one frame and delivers the latest payload", () => {
		const callbacks = new Map<number, FrameRequestCallback>()
		let nextID = 1

		const seen: number[] = []

		const throttled = createRAFThrottle<number>((value) => seen.push(value), {
			requestFrame: (fn) => {
				const id = nextID++

				callbacks.set(id, fn)

				return id
			},
			cancelFrame: (id) => {
				callbacks.delete(id)
			},
		})

		throttled.schedule(1)
		throttled.schedule(2)
		throttled.schedule(3)

		expect(callbacks.size).toBe(1)
		expect(seen).toEqual([])

		const [frameID, flush] = [...callbacks.entries()][0]!

		callbacks.delete(frameID)
		flush(16)

		expect(seen).toEqual([3])

		// A cancel call before the next frame drops any buffered payload.
		throttled.schedule(4)
		throttled.cancel()
		expect(callbacks.size).toBe(0)
		expect(seen).toEqual([3])
	})

	test("invokes cancelFrame on cleanup", () => {
		const cancelSpy = vi.fn()

		const throttled = createRAFThrottle<string>(() => {}, {
			requestFrame: () => 42,
			cancelFrame: cancelSpy,
		})

		throttled.schedule("a")
		throttled.cancel()
		expect(cancelSpy).toHaveBeenCalledWith(42)
	})
})
