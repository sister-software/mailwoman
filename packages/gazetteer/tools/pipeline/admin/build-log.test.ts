// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Verifies that `appendAdminBuildLog` appends the build note and leaves the written
 *   manifest formatted so `oxfmt --check` exits 0 under the repository configuration.
 */

import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { copyFileTo, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { pathToFileURL } from "@mailwoman/platform-node/module/file-url"
import { resolvePackageCommand } from "@mailwoman/platform-node/module/package-command"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { spawnProcessSync } from "@mailwoman/platform-node/scripting/process"
import { describe, expect, it } from "vitest"

import { appendAdminBuildLog } from "#tools/pipeline/admin/build-log"

async function checkWithOxfmt(filePath: string) {
	const oxfmt = await resolvePackageCommand(pathToFileURL(repoRootPath("package.json")).href, "oxfmt", "oxfmt")

	return spawnProcessSync(
		oxfmt.file,
		[...oxfmt.argv, "--check", "--config", repoRootPath("oxfmt.config.ts"), filePath],
		{
			cwd: repoRootPath(),
		}
	)
}

describe("appendAdminBuildLog", () => {
	it("appends a build note to a copy of wof-build-manifest.json and passes oxfmt --check", async () => {
		await using scratch = await temporaryDirectory("wof-build-manifest-")
		const source = repoRootPath("data", "gazetteer", "wof-build-manifest.json")
		const manifestPath = scratch.path("wof-build-manifest.json")

		await copyFileTo(source, manifestPath)

		const before = await readLocalJSONFile<{ notes: string[]; priority_countries: string[] }>(manifestPath)

		const note =
			"2026-12-05: gazetteer build admin — 5,508,761 WOF + 1,597,423 overture@2026-11-18.0 + 21,098 geonames; " +
			"verify PASS; sealed; md5 deadbeef; /tmp/admin-global-priority.db; phases: seal 0.1s"

		await appendAdminBuildLog(manifestPath, note)

		const after = await readLocalJSONFile<{ notes: string[]; priority_countries: string[] }>(manifestPath)

		expect(after.notes).toHaveLength(before.notes.length + 1)
		expect(after.notes.at(-1)).toBe(note)
		expect(after.priority_countries).toEqual(before.priority_countries)

		const writtenText = await readLocalTextFile(manifestPath)

		expect(writtenText).toContain('\t"priority_countries": ["US", "FR", "JP", "CN", "KR", "DE", "GB"],\n')

		const check = await checkWithOxfmt(manifestPath.toString())

		expect(check.status, check.stderr || check.stdout).toBe(0)
	})

	it("initializes notes when absent and formats short arrays so oxfmt --check exits 0", async () => {
		await using scratch = await temporaryDirectory("wof-build-manifest-new-")
		const manifestPath = scratch.path("wof-build-manifest.json")

		await writeLocalJSONFile(
			{
				artifact: "admin-global-priority.db",
				priority_countries: ["US", "FR", "JP"],
				expected_output: { tables: ["spr", "names"] },
			},
			manifestPath
		)

		// `writeLocalJSONFile` uses `prettyJSON`, which expands short arrays across lines and fails `oxfmt --check`.
		const beforeCheck = await checkWithOxfmt(manifestPath.toString())

		expect(beforeCheck.status).not.toBe(0)

		const note = "2026-12-05: gazetteer build admin — test entry"

		await appendAdminBuildLog(manifestPath, note)

		const after = await readLocalJSONFile<{ notes: string[] }>(manifestPath)

		expect(after.notes).toEqual([note])

		const afterCheck = await checkWithOxfmt(manifestPath.toString())

		expect(afterCheck.status, afterCheck.stderr || afterCheck.stdout).toBe(0)
	})
})
