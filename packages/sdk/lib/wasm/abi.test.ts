// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { preferredWasmVariant, Staging } from "#wasm/abi"

describe("wasm/abi", () => {
	it("reports a valid wasm variant for the SIMD128 probe", () => {
		expect(["simd", "scalar"]).toContain(preferredWasmVariant())
	})

	it("reuses and releases Staging allocations", () => {
		const calls: string[] = []
		let nextPtr = 10

		const staging = new Staging({
			alloc(len) {
				calls.push(`alloc:${len}`)

				return nextPtr++
			},
			dealloc(ptr, len) {
				calls.push(`dealloc:${ptr}:${len}`)
			},
		})

		expect(staging.reserve(8)).toBe(10)
		expect(staging.reserve(4)).toBe(10)
		expect(staging.reserve(16)).toBe(11)
		staging.release()

		expect(calls).toEqual(["alloc:8", "dealloc:10:8", "alloc:16", "dealloc:11:16"])
	})
})
