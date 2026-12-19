// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { gzip } from "@mailwoman/core/fs/compression"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import {
	ensureMessyStreetsDataset,
	messyStreetsSliceSpecs,
	parseTable4Reference,
	parseUpstreamSliceText,
	readMessyStreetsGoldRows,
	sanitizePythonJSONLine,
} from "#tools/eval-harness/messy-streets/dataset"

describe("sanitizePythonJSONLine", () => {
	it("replaces bare Python NaN and Infinity tokens while preserving quoted strings", () => {
		const raw =
			'{"addressRegion": NaN, "postOfficeBoxNumber": NaN, "street": "NaN Street Infinity", "x": -Infinity, "y": Infinity}'

		const parsed = parseJSONStrict<Record<string, unknown>>(sanitizePythonJSONLine(raw))

		expect(parsed).toEqual({
			addressRegion: null,
			postOfficeBoxNumber: null,
			street: "NaN Street Infinity",
			x: null,
			y: null,
		})
	})

	it("preserves escaped quotes inside string values containing NaN", () => {
		const raw = '{"note": "He said \\"NaN\\" here", "missing": NaN}'
		const parsed = parseJSONStrict<Record<string, unknown>>(sanitizePythonJSONLine(raw))

		expect(parsed).toEqual({
			note: 'He said "NaN" here',
			missing: null,
		})
	})
})

describe("parseUpstreamSliceText", () => {
	it("extracts observations 1..N with coordinates and drops observations above the cap", () => {
		const lines = [
			'{"idx": 1, "id": "101", "input": "165 East 200 South Salt Lake City UT 84111 USA", "target": "9X0RVV", "aux": {"geohash10": "9x0rvvp475", "source": "hq_10000", "address": {"latitude": 40.7651733, "longitude": -111.8860053, "addressRegion": NaN, "addressCountry": "USA"}}}',
			'{"idx": 2, "id": "102", "input": "Wheatley Hall Road Doncaster DN2 4PE Großbritannien", "target": "gcx0x5", "aux": {"geohash10": "gcx0x5u1g4", "source": "hq_10000", "address": {"latitude": 53.546302, "longitude": -1.093005, "addressCountry": "Großbritannien"}}}',
			'{"idx": 3, "id": "103", "input": "Ignored row", "target": "u09tvw", "aux": {}}',
		].join("\n")

		const rows = parseUpstreamSliceText(lines, 6, 1, 2)

		expect(rows).toEqual([
			{
				resolution: 6,
				run: 1,
				observation: 1,
				id: "101",
				input: "165 East 200 South Salt Lake City UT 84111 USA",
				target: "9x0rvv",
				truthLat: 40.7651733,
				truthLon: -111.8860053,
				truthGeohash10: "9x0rvvp475",
				country: "USA",
				source: "hq_10000",
			},
			{
				resolution: 6,
				run: 1,
				observation: 2,
				id: "102",
				input: "Wheatley Hall Road Doncaster DN2 4PE Großbritannien",
				target: "gcx0x5",
				truthLat: 53.546302,
				truthLon: -1.093005,
				truthGeohash10: "gcx0x5u1g4",
				country: "Großbritannien",
				source: "hq_10000",
			},
		])
	})
})

describe("parseTable4Reference", () => {
	it("parses and sorts published Table 4 entries and preserves withheld markers", () => {
		const parsed = parseTable4Reference({
			values: {
				"Nominatim API": {
					CRR: { mean: 68.2, sem: 4.3 },
					GH1: { mean: 68.2, sem: 4.3 },
					GH4: { mean: 66.6, sem: 4.7 },
					GH6: { mean: 55.6, sem: 3.6 },
				},
				"Mapbox API": {
					CRR: { mean: 99.1, sem: 0.5 },
					GH1: { mean: 98.6, sem: 0.7 },
					GH4: { mean: 95.1, sem: 1.5 },
					GH6: { mean: 81, sem: 2.9 },
				},
			},
			withheld_rows: { rows: ["Mapbox API"] },
		})

		expect(parsed).toEqual([
			{
				engine: "Mapbox API",
				crr: { mean: 99.1, twoSEM: 0.5 },
				gh1: { mean: 98.6, twoSEM: 0.7 },
				gh4: { mean: 95.1, twoSEM: 1.5 },
				gh6: { mean: 81, twoSEM: 2.9 },
				withheldFromPaper: true,
			},
			{
				engine: "Nominatim API",
				crr: { mean: 68.2, twoSEM: 4.3 },
				gh1: { mean: 68.2, twoSEM: 4.3 },
				gh4: { mean: 66.6, twoSEM: 4.7 },
				gh6: { mean: 55.6, twoSEM: 3.6 },
				withheldFromPaper: false,
			},
		])
	})
})

describe("ensureMessyStreetsDataset", () => {
	it("fetches all 30 slices concurrently, normalizes JSONL, and serves subsequent reads from verified cache", async () => {
		await using scratch = await temporaryDirectory("mailwoman-messy-streets-test-")
		const specs = messyStreetsSliceSpecs()

		expect(specs).toHaveLength(30)

		const payloads = new Map<string, Uint8Array | string | Record<string, unknown>>([
			["https://example.test/artifact/LICENSE-DATA", "Research use notice\n"],
			[
				"https://example.test/artifact/data/expected/table4.json",
				{
					values: {
						"Nominatim API": {
							CRR: { mean: 68.2, sem: 4.3 },
							GH1: { mean: 68.2, sem: 4.3 },
							GH4: { mean: 66.6, sem: 4.7 },
							GH6: { mean: 55.6, sem: 3.6 },
						},
					},
					withheld_rows: { rows: [] },
				},
			],
		])

		for (const spec of specs) {
			const lines: string[] = []
			const target = "u09tvw".slice(0, spec.resolution)

			for (let obs = 1; obs <= 105; obs += 1) {
				lines.push(
					`{"idx": ${obs}, "id": "${spec.run}-${obs}", "input": "10 Rue de Rivoli 75004 Paris FR #${obs}", "target": "${target}", "aux": {"geohash10": "u09tvw0f6s", "source": "hq_10000", "address": {"latitude": 48.8566, "longitude": 2.3522, "addressRegion": NaN, "addressCountry": "FR"}}}`
				)
			}

			payloads.set(`https://example.test/${spec.upstreamPath}`, await gzip(Buffer.from(lines.join("\n"), "utf8")))
		}

		let calls = 0

		const fakeClient = {
			fetch: async <T>(config: { url: string }): Promise<{ data: T }> => {
				calls += 1
				const data = payloads.get(config.url)

				if (data == null) throw new Error(`Unexpected URL ${config.url}`)

				return { data: data as T }
			},
		}

		const first = await ensureMessyStreetsDataset({
			cacheDir: scratch.path("cache"),
			baseURL: "https://example.test",
			fetchConcurrency: 4,
			client: fakeClient as never,
		})

		expect(first.cacheHit).toBe(false)
		expect(calls).toBe(32)
		expect(first.manifest.rowCount).toBe(3000)
		expect(first.manifest.distinctInputs).toBe(100)

		const rows = await readMessyStreetsGoldRows(first.goldPath)

		expect(rows).toHaveLength(3000)
		expect(rows[0]).toMatchObject({ resolution: 1, run: 1, observation: 1, target: "u" })
		expect(rows.at(-1)).toMatchObject({ resolution: 6, run: 10, observation: 100, target: "u09tvw" })

		const second = await ensureMessyStreetsDataset({
			cacheDir: scratch.path("cache"),
			baseURL: "https://example.test",
			client: fakeClient as never,
		})

		expect(second.cacheHit).toBe(true)
		expect(calls).toBe(32)

		// A corrupted gold.jsonl invalidates the checksum check and triggers a rebuild from cached `.jsonl.gz` files.
		await writeLocalTextFile("corrupted\n", first.goldPath)

		const third = await ensureMessyStreetsDataset({
			cacheDir: scratch.path("cache"),
			baseURL: "https://example.test",
			client: fakeClient as never,
		})

		expect(third.cacheHit).toBe(false)
		expect(calls).toBe(34)
		expect(await readMessyStreetsGoldRows(third.goldPath)).toHaveLength(3000)
	})
})
