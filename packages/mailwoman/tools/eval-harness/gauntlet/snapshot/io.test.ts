// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import {
	assertSnapshotCooldownElapsed,
	assertSnapshotPathInsideDataRoot,
	readGauntletSnapshot,
	snapshotAnswerToExternalAnswer,
	summarizeSnapshotCounts,
	writeGauntletSnapshot,
} from "#tools/eval-harness/gauntlet/snapshot/io"
import { ExternalEngine } from "#tools/eval-harness/gauntlet/snapshot/protocol"
import {
	GAUNTLET_SNAPSHOT_FORMAT,
	type GauntletSnapshotAnswer,
	type GauntletSnapshotManifest,
	SNAPSHOT_ANSWERS_FILE,
	SnapshotAnswerStatus,
	SnapshotCountryHint,
} from "#tools/eval-harness/gauntlet/snapshot/schema"

function sampleAnswers(): GauntletSnapshotAnswer[] {
	return [
		{
			id: "us-rockefeller",
			input: "30 Rockefeller Plaza, New York, NY 10112",
			status: SnapshotAnswerStatus.Answered,
			lat: 40.7587,
			lon: -73.9787,
			label: "30 Rockefeller Plaza",
			resultType: "house",
			noResultReason: null,
			http_status: 200,
			error: null,
			requested_at: "2026-11-26T04:00:00.000Z",
			raw: { features: [{ geometry: { type: "Point", coordinates: [-73.9787, 40.7587] } }] },
		},
		{
			id: "xx-unmatched",
			input: "No Such Place Anywhere",
			status: SnapshotAnswerStatus.Empty,
			lat: null,
			lon: null,
			label: null,
			resultType: null,
			noResultReason: "the endpoint returned no features",
			http_status: 200,
			error: null,
			requested_at: "2026-11-26T04:00:01.000Z",
			raw: { features: [] },
		},
		{
			id: "fr-rate-limited",
			input: "3bis Rue des Lyonnais, 75005 Paris, France",
			status: SnapshotAnswerStatus.Failed,
			lat: null,
			lon: null,
			label: null,
			resultType: null,
			noResultReason: "request failed: HTTP 429",
			http_status: 429,
			error: "HTTP 429 Too Many Requests",
			requested_at: "2026-11-26T04:00:02.000Z",
			raw: null,
		},
	]
}

function sampleManifest(
	answers: readonly GauntletSnapshotAnswer[],
	overrides: Partial<GauntletSnapshotManifest> = {}
): GauntletSnapshotManifest {
	return {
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
			corpus_hash: "abc123def456",
			case_count: 1000,
			truth_case_count: answers.length,
			built_at: "2026-11-26T00:00:00.000Z",
		},
		counts: summarizeSnapshotCounts(answers),
		...overrides,
	}
}

describe("gauntlet snapshot reader and writer", () => {
	it("round-trips answered, empty, and failed rows without turning a failure into an empty answer", async () => {
		await using dir = await temporaryDirectory("gauntlet-snapshot-io-")
		const answers = sampleAnswers()
		const manifest = sampleManifest(answers)

		await writeGauntletSnapshot(dir.path, manifest, answers)
		const loaded = await readGauntletSnapshot(dir.path)

		expect(loaded.manifest).toEqual(manifest)
		expect(loaded.answers).toEqual(answers)

		const failedRow = loaded.answers.find((row) => row.id === "fr-rate-limited")!

		expect(failedRow.status).toBe(SnapshotAnswerStatus.Failed)
		expect(failedRow.http_status).toBe(429)
		expect(failedRow.error).toBe("HTTP 429 Too Many Requests")

		const projected = snapshotAnswerToExternalAnswer(failedRow)

		expect(projected.lat).toBeNull()
		expect(projected.lon).toBeNull()
		expect(projected.noResultReason).toContain("HTTP 429")
		expect(projected.noResultReason).toContain("failed")
	})

	it("refuses a snapshot whose answers.jsonl is missing a line compared to manifest.json", async () => {
		await using dir = await temporaryDirectory("gauntlet-snapshot-missing-")
		const answers = sampleAnswers()
		const manifest = sampleManifest(answers)

		await writeGauntletSnapshot(dir.path, manifest, answers)

		// Drop the last row so manifest.counts.total disagrees with answers.jsonl.
		const truncated = answers
			.slice(0, 2)
			.map((row) => stringifyJSON(row))
			.join("\n")

		await writeLocalTextFile(`${truncated}\n`, dir.path(SNAPSHOT_ANSWERS_FILE))

		await expect(readGauntletSnapshot(dir.path)).rejects.toThrow(/disagrees with its manifest counts/)
	})

	it("refuses a failed row masquerading as empty with an error message", async () => {
		await using dir = await temporaryDirectory("gauntlet-snapshot-empty-error-")

		const badRow: GauntletSnapshotAnswer = {
			...sampleAnswers()[1]!,
			error: "HTTP 500",
		}

		await expect(writeGauntletSnapshot(dir.path, sampleManifest([badRow]), [badRow])).rejects.toThrow(/record failures/)
	})

	it("enforces data-root containment and refuses paths outside the data root", async () => {
		await using root = await temporaryDirectory("gauntlet-snapshot-root-")
		await using outside = await temporaryDirectory("gauntlet-snapshot-outside-")

		const inside = root.path("gauntlet", "snapshots", "photon-2026-11-26")

		expect(assertSnapshotPathInsideDataRoot(inside, root.path).toString()).toBe(inside.toString())
		expect(() => assertSnapshotPathInsideDataRoot(outside.path, root.path)).toThrow(/outside the data root/)

		expect(() => assertSnapshotPathInsideDataRoot(root.path("..", "escape"), root.path)).toThrow(
			/outside the data root/
		)
	})

	it("refuses a new snapshot for an engine when an existing snapshot is younger than the cooldown", async () => {
		await using root = await temporaryDirectory("gauntlet-snapshot-cooldown-")
		const answers = sampleAnswers()

		await writeGauntletSnapshot(
			root.path("photon-2026-11-26"),
			sampleManifest(answers, { recorded_at: "2026-11-26T04:05:00.000Z" }),
			answers
		)

		await expect(
			assertSnapshotCooldownElapsed(root.path, ExternalEngine.Photon, 30, new Date("2026-12-05T00:00:00.000Z"))
		).rejects.toThrow(/younger than the 30-day minimum age/)

		await expect(
			assertSnapshotCooldownElapsed(root.path, ExternalEngine.Photon, 7, new Date("2026-12-05T00:00:00.000Z"))
		).resolves.toBeUndefined()

		await expect(
			assertSnapshotCooldownElapsed(root.path, ExternalEngine.Nominatim, 30, new Date("2026-12-05T00:00:00.000Z"))
		).resolves.toBeUndefined()
	})
})
