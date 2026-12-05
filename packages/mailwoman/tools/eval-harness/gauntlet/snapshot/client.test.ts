// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createFakeClock } from "@mailwoman/core/api/test-clocks"
import { stubTransport } from "@mailwoman/core/api/test-transport"
import { describe, expect, it } from "vitest"

import { ExternalSnapshotClient } from "#tools/eval-harness/gauntlet/snapshot/client"
import { ExternalEngine, PUBLIC_SNAPSHOT_MIN_REQUEST_INTERVAL_MS } from "#tools/eval-harness/gauntlet/snapshot/protocol"
import { SnapshotAnswerStatus } from "#tools/eval-harness/gauntlet/snapshot/schema"

const PHOTON_HIT = {
	type: "FeatureCollection",
	features: [
		{
			type: "Feature",
			geometry: { type: "Point", coordinates: [-73.9787, 40.7587] },
			properties: { name: "30 Rockefeller Plaza", type: "house" },
		},
	],
}

describe("ExternalSnapshotClient", () => {
	it("refuses public hosts unless allowPublicHost is explicitly true", () => {
		expect(() => new ExternalSnapshotClient(ExternalEngine.Nominatim, "https://nominatim.openstreetmap.org")).toThrow(
			/refused as a scored arm/
		)

		expect(() => new ExternalSnapshotClient(ExternalEngine.Photon, "https://photon.komoot.io")).toThrow(
			/refused as a scored arm/
		)
	})

	it("enforces at least one request per second when allowPublicHost is true", async () => {
		const clock = createFakeClock()
		const transport = stubTransport([{ body: PHOTON_HIT }], { clock })

		const client = new ExternalSnapshotClient(ExternalEngine.Photon, "https://photon.komoot.io", {
			allowPublicHost: true,
			minRequestIntervalMs: 50,
			clock,
			axios: transport.axios,
		})

		expect(client.effectiveMinRequestIntervalMs).toBe(PUBLIC_SNAPSHOT_MIN_REQUEST_INTERVAL_MS)

		await client.queryRaw("one")
		await client.queryRaw("two")

		expect(clock.sleepCalls).toEqual([PUBLIC_SNAPSHOT_MIN_REQUEST_INTERVAL_MS])
	})

	it("returns raw responses for answered and empty queries and records HTTP errors as failed", async () => {
		const transport = stubTransport([
			{ body: PHOTON_HIT },
			{ body: { type: "FeatureCollection", features: [] } },
			{ status: 429, body: "rate limited" },
		])

		const client = new ExternalSnapshotClient(ExternalEngine.Photon, "http://127.0.0.1:2323", {
			axios: transport.axios,
			retry: false,
			now: () => new Date("2026-12-05T12:00:00.000Z"),
		})

		const hit = await client.queryRaw("30 Rockefeller Plaza, New York, NY 10112")

		expect(hit.status).toBe(SnapshotAnswerStatus.Answered)
		expect(hit.answer.lat).toBeCloseTo(40.7587, 4)
		expect(hit.answer.lon).toBeCloseTo(-73.9787, 4)
		expect(hit.raw).toEqual(PHOTON_HIT)
		expect(hit.httpStatus).toBe(200)
		expect(hit.error).toBeNull()

		const empty = await client.queryRaw("nonexistent place")

		expect(empty.status).toBe(SnapshotAnswerStatus.Empty)
		expect(empty.answer.lat).toBeNull()
		expect(empty.error).toBeNull()

		const failed = await client.queryRaw("rate limited query")

		expect(failed.status).toBe(SnapshotAnswerStatus.Failed)
		expect(failed.answer.lat).toBeNull()
		expect(failed.httpStatus).toBe(429)
		expect(failed.error).toBeTruthy()
	})
})
