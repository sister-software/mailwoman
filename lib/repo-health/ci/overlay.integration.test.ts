// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { createSymbolicLink, makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { runProcess } from "@mailwoman/platform-node/scripting/process"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePath } from "path-ts"
import { describe, expect, it } from "vitest"

interface MetaSchema {
	meta: { version: string }
}

async function seedSQLiteVersion(dbPath: string, version: string): Promise<void> {
	await makeDirectories(resolvePath(dbPath, ".."))

	using db = new DatabaseClient<MetaSchema>(dbPath)

	await db.schema
		.createTable("meta")
		.addColumn("version", "text", (col) => col.notNull())
		.execute()

	await db.insertInto("meta").values({ version }).execute()
}

async function readSQLiteVersion(dbPath: string): Promise<string> {
	using db = new DatabaseClient<MetaSchema>(dbPath, { readOnly: true })

	const row = await db.selectFrom("meta").select("version").limit(1).executeTakeFirst()

	if (!row) throw new Error(`Expected one row in ${dbPath}`)

	return row.version
}

describe("mwops ci-data-root integration", () => {
	it("isolates SQLite reads from a mid-run promoted candidate.db symlink swap and cleans up", async () => {
		await using scratch = await temporaryDirectory("ci-data-root-int-")
		const source = scratch.path("source")
		const overlay = scratch.path("overlay")
		const githubEnv = scratch.path("github.env")

		const v1 = source("db", "wof", "candidate-global-2026-12-01.db")
		const v2 = source("db", "wof", "candidate-global-2026-12-05.db")
		const promoted = source("db", "wof", "candidate.db")

		await seedSQLiteVersion(v1.toString(), "2026-12-01")
		await seedSQLiteVersion(v2.toString(), "2026-12-05")
		await createSymbolicLink(v1, promoted)

		const cli = resolvePath(repoRootPath(), "lib", "ops-cli", "cli.ts")

		const prepared = await runProcess("node", [
			cli,
			"ci-data-root",
			"prepare",
			"--source",
			source.toString(),
			"--out",
			overlay.toString(),
			"--github-env",
			githubEnv.toString(),
			"--json",
		])

		const prepareSummary = parseJSONStrict<{
			pinnedSymlinks: number
			overlayRoot: string
			githubEnvPath: string
		}>(prepared.stdout)

		expect(prepareSummary.overlayRoot).toBe(overlay.toString())
		expect(prepareSummary.pinnedSymlinks).toBe(1)
		expect(prepareSummary.githubEnvPath).toBe(githubEnv.toString())
		expect(await readLocalTextFile(githubEnv)).toBe(`MAILWOMAN_DATA_ROOT=${overlay.toString()}\n`)

		// Swap the shared promoted symlink mid-run to point at v2.
		await createSymbolicLink(v2, promoted)

		// Direct opens against the shared source read v2.
		// Opens through the overlay keep reading v1.
		expect(await readSQLiteVersion(promoted.toString())).toBe("2026-12-05")
		expect(await readSQLiteVersion(overlay("db", "wof", "candidate.db").toString())).toBe("2026-12-01")

		const cleaned = await runProcess("node", [cli, "ci-data-root", "cleanup", "--path", overlay.toString(), "--json"])

		const cleanupSummary = parseJSONStrict<{ overlayRoot: string; removed: boolean }>(cleaned.stdout)

		expect(cleanupSummary).toEqual({ overlayRoot: overlay.toString(), removed: true })
		expect(await pathExists(overlay)).toBe(false)
		expect(await readSQLiteVersion(v1.toString())).toBe("2026-12-01")
		expect(await readSQLiteVersion(v2.toString())).toBe("2026-12-05")
	})
})
