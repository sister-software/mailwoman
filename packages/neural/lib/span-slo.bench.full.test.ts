// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Browser-runtime span SLO probe over `WebNeuralWASMRunner` (`neural-infer-simd.wasm`).
 *
 *   The file reports a wall-clock number rather than asserting one, since a
 *   timing threshold in CI is a flake generator.
 *
 *   It is a `.full.test.ts` file because it needs two staged `MWN1` weights
 *   caches under `$MAILWOMAN_TEMP_ROOT`.
 *   CI checkouts do not contain those caches.
 */

import { tempRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import type { PathBuilder } from "path-ts"
import { describe, expect, it } from "vitest"

import { DEFAULT_BYTE_WINDOW, segmentByteUnits } from "#input/byte-units"
import { WebNeuralWASMRunner } from "#web/wasm-runner"
import { weightsCachePackageDir } from "#weights"

/**
 * The two staged weights caches this benchmark compares, under `$MAILWOMAN_TEMP_ROOT`.
 *
 * `weightsCachePackageDir` owns the `node_modules/<package>` segment, so a hand-assembled
 * path into it would read a missing artifact as absent rather than as a path mistake.
 */
function stagedModel(cacheName: string): PathBuilder {
	return weightsCachePackageDir(tempRootPath(cacheName), "en-us")("model.mwn1")
}

const V264 = stagedModel("v264-cache")
const V301 = stagedModel("v301-cache")
const have = (await pathExists(V264)) && (await pathExists(V301))

describe.skipIf(!have)("#727 span SLO (WebNeuralWASMRunner)", () => {
	it("reports the browser-runtime cost of the span graph", async () => {
		const units = segmentByteUnits("1600 Pennsylvania Ave NW, Washington, DC 20500")

		const bench = async (path: PathBuilder): Promise<{ ms: number; spans: boolean }> => {
			const runner = await WebNeuralWASMRunner.fromBytes(new Uint8Array(await readLocalBuffer(path)))

			for (let i = 0; i < 8; i++) {
				await runner.inferByteStem(units, DEFAULT_BYTE_WINDOW)
			}

			const t0 = performance.now()
			const N = 40
			let spans = false

			for (let i = 0; i < N; i++) {
				spans = !!(await runner.inferByteStem(units, DEFAULT_BYTE_WINDOW)).spanScores
			}

			await runner.release()

			return { ms: (performance.now() - t0) / N, spans }
		}

		const a = await bench(V264)
		const b = await bench(V301)

		console.log(`\n  v264 (no spans) : ${a.ms.toFixed(2)} ms/infer  spans=${a.spans}`)
		console.log(`  v301 (spans)    : ${b.ms.toFixed(2)} ms/infer  spans=${b.spans}`)
		console.log(`  delta           : ${(b.ms - a.ms).toFixed(2)} ms (${((100 * (b.ms - a.ms)) / a.ms).toFixed(1)}%)`)
		console.log(`  NOTE: v301 unflattens spans on EVERY infer here — the full cost, not logits-only.\n`)

		// The test reports timing without asserting a value because machine performance varies.
		// The invariant under test is that v264 emits no span scores and v301 does.
		expect(a.spans).toBe(false)
		expect(b.spans).toBe(true)
	}, 300_000)
})
