// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Appends a build entry to the admin gazetteer build log (`data/gazetteer/wof-build-manifest.json`)
 *   and formats the output with the repository formatter.
 *
 *   `prettyJSON` expands short arrays such as `priority_countries` across multiple lines,
 *   whereas `oxfmt` keeps them on one line.
 *   This writer formats the serialized JSON through the repository's `oxfmt` before writing,
 *   so the committed manifest stays clean for `yarn lint` after every build.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { pathToFileURL } from "@mailwoman/platform-node/module/file-url"
import { resolvePackageCommand } from "@mailwoman/platform-node/module/package-command"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { runFileSync } from "@mailwoman/platform-node/scripting/process"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import type { PathBuilderLike } from "path-ts"

/**
 * Formats serialized JSON with the repository's `oxfmt` binary when `oxfmt.config.ts` is present.
 *
 * Outside a repository checkout (for example, an installed npm package),
 * `oxfmt.config.ts` is absent and the `prettyJSON` text is returned unchanged.
 * Inside a checkout, formatter failures throw rather than writing an unformatted manifest.
 */
async function formatBuildLogJSON(serialized: string, targetPath: PathBuilderLike): Promise<string> {
	const configPath = repoRootPath("oxfmt.config.ts")

	if (!(await pathExists(configPath))) {
		return serialized
	}

	const oxfmt = await resolvePackageCommand(pathToFileURL(repoRootPath("package.json")).href, "oxfmt", "oxfmt")
	const target = targetPath.toString()
	const stdinPath = target.endsWith(".json") ? target : `${target}.json`

	return runFileSync(oxfmt.file, [...oxfmt.argv, "--config", configPath, `--stdin-filepath=${stdinPath}`], {
		cwd: repoRootPath(),
		input: serialized,
		maxBuffer: Math.max(10 * 1024 * 1024, Buffer.byteLength(serialized) * 4),
	})
}

/**
 * Reads the admin build log at `buildLogPath`, appends `note` to its `notes` array,
 * and writes the file back through `writeLocalJSONFile` in `oxfmt` format.
 */
export async function appendAdminBuildLog(buildLogPath: PathBuilderLike, note: string): Promise<void> {
	const log = await readLocalJSONFile<{ notes?: string[] }>(buildLogPath)

	log.notes ??= []
	log.notes.push(note)

	const formatted = await formatBuildLogJSON(prettyJSON(log), buildLogPath)

	await writeLocalJSONFile(formatted, buildLogPath)
}
