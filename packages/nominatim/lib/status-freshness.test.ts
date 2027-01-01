// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `/status` over the real freshness reader, the boundary between the artifacts on disk and the wire.
 *
 *   The reader's own states are covered next door in `mailwoman`'s `freshness.test.ts`.
 *   What's The test checks that `data_updated` is omitted when no artifact has a build date.
 *
 *   The endpoint still lists artifacts that have a build date.
 *   A response that uses boot time would look like a dated deployment to every client.
 *   The endpoint exists to let clients distinguish those cases.
 */

import { stampLayerManifest } from "@mailwoman/gazetteer/tools/pipeline/manifest/stamp-manifest"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { readFreshness } from "mailwoman/diagnostics/freshness"
import type { PathBuilder } from "path-ts"
import { afterAll, expect, test } from "vitest"

import { createNominatimApp, type NominatimStatus, nominatimStatus } from "#index"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

/**
 * The one-column table this fixture writes, so the freshness probe reads a file with a declared schema.
 */
interface FreshnessFixtureDatabase {
	rows: { id: number }
}

async function scratchDirectory(): Promise<PathBuilder> {
	const root = fixtures.use(await temporaryDirectory("mw-nominatim-status-")).path

	return root
}

/**
 * A stamped artifact, written through the same `stampLayerManifest` every builder calls.
 */
async function stamped(path: PathBuilder, createdAt: string): Promise<PathBuilder> {
	await stampLayerManifest(path, {
		name: "candidate",
		version: "2026-08-17",
		schemaVersion: 1,
		tier: "build-local",
		license: "ODbL-1.0",
		source: "admin-global-priority@2026-08-17",
		sourceVintage: "postcode-extracts=24",
		buildCmd: "mailwoman gazetteer build candidate",
		buildSHA: "abc1234",
		freshnessPolicy: "sealed",
		spineKeys: { wofID: "spr_id" },
		createdAt,
		attribution: null,
		sourceRecords: null,
	})

	return path
}

/**
 * A built database with no manifest, every gazetteer built before the layer interface.
 */
function bare(path: PathBuilder): PathBuilder {
	using db = new DatabaseClient<FreshnessFixtureDatabase>(path)

	db.exec("CREATE TABLE rows (id INTEGER PRIMARY KEY)")

	return path
}

async function statusBody(paths: Array<{ name: string; path: PathBuilder }>): Promise<NominatimStatus> {
	const status = nominatimStatus(await readFreshness(paths))
	const app = createNominatimApp({ status: async () => status })
	const res = await app.request("/status")

	expect(res.status).toBe(200)

	return (await res.json()) as NominatimStatus
}

test("/status carries data_updated + the mailwoman block when the artifact carries a manifest", async () => {
	const path = await stamped((await scratchDirectory())("candidate.db"), "2026-08-17T19:21:17.000Z")
	const body = await statusBody([{ name: "gazetteer", path }])

	expect(body.status).toBe(0)
	expect(body.message).toBe("OK")
	expect(body.data_updated).toBe("2026-08-17T19:21:17.000Z")

	const [artifact] = body.mailwoman?.artifacts ?? []

	expect(artifact?.name).toBe("gazetteer")
	expect(artifact?.manifest).toBe("present")
	expect(artifact?.version).toBe("candidate@2026-08-17")
	expect(artifact?.built).toBe("2026-08-17T19:21:17.000Z")
})

test("/status omits data_updated when nothing is stamped, and still names the artifact", async () => {
	const root = scratchDirectory()

	const body = await statusBody([
		{ name: "gazetteer", path: bare((await root)("candidate.db")) },
		{ name: "reverse-admin", path: (await root)("never-built.db") },
	])

	// Absent, never fabricated: a client reading this one cannot tell a guessed epoch from a measured one.
	expect(body.data_updated).toBeUndefined()
	expect("data_updated" in body).toBe(false)

	expect(body.mailwoman?.artifacts.map((artifact) => artifact.manifest)).toEqual(["absent", "absent"])
	expect(body.mailwoman?.artifacts.map((artifact) => artifact.name)).toEqual(["gazetteer", "reverse-admin"])
})

test("/status dates itself from the newest artifact and still reports the unstamped one", async () => {
	const root = scratchDirectory()
	const older = await stamped((await root)("admin.db"), "2026-08-10T00:00:00.000Z")
	const newer = await stamped((await root)("candidate.db"), "2026-08-17T19:21:17.000Z")

	const body = await statusBody([
		{ name: "gazetteer", path: newer },
		{ name: "reverse-admin", path: older },
		{ name: "poi", path: bare((await root)("poi.db")) },
	])

	expect(body.data_updated).toBe("2026-08-17T19:21:17.000Z")
	expect(body.mailwoman?.artifacts).toHaveLength(3)
	expect(body.mailwoman?.artifacts.at(-1)?.manifest).toBe("absent")
})
