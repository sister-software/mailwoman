// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { buildRegressionDB } from "#tools/eval-harness/gauntlet/build/regression-db"
import { loadRegressionCases } from "#tools/eval-harness/gauntlet/cases/load"
import type { GauntletDeps } from "#tools/eval-harness/gauntlet/harness"
import { compareGauntletArms, formatGauntletComparisonMarkdown } from "#tools/eval-harness/gauntlet/snapshot/compare"
import { summarizeSnapshotCounts, writeGauntletSnapshot } from "#tools/eval-harness/gauntlet/snapshot/io"
import { ExternalEngine } from "#tools/eval-harness/gauntlet/snapshot/protocol"
import {
	GAUNTLET_SNAPSHOT_FORMAT,
	type GauntletSnapshotAnswer,
	SnapshotAnswerStatus,
	SnapshotCountryHint,
} from "#tools/eval-harness/gauntlet/snapshot/schema"

const FIXTURE_CASES = [
	stringifyJSON({
		id: "us-hit-both",
		input: "100 Main St, New York, NY",
		source: "manual",
		addressKind: "us_residential",
		country: "US",
		status: "pass",
		expectLat: 40.7128,
		expectLon: -74.006,
		expectToleranceM: 1000,
		addedAt: "2026-11-26",
	}),
	stringifyJSON({
		id: "us-external-only",
		input: "30 Rockefeller Plaza, New York, NY 10112",
		source: "manual",
		addressKind: "us_venue",
		country: "US",
		status: "improvement_target",
		expectLat: 40.7587,
		expectLon: -73.9787,
		expectToleranceM: 500,
		addedAt: "2026-11-26",
	}),
	stringifyJSON({
		id: "fr-added-after-snapshot",
		input: "10 Rue de Rivoli, 75004 Paris",
		source: "manual",
		addressKind: "fr_street",
		country: "FR",
		status: "pass",
		expectLat: 48.8566,
		expectLon: 2.3522,
		expectToleranceM: 500,
		addedAt: "2026-12-01",
	}),
]

function stubMailwomanDeps(answers: Record<string, { lat: number | null; lon: number | null }>): GauntletDeps {
	return {
		geocode: async (input): Promise<GeocodeResult> => {
			const hit = answers[input] ?? { lat: null, lon: null }

			return {
				input,
				components: {},
				dropped_components: null,
				unfollowed_components: null,
				lat: hit.lat,
				lon: hit.lon,
				resolution_tier: hit.lat != null ? "address_point" : "admin",
				epistemic_status: hit.lat != null ? "designated" : "unresolved",
				derivation: null,
				entity: null,
				rooftop: null,
				coordinate_source: null,
				uncertainty_m: null,
				locality: null,
				region: null,
				postcode: null,
				house_number: null,
				street: null,
				venue: null,
				dependent_locality: null,
				unit: null,
				countryCode: null,
				hierarchy: [],
				candidates: [],
				postcode_country_scope: null,
				capital_promotion: null,
				variant_alias_exemption: "not_applied",
				intent_markers: [],
				admin_coherence: null,
				authoritative: null,
			}
		},
		geocodeTraced: async () => {
			throw new Error("not used")
		},
		diagnoseParse: async () => {
			throw new Error("not used")
		},
		gradedBaseOnly: () => false,
		[Symbol.asyncDispose]: async () => undefined,
	}
}

describe("compareGauntletArms", () => {
	it("excludes cases absent from a snapshot from that snapshot's denominator and flags input-hint mismatch", async () => {
		await using dir = await temporaryDirectory("gauntlet-snapshot-compare-")
		const casesDir = dir.path("cases")
		const dbPath = dir.path("regression.db")

		await writeLocalTextFile(`${FIXTURE_CASES.slice(0, 2).join("\n")}\n`, casesDir("us", "fixture.jsonl"))
		await writeLocalTextFile(`${FIXTURE_CASES[2]}\n`, casesDir("fr", "fixture.jsonl"))
		await buildRegressionDB({ casesDir, output: dbPath })
		const liveRows = await loadRegressionCases(casesDir)

		const snapshotAnswers: GauntletSnapshotAnswer[] = [
			{
				id: "us-hit-both",
				input: "100 Main St, New York, NY",
				status: SnapshotAnswerStatus.Answered,
				lat: 40.7129,
				lon: -74.0061,
				label: "100 Main St",
				resultType: "house",
				noResultReason: null,
				http_status: 200,
				error: null,
				requested_at: "2026-11-26T04:00:00.000Z",
				raw: {},
			},
			{
				id: "us-external-only",
				input: "30 Rockefeller Plaza, New York, NY 10112",
				status: SnapshotAnswerStatus.Answered,
				lat: 40.7587,
				lon: -73.9787,
				label: "30 Rockefeller Plaza",
				resultType: "house",
				noResultReason: null,
				http_status: 200,
				error: null,
				requested_at: "2026-11-26T04:00:01.000Z",
				raw: {},
			},
		]

		const snapshotDir = dir.path("snapshots", "photon-2026-11-26")

		await writeGauntletSnapshot(
			snapshotDir,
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
					corpus_hash: "older",
					case_count: 2,
					truth_case_count: 2,
					built_at: "2026-11-26T00:00:00.000Z",
				},
				counts: summarizeSnapshotCounts(snapshotAnswers),
			},
			snapshotAnswers
		)

		const deps = stubMailwomanDeps({
			"100 Main St, New York, NY": { lat: 40.7128, lon: -74.006 },
			"30 Rockefeller Plaza, New York, NY 10112": { lat: null, lon: null },
			"10 Rue de Rivoli, 75004 Paris": { lat: 48.8566, lon: 2.3522 },
		})

		const report = await compareGauntletArms({
			databasePath: dbPath,
			liveRows,
			arms: [
				{
					kind: "mailwoman",
					label: "mailwoman 12.2.0 (hint)",
					version: "12.2.0",
					countryHint: SnapshotCountryHint.Case,
					deps,
				},
				{ kind: "snapshot", label: "Photon 1.3.0", path: snapshotDir },
			],
		})

		expect(report.totalTruthCases).toBe(3)
		expect(report.inputParityWarning).toContain("different country hints")

		const mwHeader = report.arms.find((arm) => arm.label === "mailwoman 12.2.0 (hint)")!
		const photonHeader = report.arms.find((arm) => arm.label === "Photon 1.3.0")!

		expect(mwHeader.overall.covered).toBe(3)
		expect(mwHeader.overall.withinTolerance).toBe(2)

		// The third case (FR) was added after the snapshot, so Photon covers 2 cases and leaves 1 uncovered.
		expect(photonHeader.overall.covered).toBe(2)
		expect(photonHeader.overall.uncovered).toBe(1)
		expect(photonHeader.overall.withinTolerance).toBe(2)

		expect(report.sharedExternalWins.map((row) => row.id)).toEqual(["us-external-only"])
		expect(report.disagreements.map((row) => row.id)).toEqual(["us-external-only"])

		const markdown = formatGauntletComparisonMarkdown(report)

		expect(markdown).toContain("different country hints")
		expect(markdown).toContain("us-external-only")
		expect(markdown).toContain("500 m")
	})
})
