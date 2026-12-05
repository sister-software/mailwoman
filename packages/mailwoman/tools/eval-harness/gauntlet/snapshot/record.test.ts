// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { buildRegressionDB } from "#tools/eval-harness/gauntlet/build/regression-db"
import { loadRegressionCases } from "#tools/eval-harness/gauntlet/cases/load"
import { readGauntletSnapshot } from "#tools/eval-harness/gauntlet/snapshot/io"
import { ExternalEngine } from "#tools/eval-harness/gauntlet/snapshot/protocol"
import { recordGauntletSnapshot } from "#tools/eval-harness/gauntlet/snapshot/record"
import { SnapshotAnswerStatus } from "#tools/eval-harness/gauntlet/snapshot/schema"

const FIXTURE_CASES = [
	stringifyJSON({
		id: "us-rockefeller",
		input: "30 Rockefeller Plaza, New York, NY 10112",
		source: "manual",
		addressKind: "us_venue",
		country: "US",
		status: "pass",
		expectLat: 40.7587,
		expectLon: -73.9787,
		expectToleranceM: 500,
		addedAt: "2026-11-26",
	}),
	stringifyJSON({
		id: "us-parse-only",
		input: "Parse Only Row, Austin, TX",
		source: "manual",
		addressKind: "us_parse",
		country: "US",
		status: "pass",
		addedAt: "2026-11-26",
	}),
]

describe("recordGauntletSnapshot", () => {
	it("records only truth-point cases with raw bodies and preserves failed requests", async () => {
		await using dir = await temporaryDirectory("gauntlet-snapshot-record-")
		const casesDir = dir.path("cases")
		const dbPath = dir.path("regression.db")

		await writeLocalTextFile(`${FIXTURE_CASES.join("\n")}\n`, casesDir("us", "fixture.jsonl"))
		await buildRegressionDB({ casesDir, output: dbPath })
		const liveRows = await loadRegressionCases(casesDir)

		const queried: string[] = []

		const stubClient = {
			endpoint: "http://127.0.0.1:2323",
			probeIdentity: async () => ({
				engine: ExternalEngine.Photon,
				endpoint: "http://127.0.0.1:2323",
				version: "1.3.0",
				version_source: "endpoint" as const,
				data_vintage: "2026-08-03",
				system_scope: null,
				interpolation_enabled: null,
				response_version: null,
				probe: { status_path: "/status", status_http: 200, search_ok: true },
				warnings: [],
			}),
			queryRaw: async (input: string) => {
				queried.push(input)

				return {
					status: SnapshotAnswerStatus.Answered,
					answer: {
						lat: 40.7588,
						lon: -73.9786,
						label: "30 Rockefeller Plaza",
						resultType: "house",
						noResultReason: null,
					},
					httpStatus: 200,
					error: null,
					raw: { features: [{ properties: { name: "30 Rockefeller Plaza" } }] },
					requestedAt: "2026-12-05T12:00:00.000Z",
				}
			},
			[Symbol.asyncDispose]: async () => undefined,
		}

		const recorded = await recordGauntletSnapshot({
			engine: ExternalEngine.Photon,
			endpoint: "http://127.0.0.1:2323",
			databasePath: dbPath,
			snapshotsRoot: dir.path("snapshots"),
			liveRows,
			client: stubClient,
			now: () => new Date("2026-12-05T12:00:05.000Z"),
		})

		expect(queried).toEqual(["30 Rockefeller Plaza, New York, NY 10112"])
		expect(recorded.manifest.case_set.case_count).toBe(2)
		expect(recorded.manifest.case_set.truth_case_count).toBe(1)
		expect(recorded.manifest.counts).toEqual({ total: 1, answered: 1, empty: 0, failed: 0 })

		const reloaded = await readGauntletSnapshot(recorded.outDir)

		expect(reloaded.answers).toHaveLength(1)
		expect(reloaded.answers[0]?.raw).toEqual({ features: [{ properties: { name: "30 Rockefeller Plaza" } }] })
	})

	it("refuses public shared endpoints without explicit allowPublicHost opt-in", async () => {
		await using dir = await temporaryDirectory("gauntlet-snapshot-public-refuse-")

		await expect(
			recordGauntletSnapshot({
				engine: ExternalEngine.Nominatim,
				endpoint: "https://nominatim.openstreetmap.org",
				snapshotsRoot: dir.path("snapshots"),
			})
		).rejects.toThrow(/allow-public-host/)
	})
})
