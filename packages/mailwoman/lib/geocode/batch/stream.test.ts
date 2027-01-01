// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { MaskProfileSnapshot } from "@mailwoman/core/pipeline"
import type { SourceRecord } from "@mailwoman/entity-resolution"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { describe, expect, it } from "vitest"

import { geocodeStream } from "#geocode"

const fakeWorker = workspacePath("mailwoman", "lib", "test-fixtures", "fake-geocode-worker.js")

/**
 * What `fake-geocode-worker.js` writes into the `address` slot instead of a geocode:
 * the config locale it was handed and the number of mapped address columns.
 *
 * The test reads the result back so the wiring is observable without a model.
 */
interface WiringEcho {
	tag: string
	cols: number
}

// The fake worker smuggles the echo through the `address` slot, so the value isn't a `PostalAddress`.
// Read the slot as what it is on this wire — unknown JSON — and assert once from there.
const echoOf = (record: SourceRecord): WiringEcho => (record as { address?: unknown }).address as WiringEcho

async function* records(n: number): AsyncIterableIterator<SourceRecord> {
	for (let i = 0; i < n; i++) {
		yield {
			id: String(i),
			source: null,
			name: null,
			organization: null,
			address: null,
			phone: null,
			email: null,
			attributes: null,
			raw: { addr: `addr ${i}` },
		}
	}
}

describe("geocodeStream (wiring, fake worker)", () => {
	it("passes mapping + config to the worker and streams enriched records back", async () => {
		const out: SourceRecord[] = []

		for await (const r of geocodeStream(records(50), {
			mapping: { address: ["addr", "city"] },
			geocode: { dataRoot: "/data", session: { resolveDB: "/x.db", locale: "en-US", defaultCountry: "US" } },
			concurrency: 3,
			batchSize: 8,
			worker: fakeWorker,
		})) {
			out.push(r)
		}

		expect(out).toHaveLength(50)
		// Every record geocoded.
		// Config (locale) + mapping (address col count) reached the worker.
		expect(out.every((r) => echoOf(r).tag === "en-US")).toBe(true)
		expect(echoOf(out[0]!).cols).toBe(2)

		// Records preserved (set comparison — completion order).
		expect(out.map((r) => r.id).toSorted((a, b) => Number(a) - Number(b))).toEqual(
			Array.from({ length: 50 }, (_, i) => String(i))
		)
	})

	it("collects and merges per-worker mask profile snapshots without altering streamed records", async () => {
		const out: SourceRecord[] = []
		let captured: MaskProfileSnapshot | null = null

		for await (const r of geocodeStream(records(50), {
			mapping: { address: ["addr", "city"] },
			geocode: { dataRoot: "/data", session: { resolveDB: "/x.db", locale: "en-US", defaultCountry: "US" } },
			concurrency: 3,
			batchSize: 8,
			worker: fakeWorker,
			profile: {
				onSnapshot: (snapshot) => {
					captured = snapshot
				},
			},
		})) {
			out.push(r)
		}

		expect(out).toHaveLength(50)
		expect(out.every((r) => echoOf(r).tag === "en-US")).toBe(true)
		expect(captured).not.toBeNull()

		const snapshot = captured! as MaskProfileSnapshot

		expect(snapshot.rows).toBe(50)
		expect(snapshot.evictedRows).toBe(0)
		expect(snapshot.entries).toHaveLength(1)
		expect(snapshot.entries[0]?.mask).toBe("99 A+ , A+")
		// 50 rows share 2 distinct administrative tails across all 3 workers, so 48 rows are repeats after merge.
		expect(snapshot.entries[0]?.tailRepeats).toBe(48)
		expect(snapshot.entries[0]?.tailHashes).toHaveLength(2)
	})
})
