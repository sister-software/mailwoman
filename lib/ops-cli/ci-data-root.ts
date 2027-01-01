// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Implements the `mwops ci-data-root` subcommands (`prepare` and `cleanup`).
 */

import { parseArguments, type ParseArgsOptionsConfig } from "@mailwoman/platform-node/scripting/arguments"
import { prettyJSON } from "@mailwoman/sdk/values/json"

import { createDataRootOverlay, removeDataRootOverlay } from "#repo-health/ci/overlay"

const CI_DATA_ROOT_OPTIONS = {
	out: { type: "string" },
	source: { type: "string" },
	path: { type: "string" },
	"github-env": { type: "string" },
	"write-github-env": { type: "boolean", default: true },
	json: { type: "boolean", default: false },
} as const satisfies ParseArgsOptionsConfig

/**
 * Output streams `mwops ci-data-root` writes to.
 */
export interface CIDataRootIO {
	stdout: (text: string) => void
	stderr: (text: string) => void
}

/**
 * Runs `mwops ci-data-root prepare` or `mwops ci-data-root cleanup`.
 *
 * `prepare` builds a job-scoped symlink-overlay data root and appends
 * `MAILWOMAN_DATA_ROOT` to `$GITHUB_ENV` when present.
 * `cleanup` removes an overlay directory only when it holds a valid overlay marker.
 */
export async function runCIDataRoot(args: readonly string[], io: CIDataRootIO): Promise<number> {
	let values: Record<string, string | boolean | undefined>
	let positionals: string[]

	try {
		const parsed = parseArguments({
			args: [...args],
			options: CI_DATA_ROOT_OPTIONS,
			strict: true,
			allowPositionals: true,
			allowNegative: true,
		})

		values = { ...parsed.values }
		positionals = parsed.positionals
	} catch (error) {
		io.stderr(`mwops ci-data-root: ${error instanceof Error ? error.message : String(error)}\n`)

		return 2
	}

	const [action, ...extra] = positionals
	const json = values.json === true

	if (extra.length || (action !== "prepare" && action !== "cleanup")) {
		io.stderr(
			[
				"mwops ci-data-root prepare --out <dir> [--source <dir>] [--github-env <file>] [--no-write-github-env] [--json]",
				"mwops ci-data-root cleanup --path <dir> [--json]",
				"",
			].join("\n")
		)

		return 2
	}

	if (action === "prepare") {
		const out = values.out

		if (typeof out !== "string" || !out.trim()) {
			io.stderr("mwops ci-data-root prepare requires --out <dir>\n")

			return 2
		}

		const result = await createDataRootOverlay({
			overlayRoot: out,
			sourceRoot: typeof values.source === "string" ? values.source : undefined,
			githubEnvPath:
				values["write-github-env"] === false
					? null
					: typeof values["github-env"] === "string"
						? values["github-env"]
						: undefined,
		})

		io.stdout(
			json
				? prettyJSON(result)
				: `ci-data-root: pinned ${result.pinnedSymlinks} symlink(s) (${result.linkedEntries} entries, ${result.directoriesCreated} directories) from ${result.sourceRoot} into ${result.overlayRoot}\n`
		)

		return 0
	}

	const targetPath = values.path

	if (typeof targetPath !== "string" || !targetPath.trim()) {
		io.stderr("mwops ci-data-root cleanup requires --path <dir>\n")

		return 2
	}

	const result = await removeDataRootOverlay(targetPath)

	io.stdout(
		json
			? prettyJSON(result)
			: result.removed
				? `ci-data-root: removed ${result.overlayRoot}\n`
				: `ci-data-root: ${result.overlayRoot} already absent\n`
	)

	return 0
}
