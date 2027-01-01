// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { isSymbolicLink, pathExists, readLink, realPath } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { createSymbolicLink, makeDirectories, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePath } from "path-ts"
import { afterEach, describe, expect, it, vi } from "vitest"

import { createDataRootOverlay, removeDataRootOverlay } from "#repo-health/ci/overlay"

const OVERLAY_MARKER = ".mailwoman-data-root-overlay.json"

afterEach(() => {
	vi.unstubAllEnvs()
})

describe("createDataRootOverlay", () => {
	it("pins promoted symlinks to concrete targets so mid-run swaps do not change overlay reads", async () => {
		await using scratch = await temporaryDirectory("data-root-overlay-")
		const source = scratch.path("source")
		const overlay = scratch.path("overlay")

		// Dated artifacts and promoted symlinks (absolute, relative, and chained).
		await writeLocalTextFile("candidate-v1", source("db", "wof", "candidate-global-2026-12-01.db"))
		await writeLocalTextFile("candidate-v2", source("db", "wof", "candidate-global-2026-12-05.db"))

		await createSymbolicLink(source("db", "wof", "candidate-global-2026-12-01.db"), source("db", "wof", "candidate.db"))

		await writeLocalTextFile("osm-v1", source("db", "osm", "places-osm-2026-11-28.db"))
		await writeLocalTextFile("osm-v2", source("db", "osm", "places-osm-2026-12-05.db"))
		await createSymbolicLink("places-osm-2026-11-28.db", source("db", "osm", "places-osm.db"))

		await writeLocalTextFile("fst-v1", source("db", "wof", "fst-per-locale", "fst-en-us-2026-12-01.bin"))
		await writeLocalTextFile("fst-v2", source("db", "wof", "fst-per-locale", "fst-en-us-2026-12-05.bin"))

		await createSymbolicLink("fst-en-us-2026-12-01.bin", source("db", "wof", "fst-per-locale", "fst-en-us.bin"))

		await createSymbolicLink(
			source("db", "wof", "fst-per-locale", "fst-en-us.bin"),
			source("weights", "en-us", "fst-en-us.bin")
		)

		// Regular artifacts across pinned subtrees and pass-through directories.
		await writeLocalTextFile("admin-db", source("db", "wof", "admin-global-priority.db"))
		await writeLocalTextFile("ban-db", source("db", "ban", "address-points-fr.db"))
		await writeLocalTextFile("regression-db", source("gauntlet", "regression.db"))
		await writeLocalTextFile("lexicon-v7", source("gazetteer", "locality-surface-lexicon-v7.json"))
		await writeLocalTextFile("prefix-us", source("postcode-prefix", "postcode-prefix-us.bin"))
		await writeLocalTextFile("cached-bin", source("derived", "weights", "key-a", "postcode-us.bin"))
		await writeLocalTextFile("snapshot-row", source("snapshots", "overture", "2026", "part.txt"))

		const result = await createDataRootOverlay({
			sourceRoot: source,
			overlayRoot: overlay,
			githubEnvPath: null,
		})

		const canonicalSource = await realPath(source)

		expect(result.sourceRoot).toBe(canonicalSource)
		expect(result.overlayRoot).toBe(overlay.toString())
		expect(result.pinnedSymlinks).toBe(4)
		expect(result.danglingSymlinks).toBe(0)

		// Pinned symlinks resolve straight to the concrete dated artifacts.
		expect(await readLink(overlay("db", "wof", "candidate.db"))).toBe(
			resolvePath(canonicalSource, "db", "wof", "candidate-global-2026-12-01.db")
		)

		expect(await readLink(overlay("db", "osm", "places-osm.db"))).toBe(
			resolvePath(canonicalSource, "db", "osm", "places-osm-2026-11-28.db")
		)

		expect(await readLink(overlay("weights", "en-us", "fst-en-us.bin"))).toBe(
			resolvePath(canonicalSource, "db", "wof", "fst-per-locale", "fst-en-us-2026-12-01.bin")
		)

		// Non-pinned directories stay linked at top level so shared caches remain writable.
		expect(await isSymbolicLink(overlay("derived"))).toBe(true)
		expect(await readLink(overlay("derived"))).toBe(resolvePath(canonicalSource, "derived"))
		expect(await isSymbolicLink(overlay("snapshots"))).toBe(true)

		// Swap every promoted symlink in the shared source root mid-run.
		await createSymbolicLink(source("db", "wof", "candidate-global-2026-12-05.db"), source("db", "wof", "candidate.db"))

		await createSymbolicLink("places-osm-2026-12-05.db", source("db", "osm", "places-osm.db"))

		await createSymbolicLink("fst-en-us-2026-12-05.bin", source("db", "wof", "fst-per-locale", "fst-en-us.bin"))

		// Source root now sees v2 while the job-scoped overlay keeps reading v1.
		expect(await readLocalTextFile(source("db", "wof", "candidate.db"))).toBe("candidate-v2")
		expect(await readLocalTextFile(overlay("db", "wof", "candidate.db"))).toBe("candidate-v1")
		expect(await readLocalTextFile(overlay("db", "osm", "places-osm.db"))).toBe("osm-v1")
		expect(await readLocalTextFile(overlay("weights", "en-us", "fst-en-us.bin"))).toBe("fst-v1")

		// Regular pinned artifacts and non-pinned directories remain readable.
		expect(await readLocalTextFile(overlay("db", "wof", "admin-global-priority.db"))).toBe("admin-db")
		expect(await readLocalTextFile(overlay("db", "ban", "address-points-fr.db"))).toBe("ban-db")
		expect(await readLocalTextFile(overlay("gauntlet", "regression.db"))).toBe("regression-db")
		expect(await readLocalTextFile(overlay("gazetteer", "locality-surface-lexicon-v7.json"))).toBe("lexicon-v7")
		expect(await readLocalTextFile(overlay("postcode-prefix", "postcode-prefix-us.bin"))).toBe("prefix-us")
		expect(await readLocalTextFile(overlay("derived", "weights", "key-a", "postcode-us.bin"))).toBe("cached-bin")
		expect(await readLocalTextFile(overlay("snapshots", "overture", "2026", "part.txt"))).toBe("snapshot-row")

		// A derived cache write through the overlay lands in the shared derived store.
		await writeLocalTextFile("new-cache", overlay("derived", "weights", "key-b", "postcode-gb.bin"))
		expect(await readLocalTextFile(source("derived", "weights", "key-b", "postcode-gb.bin"))).toBe("new-cache")

		// Cleanup removes the overlay without deleting any file in the shared source root.
		const cleanup = await removeDataRootOverlay(overlay)

		expect(cleanup).toEqual({ overlayRoot: overlay.toString(), removed: true })
		expect(await pathExists(overlay)).toBe(false)
		expect(await readLocalTextFile(source("db", "wof", "candidate-global-2026-12-01.db"))).toBe("candidate-v1")
		expect(await readLocalTextFile(source("derived", "weights", "key-b", "postcode-gb.bin"))).toBe("new-cache")
	})

	it("preserves dangling symlinks without failing the overlay build", async () => {
		await using scratch = await temporaryDirectory("data-root-dangling-")
		const source = scratch.path("source")
		const overlay = scratch.path("overlay")

		await makeDirectories(source("db", "wof"))
		await createSymbolicLink("/nonexistent/cold/osopenuprn", source("osopenuprn"))
		await createSymbolicLink("missing-target.db", source("db", "wof", "broken.db"))
		await writeLocalTextFile("ok", source("db", "wof", "valid.db"))

		const result = await createDataRootOverlay({
			sourceRoot: source,
			overlayRoot: overlay,
			githubEnvPath: null,
		})

		expect(result.danglingSymlinks).toBe(2)
		expect(await isSymbolicLink(overlay("osopenuprn"))).toBe(true)
		expect(await isSymbolicLink(overlay("db", "wof", "broken.db"))).toBe(true)
		expect(await readLocalTextFile(overlay("db", "wof", "valid.db"))).toBe("ok")
	})

	it("appends MAILWOMAN_DATA_ROOT to GITHUB_ENV when configured", async () => {
		await using scratch = await temporaryDirectory("data-root-env-")
		const source = scratch.path("source")
		const overlay = scratch.path("overlay")
		const githubEnv = scratch.path("github.env")

		await makeDirectories(source)
		await writeLocalTextFile("EXISTING=1\n", githubEnv)
		vi.stubEnv("GITHUB_ENV", githubEnv.toString())

		const result = await createDataRootOverlay({
			sourceRoot: source,
			overlayRoot: overlay,
		})

		expect(result.githubEnvPath).toBe(githubEnv.toString())
		expect(await readLocalTextFile(githubEnv)).toBe(`EXISTING=1\nMAILWOMAN_DATA_ROOT=${overlay.toString()}\n`)
	})

	it("replaces an existing marked overlay and refuses unrelated or overlapping destinations", async () => {
		await using scratch = await temporaryDirectory("data-root-guards-")
		const source = scratch.path("source")
		const overlay = scratch.path("overlay")
		const unrelated = scratch.path("unrelated")

		await writeLocalTextFile("v1", source("db", "wof", "a.db"))
		await writeLocalTextFile("keep-me", unrelated("notes.txt"))

		await createDataRootOverlay({ sourceRoot: source, overlayRoot: overlay, githubEnvPath: null })
		expect(await pathExists(overlay(OVERLAY_MARKER))).toBe(true)

		// Re-running on an existing marked overlay replaces it and picks up newly added entries.
		await writeLocalTextFile("v2", source("db", "wof", "b.db"))
		await createDataRootOverlay({ sourceRoot: source, overlayRoot: overlay, githubEnvPath: null })
		expect(await readLocalTextFile(overlay("db", "wof", "b.db"))).toBe("v2")

		// Refuses overlapping source/destination roots.
		await expect(
			createDataRootOverlay({ sourceRoot: source, overlayRoot: source, githubEnvPath: null })
		).rejects.toThrow(/must not overlap/)

		await expect(
			createDataRootOverlay({ sourceRoot: source, overlayRoot: source("nested"), githubEnvPath: null })
		).rejects.toThrow(/must not overlap/)

		await expect(
			createDataRootOverlay({ sourceRoot: source, overlayRoot: scratch.path(), githubEnvPath: null })
		).rejects.toThrow(/must not overlap/)

		// Refuses a non-empty directory that has no overlay marker.
		await expect(
			createDataRootOverlay({ sourceRoot: source, overlayRoot: unrelated, githubEnvPath: null })
		).rejects.toThrow(/neither empty nor an existing data-root overlay/)
	})

	it("refuses to remove a directory without a valid marker or a symlink to an overlay", async () => {
		await using scratch = await temporaryDirectory("data-root-cleanup-guards-")
		const source = scratch.path("source")
		const overlay = scratch.path("overlay")
		const linkToOverlay = scratch.path("overlay-link")
		const absent = scratch.path("absent")

		await writeLocalTextFile("keep", source("data.txt"))
		await createDataRootOverlay({ sourceRoot: source, overlayRoot: overlay, githubEnvPath: null })
		await createSymbolicLink(overlay, linkToOverlay)

		await expect(removeDataRootOverlay(source)).rejects.toThrow(/missing valid/)
		await expect(removeDataRootOverlay(linkToOverlay)).rejects.toThrow(/not a data-root overlay directory/)
		expect(await removeDataRootOverlay(absent)).toEqual({ overlayRoot: absent.toString(), removed: false })

		// Original source and overlay remain intact after refused removals.
		expect(await readLocalTextFile(source("data.txt"))).toBe("keep")
		expect(await pathExists(overlay(OVERLAY_MARKER))).toBe(true)
	})
})
