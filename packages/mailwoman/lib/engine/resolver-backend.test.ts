// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ByteFormatter } from "@mailwoman/platform-node/fs/formatters"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { PathBuilder } from "path-ts"
import { afterEach, expect, test, vi } from "vitest"

import { BUNDLES } from "#data/published/bundles"
import {
	buildNoGazetteerMessage,
	conventionCandidateDBPath,
	createResolverBackend,
	resolveCandidateDBPath,
} from "#engine/resolver-backend"

// This source file is a guaranteed-existing absolute path for the existsSync checks.
const THIS_FILE = import.meta.filename

function setEnv(key: string, value: string | undefined): void {
	vi.stubEnv(key, value as string)
}

afterEach(() => {
	vi.unstubAllEnvs()
})

test("resolveCandidateDBPath: returns an explicit/env path only when it exists on disk", async () => {
	// A data root with no candidate.db under it, so the convention fallback stays out of the way.
	setEnv("MAILWOMAN_DATA_ROOT", "/no/such/root")
	setEnv("MAILWOMAN_CANDIDATE_DB", undefined)
	await expect(resolveCandidateDBPath()).resolves.toBeNull() // no env var set and no file at the convention path
	await expect(resolveCandidateDBPath("/no/such/candidate.db")).resolves.toBeNull() // explicit but missing
	await expect(resolveCandidateDBPath(THIS_FILE)).resolves.toBe(THIS_FILE) // explicit + exists

	setEnv("MAILWOMAN_CANDIDATE_DB", THIS_FILE)
	await expect(resolveCandidateDBPath()).resolves.toBe(THIS_FILE) // from env + exists
	setEnv("MAILWOMAN_CANDIDATE_DB", "/no/such/candidate.db")
	await expect(resolveCandidateDBPath()).resolves.toBeNull() // env path missing
})

test("resolveCandidateDBPath: falls back to the convention path under the data root, and 'none' disables candidate resolution", async () => {
	// The fallback is what makes the candidate table the default backend, so the path
	// it reaches has to be the one `data pull candidate` writes.
	const root = resolvePackagePath("mailwoman", "lib", "test-fixtures", "candidate-root")
	const conventionPath = wofDatabaseRoot(root)("candidate.db").toString()

	setEnv("MAILWOMAN_DATA_ROOT", root)
	setEnv("MAILWOMAN_CANDIDATE_DB", undefined)
	expect(conventionCandidateDBPath()).toBe(conventionPath)
	await expect(resolveCandidateDBPath()).resolves.toBe(conventionPath)

	await expect(resolveCandidateDBPath(THIS_FILE)).resolves.toBe(THIS_FILE)

	// `none` beats the convention path and returns null so callers can force an absent candidate gazetteer.
	await expect(resolveCandidateDBPath("none")).resolves.toBeNull()
	setEnv("MAILWOMAN_CANDIDATE_DB", "none")
	await expect(resolveCandidateDBPath()).resolves.toBeNull()
})

test("createResolverBackend: requires candidate.db and throws a descriptive CommandError when absent", async () => {
	setEnv("MAILWOMAN_DATA_ROOT", "/no/such/root")
	setEnv("MAILWOMAN_CANDIDATE_DB", undefined)

	const mod = await import("@mailwoman/resolver-wof-sqlite")

	await expect(createResolverBackend(mod, { dataRoot: "/no/such/root" })).rejects.toThrow(
		/candidate\.db.*mailwoman data pull places/u
	)
})

test("resolveCandidateDBPath: an explicit data root does not depend on MAILWOMAN_DATA_ROOT", async () => {
	const root = resolvePackagePath("mailwoman", "lib", "test-fixtures", "candidate-root")

	setEnv("MAILWOMAN_DATA_ROOT", "/no/such/root")
	setEnv("MAILWOMAN_CANDIDATE_DB", undefined)

	await expect(resolveCandidateDBPath(undefined, root)).resolves.toBe(wofDatabaseRoot(root)("candidate.db").toString())
})

test("loadCapitalIndex prefers the artifact's capital table, falls back to the repo file, and throws with neither (#1880)", async () => {
	const { DatabaseClient } = await import("@mailwoman/sqlite/client")
	const { createCapitalTable } = await import("@mailwoman/resolver-wof-sqlite/candidate/capital-schema")
	const { loadCapitalIndex } = await import("#engine/resolver-backend")

	await using dirDirectory = await temporaryDirectory("mw-capital-loader-")
	const dir = dirDirectory.path

	// An artifact carrying the table: the CR capital only.
	const artifactPath = dir("candidate.db")
	using artifact = new DatabaseClient<CandidateDatabase>(artifactPath)

	await createCapitalTable<CandidateDatabase>(artifact)

	artifact
		.prepare("INSERT INTO capital (country, latitude, longitude, level, keys) VALUES (?, ?, ?, ?, ?)")
		.run("CR", 9.9333, -84.0833, "national", stringifyJSON(["san jose"]))

	// A repo-style file carrying a different entry (GD), so which source served is observable.
	const repoPath = dir("capitals-v1.json")

	await writeLocalJSONFile(
		{
			version: 1,
			entries: [{ country: "GD", latitude: 12.0529, longitude: -61.7523, level: "national", k: ["st georges"] }],
		},
		repoPath
	)

	const fromArtifact = await loadCapitalIndex({ candidateDB: artifactPath, path: repoPath })

	expect(fromArtifact!.levelOfPlace("San José", "CR", 9.93, -84.08)).toBe(2)
	expect(fromArtifact!.levelOfPlace("St. Georges", "GD", 12.05, -61.75)).toBe(0)

	const barePath = dir("bare.db")

	new DatabaseClient<CandidateDatabase>(barePath).destroy()
	const fromRepo = await loadCapitalIndex({ candidateDB: barePath, path: repoPath })

	expect(fromRepo!.levelOfPlace("St. Georges", "GD", 12.05, -61.75)).toBe(2)

	// Neither source: the explicitly-asked-for key must fail loudly rather than no-op.
	await expect(loadCapitalIndex({ candidateDB: barePath, path: dir("missing.json") })).rejects.toThrow(/capital_tier/)

	// The default-on path degrades on the same absence instead of failing session construction.
	await expect(
		loadCapitalIndex({ candidateDB: barePath, path: dir("missing.json"), missing: "degrade" })
	).resolves.toBeNull()

	// A reference that exists but is malformed throws under both modes — corruption is a defect, never an absence.
	const corruptPath = dir("corrupt.json")

	await writeLocalJSONFile({ version: 99, entries: [] }, corruptPath)
	await expect(loadCapitalIndex({ candidateDB: barePath, path: corruptPath, missing: "degrade" })).rejects.toThrow(/v1/)
})

test("buildNoGazetteerMessage derives size from BUNDLES.places and avoids stale paths and unsupported flags", () => {
	const dataRoot = PathBuilder.from("/tmp/mw-data")
	const expectedBytes = BUNDLES["places"]!.artifacts.reduce((sum, artifact) => sum + artifact.approxBytes, 0)
	const expectedSize = ByteFormatter.formatSI(expectedBytes)

	const serveMessage = buildNoGazetteerMessage({ dataRoot, docsPath: "/docs/reference/data-and-locales" })

	expect(serveMessage).toContain(`~${expectedSize}`)
	expect(serveMessage).toContain("mailwoman data pull places")
	expect(serveMessage).toContain("Installs into /tmp/mw-data")
	expect(serveMessage).not.toContain("db/wof/candidate.db")
	expect(serveMessage).not.toContain("--candidate-db")

	const dropInMessage = buildNoGazetteerMessage({
		dataRoot,
		docsPath: "/docs/reference/data-and-locales",
		supportsCandidateDBFlag: true,
	})

	expect(dropInMessage).toContain("--candidate-db <path>")
})
