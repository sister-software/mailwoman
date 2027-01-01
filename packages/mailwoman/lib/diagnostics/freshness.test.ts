// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { stampLayerManifest } from "@mailwoman/gazetteer/tools/pipeline/manifest/stamp-manifest"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { ManifestState, readFreshness } from "#diagnostics/freshness"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

async function scratchDirectory(): Promise<PathBuilder> {
	return fixtures.use(await temporaryDirectory("mw-freshness-")).path
}

async function stamped(path: PathBuilder, name: string, createdAt: string): Promise<PathBuilder> {
	await stampLayerManifest(path, {
		name,
		version: "2026-08-17",
		schemaVersion: 1,
		tier: LayerTier.BuildLocal,
		license: "ODbL-1.0",
		source: "admin-global-priority@2026-08-17",
		sourceVintage: "postcode-databases=24",
		buildCmd: "mailwoman gazetteer build candidate",
		buildSHA: "abc1234",
		freshnessPolicy: LayerFreshnessPolicy.Sealed,
		spineKeys: { wofID: "spr_id" },
		createdAt,
		attribution: null,
		sourceRecords: null,
	})

	return path
}

function bare(path: PathBuilder): PathBuilder {
	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec("CREATE TABLE rows (id INTEGER PRIMARY KEY)")

	return path
}

describe("readFreshness — a stamped artifact", () => {
	it("reports the build date, the identity, and what it was built from", async () => {
		const path = await stamped((await scratchDirectory())("candidate.db"), "candidate", "2026-08-17T19:21:17.000Z")

		const [entry] = (await readFreshness([{ name: "gazetteer", path }])).artifacts

		expect(entry?.manifest).toBe(ManifestState.Present)
		expect(entry?.built).toBe("2026-08-17T19:21:17.000Z")
		expect(entry?.version).toBe("candidate@2026-08-17")

		expect(entry?.sources).toEqual(["admin-global-priority@2026-08-17", "postcode-databases=24"])
		expect(entry?.reason).toBeNull()
	})

	it("dates the whole report from the newest artifact it read", async () => {
		const root = scratchDirectory()
		const older = await stamped((await root)("admin.db"), "admin-global-priority", "2026-08-10T00:00:00.000Z")
		const newer = await stamped((await root)("candidate.db"), "candidate", "2026-08-17T19:21:17.000Z")

		const report = await readFreshness([
			{ name: "gazetteer", path: newer },
			{ name: "reverse-admin", path: older },
		])

		expect(report.dataUpdated).toBe("2026-08-17T19:21:17.000Z")
		expect(report.artifacts).toHaveLength(2)
	})
})

describe("readFreshness — an artifact that cannot state its provenance", () => {
	it("reports an unstamped artifact's own absence rather than omitting it", async () => {
		const path = bare((await scratchDirectory())("candidate.db"))

		const report = await readFreshness([{ name: "gazetteer", path }])
		const [entry] = report.artifacts

		expect(entry?.manifest).toBe(ManifestState.Absent)
		expect(entry?.name).toBe("gazetteer")
		expect(entry?.path).toBe(path.toString())
		expect(entry?.reason).toContain("predates the layer interface")

		expect(entry?.built).toBeNull()
		expect(report.dataUpdated).toBeNull()
	})

	it("reports a missing file as absence, not as a throw", async () => {
		const path = (await scratchDirectory())("never-built.db")

		const [entry] = (await readFreshness([{ name: "gazetteer", path }])).artifacts

		expect(entry?.manifest).toBe(ManifestState.Absent)
		expect(entry?.reason).toBe("artifact is not on disk")
	})

	it("keeps 'could not open it' apart from 'it has no manifest'", async () => {
		const path = (await scratchDirectory())("truncated.db")

		await writeLocalTextFile("this is not a database", path)

		const [entry] = (await readFreshness([{ name: "gazetteer", path }])).artifacts

		expect(entry?.manifest).toBe(ManifestState.Unreadable)
		expect(entry?.reason).not.toBeNull()
	})

	it("Refuses a stamp it cannot date instead of dropping it from the maximum", async () => {
		const path = await stamped((await scratchDirectory())("candidate.db"), "candidate", "whenever")

		const report = await readFreshness([{ name: "gazetteer", path }])
		const [entry] = report.artifacts

		expect(entry?.manifest).toBe(ManifestState.Unreadable)
		expect(entry?.reason).toContain("created_at")

		expect(report.dataUpdated).toBeNull()
	})

	it("dates a report from the artifacts that could be read, and still lists the ones that could not", async () => {
		const root = scratchDirectory()
		const good = await stamped((await root)("candidate.db"), "candidate", "2026-08-17T19:21:17.000Z")
		const missing = bare((await root)("admin.db"))

		const report = await readFreshness([
			{ name: "gazetteer", path: good },
			{ name: "reverse-admin", path: missing },
		])

		expect(report.dataUpdated).toBe("2026-08-17T19:21:17.000Z")

		expect(report.artifacts.map((artifact) => artifact.manifest)).toEqual([ManifestState.Present, ManifestState.Absent])
	})

	it("redacts full host paths to basenames when redactPaths is enabled", async () => {
		const path = await stamped((await scratchDirectory())("candidate.db"), "candidate", "2026-08-17T19:21:17.000Z")
		const [entry] = (await readFreshness([{ name: "gazetteer", path }], { redactPaths: true })).artifacts

		expect(entry?.path).toBe("candidate.db")
		expect(entry?.path).not.toContain("/")
	})
})
