// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The inventory's classifications, against a fixture data root.
 *
 *   These tests keep four artifact states distinct.
 *   They check manifest presence and read success separately.
 *
 *   They also check that third-party artifacts stay outside Mailwoman's inventory counts.
 */

import type { layerschemadatabase } from "@mailwoman/core/layers/schema"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import {
	changeMode,
	createSymbolicLink,
	makeDirectories,
	writeLocalTextFile,
} from "@mailwoman/platform-node/fs/writers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { buildCommandGaps, inventorySentence, Provenance, probeManifest, rebuildHint, takeInventory } from "#data"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

async function dataRoot(): Promise<PathBuilder> {
	return fixtures.use(await temporaryDirectory("mw-inventory-")).path
}

/**
 * A database with a `layer_manifest`, in the shipped shape.
 */
async function manifested(path: PathBuilder, name: string, buildCmd: string): Promise<void> {
	await makeDirectories(path.dirname())

	using db = new DatabaseClient<layerschemadatabase>(path)

	db.exec(`CREATE TABLE layer_manifest (
		name TEXT PRIMARY KEY, version TEXT NOT NULL, schema_version INTEGER NOT NULL, tier TEXT NOT NULL,
		license TEXT NOT NULL, attribution TEXT, source TEXT NOT NULL, source_vintage TEXT NOT NULL,
		build_cmd TEXT NOT NULL, build_sha TEXT NOT NULL, freshness_policy TEXT NOT NULL,
		spine_keys TEXT NOT NULL, created_at TEXT NOT NULL)`)

	db.prepare(
		"INSERT INTO layer_manifest VALUES (?, '1.0', 1, 'shipped', 'ODbL', 'x', 'src', '2026-01-01', ?, 'abc', 'sealed', '{}', '2026-01-01T00:00:00Z')"
	).run(name, buildCmd)
}

/**
 * A built database with no manifest — the ordinary state of most of the data root.
 */
function bare(path: PathBuilder): void {
	using db = new DatabaseClient<layerschemadatabase>(path)

	db.exec("CREATE TABLE rows (id INTEGER PRIMARY KEY)")
}

describe("takeInventory — the four states stay distinct", () => {
	it("separates manifested, unprovenanced, foreign and unreadable", async () => {
		const root = await dataRoot()

		// `db/<layer>/<file>.db` is three segments from the root.
		// The data root's database group stores artifacts at that depth.
		// A depth of two would pass any walk depth bound.
		await makeDirectories(root("db", "poi"))
		await makeDirectories(root("db", "wof"))
		await makeDirectories(root("pelias-rig", "deep"))

		await manifested(root("db", "poi", "poi.db"), "poi", "mailwoman gazetteer build poi")
		bare(root("db", "wof", "candidate.db"))
		// Not SQLite at all.
		// "We couldn't look" must not read as "it has no manifest".
		await writeLocalTextFile("this is not a database", root("db", "wof", "broken.db"))

		const report = await takeInventory({ dataRoot: root })

		expect(report.counts[Provenance.Manifested]).toBe(1)
		expect(report.counts[Provenance.Unprovenanced]).toBe(1)
		expect(report.counts[Provenance.Unreadable]).toBe(1)
	})

	it("does not descend into a foreign root, and says how many it skipped", async () => {
		const root = await dataRoot()

		await makeDirectories(root("pelias-rig", "data"))
		await makeDirectories(root("db", "poi"))
		bare(root("pelias-rig", "data", "theirs.db"))
		await manifested(root("db", "poi", "poi.db"), "poi", "mailwoman gazetteer build poi")

		const report = await takeInventory({ dataRoot: root })

		// The inventory skips rather than classifies a third party's build.
		// It reports the skip so the bounded walk remains visible in coverage results.
		expect(report.skippedForeign).toBe(1)
		expect(report.entries.some((e) => e.path.startsWith("pelias-rig"))).toBe(false)
	})

	it("reports a symlinked artifact's target, because the link IS the choice", async () => {
		const root = await dataRoot()

		await makeDirectories(root("db", "wof"))
		bare(root("db", "wof", "candidate-2026-08-15.db"))

		await createSymbolicLink(root("db", "wof", "candidate-2026-08-15.db"), root("db", "wof", "candidate.db"))

		const report = await takeInventory({ dataRoot: root })
		const link = report.entries.find((e) => e.path === "db/wof/candidate.db")

		expect(link?.linkTarget).toBe("db/wof/candidate-2026-08-15.db")
		// And it still reports the size of what it points at rather than the size of the link.
		expect(link?.bytes).toBeGreaterThan(0)
	})

	it("respects maxDepth and reports the depth it used", async () => {
		const root = await dataRoot()

		await makeDirectories(root("a", "b", "c"))
		bare(root("a", "b", "c", "deep.db"))

		expect((await takeInventory({ dataRoot: root, maxDepth: 1 })).entries).toHaveLength(0)
		expect((await takeInventory({ dataRoot: root, maxDepth: 3 })).entries).toHaveLength(1)
		expect((await takeInventory({ dataRoot: root, maxDepth: 1 })).maxDepth).toBe(1)
	})

	it("reaches a database at the depth the data root's db/ group puts it", async () => {
		// `db/<layer>/<file>.db` is three segments from the root.
		// A default depth bound of two stops at `db/<layer>/`.
		// The report would then omit the database present on disk and understate coverage.
		const root = await dataRoot()

		await makeDirectories(root("db", "wof"))
		bare(root("db", "wof", "candidate.db"))

		const report = await takeInventory({ dataRoot: root })

		expect(report.entries.map((entry) => entry.path)).toEqual(["db/wof/candidate.db"])
		expect(report.maxDepth).toBeGreaterThanOrEqual(3)
	})

	it("reaches a versioned layer four directories down inside db/, and no deeper elsewhere", async () => {
		const root = await dataRoot()

		await makeDirectories(root("db", "addresses", "us-wi", "2026-11-13"))
		await makeDirectories(root("a", "b", "c", "d"))
		bare(root("db", "addresses", "us-wi", "2026-11-13", "lookup.db"))
		bare(root("a", "b", "c", "d", "deep.db"))

		const report = await takeInventory({ dataRoot: root })

		expect(report.entries.map((entry) => entry.path)).toEqual(["db/addresses/us-wi/2026-11-13/lookup.db"])
		expect(report.entries[0]?.note).toBe("the database has no layer_manifest table")
	})

	it("reports a data root that does not exist as holding no databases", async () => {
		const root = await dataRoot()

		expect((await takeInventory({ dataRoot: root("absent") })).entries).toEqual([])
	})

	// A process running as root reads a mode-000 directory, so the case cannot fail there.
	it.skipIf(process.getuid?.() === 0)("names a directory it cannot read instead of omitting it", async () => {
		const root = await dataRoot()
		const locked = root("db", "wof")

		await makeDirectories(locked)
		bare(locked("candidate.db"))
		await changeMode(locked, 0o000)

		try {
			await expect(takeInventory({ dataRoot: root })).rejects.toThrow(`EACCES: permission denied, opendir '${locked}'`)
		} finally {
			await changeMode(locked, 0o755)
		}
	})
})

describe("probeManifest", () => {
	it("returns nothing for a database with no manifest, and an error for a non-database", async () => {
		const root = await dataRoot()

		bare(root("plain.db"))
		await writeLocalTextFile("nope", root("junk.db"))

		expect(probeManifest(root("plain.db"))).toEqual({})
		expect(probeManifest(root("junk.db")).error).toBeDefined()
	})

	it("reads the build command, which is what reproduction needs", async () => {
		const root = await dataRoot()

		await manifested(root("poi.db"), "poi", "mailwoman gazetteer build poi")

		expect(probeManifest(root("poi.db")).manifest?.build_cmd).toBe("mailwoman gazetteer build poi")
	})
})

describe("the reported rate", () => {
	it("excludes foreign and unreadable from the denominator, so the number is improvable", async () => {
		const root = await dataRoot()

		await makeDirectories(root("db", "poi"))
		await makeDirectories(root("db", "wof"))
		await manifested(root("db", "poi", "poi.db"), "poi", "cmd")
		bare(root("db", "wof", "a.db"))
		await writeLocalTextFile("nope", root("db", "wof", "junk.db"))

		const sentence = inventorySentence(await takeInventory({ dataRoot: root }))

		// The inventory lists the unreadable artifact under read failures.
		expect(sentence).toContain("1 of 2")
		expect(sentence).toContain("could not be opened")
	})

	it("reports 0 of 0 without dividing by zero", async () => {
		expect(inventorySentence(await takeInventory({ dataRoot: await dataRoot() }))).toContain("0 of 0")
	})
})

describe("rebuildHint", () => {
	it("gives the build command when the artifact carries one", async () => {
		const root = await dataRoot()

		await manifested(root("poi.db"), "poi", "mailwoman gazetteer build poi")

		const entry = (await takeInventory({ dataRoot: root })).entries[0]!

		expect(rebuildHint(entry)).toBe("mailwoman gazetteer build poi")
	})

	it("says unreproducible rather than inventing a command", async () => {
		const root = await dataRoot()

		bare(root("mystery.db"))

		expect(rebuildHint((await takeInventory({ dataRoot: root })).entries[0]!)).toContain("no provenance")
	})
})

describe("buildCommandGaps — a manifest is only worth its build command", () => {
	it("flags a path the workspace regroup moved", async () => {
		// A built database can retain `node osm/out/scripts/build-rooftop-database.js`
		// after the source moves under `packages/osm/`.
		// The inventory must report that stale path even when the database has a manifest.
		const root = await dataRoot()

		await expect(buildCommandGaps("node osm/out/scripts/build-rooftop-database.js", root)).resolves.toEqual([
			"osm/out/scripts/build-rooftop-database.js",
		])
	})

	it("treats a bare CLI verb as runnable rather than guessing", async () => {
		// The check runs `mailwoman gazetteer build poi` through the CLI.
		// A gap report would include artifacts that already have the best coverage.
		await expect(buildCommandGaps("mailwoman gazetteer build poi", await dataRoot())).resolves.toEqual([])
	})

	it("passes a path that does exist", async () => {
		const root = await dataRoot()

		await makeDirectories(root("scripts"))
		await writeLocalTextFile("", root("scripts", "build.ts"))

		await expect(buildCommandGaps("node scripts/build.ts", root)).resolves.toEqual([])
	})
})
