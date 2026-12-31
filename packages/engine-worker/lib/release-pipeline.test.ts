// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { R2Bucket } from "@cloudflare/workers-types"
import { afterEach, describe, expect, test } from "vitest"

import { loadDefaultReleasePipeline } from "#release-pipeline"

const originalGlobalFetch = globalThis.fetch

afterEach(() => {
	globalThis.fetch = originalGlobalFetch
})

describe("release-pipeline bucket fetch isolation", () => {
	test("loadDefaultReleasePipeline does not hijack concurrent globalThis.fetch calls while awaiting R2", async () => {
		const externalURLs: string[] = []
		const bucketReads: string[] = []

		const sentinelFetch: typeof fetch = async (input) => {
			externalURLs.push(String(input))

			return new Response("original-global-fetch", { status: 200 })
		}

		globalThis.fetch = sentinelFetch

		let releaseBucketRead!: () => void
		let bucketReadStarted!: () => void

		const readStarted = new Promise<void>((resolve) => {
			bucketReadStarted = resolve
		})

		const delayedBucket: Pick<R2Bucket, "get"> = {
			get: async (key: string) => {
				bucketReads.push(key)

				if (bucketReads.length === 1) {
					bucketReadStarted()

					await new Promise<void>((resolve) => {
						releaseBucketRead = resolve
					})
				}

				return null
			},
		}

		const loadPromise = loadDefaultReleasePipeline(delayedBucket, { fetchImpl: sentinelFetch }).catch(
			(error: unknown) => error
		)

		await readStarted

		// While loadDefaultReleasePipeline is suspended awaiting R2, globalThis.fetch must remain untouched.
		expect(globalThis.fetch).toBe(sentinelFetch)

		const concurrentResponse = await globalThis.fetch("https://example.invalid/concurrent")

		expect(await concurrentResponse.text()).toBe("original-global-fetch")
		expect(externalURLs).toEqual(["https://example.invalid/concurrent"])

		releaseBucketRead()

		const result = await loadPromise

		expect(result).toBeInstanceOf(Error)
		expect(bucketReads).toContain("mailwoman/global/releases.json")
		expect(globalThis.fetch).toBe(sentinelFetch)
	})
})
