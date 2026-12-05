// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { summarizeSnapshotCounts, writeGauntletSnapshot } from "mailwoman/tools/eval-harness/gauntlet/snapshot/io"
import { ExternalEngine } from "mailwoman/tools/eval-harness/gauntlet/snapshot/protocol"
import {
	GAUNTLET_SNAPSHOT_FORMAT,
	type GauntletSnapshotAnswer,
	SnapshotAnswerStatus,
	SnapshotCountryHint,
} from "mailwoman/tools/eval-harness/gauntlet/snapshot/schema"
import { describe, expect, it } from "vitest"

import { runCompare } from "#dev-mcp/compare"
import type { EngineRegistryLike } from "#dev-mcp/engine/registry"
import { stubEngine, stubEngineRegistry } from "#dev-mcp/test/stub-registry"

const ANDORRA = { lat: 42.5063, lon: 1.5218 }
const PARIS = { lat: 48.8566, lon: 2.3522 }

function stubRegistry(point: { lat: number | null; lon: number | null }): EngineRegistryLike {
	const engine = stubEngine({
		engineID: "stub",
		effective: { locale: "en-US" },
		fingerprint: { digest: "tree0", gitHead: "head0", dirtyFiles: [] as string[] },
		buildMs: 1,
		uses: 1,
		session: {
			geocode: async () => ({
				result: {
					components: {},
					lat: point.lat,
					lon: point.lon,
					resolution_tier: point.lat === null ? "none" : "admin",
					locality: "stub",
					region: null,
					hierarchy: [],
				},
				timing: { total: 1 },
			}),
			[Symbol.dispose]: () => undefined,
		},
	})

	return stubEngineRegistry({
		repoRoot: "/tmp/stub",
		maxResident: 2,
		size: 1,
		fingerprint: async () => ({
			digest: "tree0",
			gitHead: "head0",
			dirtyFiles: [],
			newestMtimeMs: 0,
			newestPath: null,
			filesWalked: 1,
		}),
		acquire: async () => engine,
		summaries: () => [],
		evict: async () => true,
		evictAll: async () => 0,
	})
}

async function writeSampleSnapshot(dir: Parameters<typeof writeGauntletSnapshot>[0]): Promise<void> {
	const answers: GauntletSnapshotAnswer[] = [
		{
			id: "literal:0",
			input: "Andorra la Vella, Andorra",
			status: SnapshotAnswerStatus.Answered,
			lat: ANDORRA.lat,
			lon: ANDORRA.lon,
			label: "Andorra la Vella",
			resultType: "city",
			noResultReason: null,
			http_status: 200,
			error: null,
			requested_at: "2026-11-26T04:00:00.000Z",
			raw: { features: [] },
		},
		{
			id: "literal:1",
			input: "Paris, France",
			status: SnapshotAnswerStatus.Failed,
			lat: null,
			lon: null,
			label: null,
			resultType: null,
			noResultReason: "request failed: HTTP 429",
			http_status: 429,
			error: "HTTP 429 Too Many Requests",
			requested_at: "2026-11-26T04:00:01.000Z",
			raw: null,
		},
	]

	await writeGauntletSnapshot(
		dir,
		{
			format: GAUNTLET_SNAPSHOT_FORMAT,
			identity: {
				engine: ExternalEngine.Photon,
				endpoint: "http://127.0.0.1:2323",
				version: "1.3.0",
				version_source: "endpoint",
				data_vintage: "2026-08-03",
				system_scope: null,
				interpolation_enabled: null,
				response_version: null,
				probe: { status_path: "/status", status_http: 200, search_ok: true },
				warnings: [],
			},
			recorded_at: "2026-11-26T04:05:00.000Z",
			inputs: { country_hint: SnapshotCountryHint.None, language: null, limit: 1 },
			case_set: {
				corpus_hash: "abc123",
				case_count: 2,
				truth_case_count: 2,
				built_at: "2026-11-26T00:00:00.000Z",
			},
			counts: summarizeSnapshotCounts(answers),
		},
		answers
	)
}

describe("mwdev_compare — recorded snapshot arm", () => {
	it("grades a recorded snapshot offline without network calls and preserves provenance and failed-request reasons", async () => {
		await using root = await temporaryDirectory("mwdev-snapshot-root-")
		await using runStore = await temporaryDirectory("mwdev-snapshot-runs-")
		const snapshotDir = root.path("gauntlet", "snapshots", "photon-2026-11-26")

		await writeSampleSnapshot(snapshotDir)

		const result = (await runCompare(
			stubRegistry(ANDORRA),
			{
				inputs: {
					kind: "literal",
					why: "verify offline snapshot arm grading",
					inputs: [
						{ input: "Andorra la Vella, Andorra", lat: ANDORRA.lat, lon: ANDORRA.lon, tolerance_m: 1000 },
						{ input: "Paris, France", lat: PARIS.lat, lon: PARIS.lon, tolerance_m: 1000 },
					],
				},
				arm_a: {},
				arm_b: { kind: "snapshot", path: snapshotDir.toString(), label: "photon-2026-11-26" },
				variable: ["engine"],
				grade: "truth",
			},
			{ snapshotDataRoot: root.path, runStoreDir: runStore.path }
		)) as Record<string, unknown>

		expect(result["grade_mode"]).toBe("truth")
		expect(result["n_graded"]).toBe(2)

		const thresholds = result["thresholds"] as Record<string, { a: number; b: number }>

		expect(thresholds["1km"]?.a).toBe(1)
		expect(thresholds["1km"]?.b).toBe(1)

		const provenanceB = result["provenance_b"] as Record<string, unknown>

		expect(provenanceB["arm"]).toBe("snapshot")
		expect(provenanceB["engine"]).toBe("photon")
		expect(provenanceB["version"]).toBe("1.3.0")
		expect(provenanceB["data_vintage"]).toBe("2026-08-03")
		expect(provenanceB["recorded_at"]).toBe("2026-11-26T04:05:00.000Z")

		const warnings = result["warnings"] as string[]

		expect(warnings.some((warning) => warning.includes("failed request"))).toBe(true)
	})

	it("refuses a snapshot path outside the data root", async () => {
		await using root = await temporaryDirectory("mwdev-snapshot-root-only-")
		await using outside = await temporaryDirectory("mwdev-snapshot-outside-")
		await using runStore = await temporaryDirectory("mwdev-snapshot-runs-outside-")

		await writeSampleSnapshot(outside.path)

		await expect(
			runCompare(
				stubRegistry(ANDORRA),
				{
					inputs: {
						kind: "literal",
						why: "verify data-root boundary refusal",
						inputs: [{ input: "Andorra la Vella, Andorra", lat: ANDORRA.lat, lon: ANDORRA.lon }],
					},
					arm_a: {},
					arm_b: { kind: "snapshot", path: outside.path.toString() },
					variable: ["engine"],
				},
				{ snapshotDataRoot: root.path, runStoreDir: runStore.path }
			)
		).rejects.toThrow(/outside the data root/)
	})

	it("keeps live public Photon and Nominatim endpoints refused", async () => {
		await using runStore = await temporaryDirectory("mwdev-snapshot-public-refusal-")

		await expect(
			runCompare(
				stubRegistry(ANDORRA),
				{
					inputs: {
						kind: "literal",
						why: "verify public hosts stay refused for live external arms",
						inputs: ["Andorra la Vella, Andorra"],
					},
					arm_a: {},
					arm_b: { kind: "external", engine: "nominatim", endpoint: "https://nominatim.openstreetmap.org" },
					variable: ["engine"],
				},
				{ runStoreDir: runStore.path }
			)
		).rejects.toThrow(/refused as a scored arm/)
	})
})
