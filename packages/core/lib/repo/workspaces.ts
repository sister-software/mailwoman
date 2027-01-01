// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This function expands the root manifest's `workspaces` field to the directories it names.
 *
 *   It supports only a single trailing `*` segment, and a `!directory` entry excludes one literal directory.
 *   A literal entry without a manifest is an error instead of an empty result.
 *
 *   The function refuses patterns it cannot expand instead of reporting no matches.
 */

import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { type PathBuilderLike, resolvePath } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { tryStat } from "#fs/readers/stat"
import { readPackageJSON } from "#module/resolve-from"

const TRAILING_STAR = /^(?<parent>[^*]+)\/\*$/u

async function isWorkspaceDirectory(repoRoot: PathBuilderLike, directory: string): Promise<boolean> {
	return (await tryStat(resolvePath(repoRoot, directory, "package.json"))) !== null
}

/**
 * The field's include patterns and the literal directories its `!` entries exclude.
 *
 * Yarn's object form nests the same patterns under `packages`.
 */
async function readWorkspaceEntries(repoRoot: PathBuilderLike) {
	const manifest = await readPackageJSON(resolvePath(repoRoot, "package.json"))
	const entries = Array.isArray(manifest.workspaces) ? manifest.workspaces : (manifest.workspaces?.packages ?? [])
	const excluded = new Set(entries.filter((entry) => entry.startsWith("!")).map((entry) => entry.slice(1)))

	for (const directory of excluded) {
		if (directory.includes("*")) throw new Error(`workspace exclusion !${directory} is not a literal directory`)
	}

	return { patterns: entries.filter((entry) => !entry.startsWith("!")), excluded }
}

export interface ReadWorkspaceDirectoriesOptions {
	/**
	 * Skip a literal entry whose directory has no manifest instead of failing,
	 * for reading a checkout at an older ref that predates a workspace the field names.
	 *
	 * @defaultValue `false`
	 */
	tolerateMissing?: boolean
}

/**
 * Returns repo-relative workspace directories in the field's order.
 *
 * A literal entry stays where it is.
 * A `parent/*` entry expands to child directories that contain a `package.json`, sorted by name.
 */
export async function readWorkspaceDirectories(
	repoRoot: PathBuilderLike,
	options: ReadWorkspaceDirectoriesOptions = {}
): Promise<string[]> {
	const { patterns: entries, excluded } = await readWorkspaceEntries(repoRoot)

	if (!entries.length) throw new Error(`${resolvePath(repoRoot, "package.json")} declares no workspaces`)

	const directories: string[] = []

	for (const entry of entries) {
		if (!entry.includes("*")) {
			if (!(await isWorkspaceDirectory(repoRoot, entry))) {
				if (options.tolerateMissing) continue

				throw new Error(`workspace ${entry} has no package.json under ${repoRoot}`)
			}

			directories.push(entry)

			continue
		}

		const parent = TRAILING_STAR.exec(entry)?.groups?.["parent"]

		if (!parent) throw new Error(`workspace pattern ${stringifyJSON(entry)} is not a single trailing "*" segment`)

		// Only a directory can be a workspace, so a file beside them (a readme) is skipped
		// before anything is stat-ed under it.
		const children = (
			await Globerator.from("*", {
				cwd: resolvePath(repoRoot, parent),
				withFileTypes: true,
				onlyFiles: false,
			}).toArray()
		)
			.filter((dirent) => dirent.isDirectory())
			.map((dirent) => dirent.name)
			.toSorted()

		const matched: string[] = []

		for (const child of children) {
			const directory = `${parent}/${child}`

			if (!excluded.has(directory) && (await isWorkspaceDirectory(repoRoot, directory))) {
				matched.push(directory)
			}
		}

		if (!matched.length)
			throw new Error(`workspace pattern ${stringifyJSON(entry)} matched no directory with a package.json`)

		directories.push(...matched)
	}

	return [...new Set(directories)]
}

/**
 * True when `directory` is one of the workspaces the field names, expanded.
 */
export async function isRegisteredWorkspace(repoRoot: PathBuilderLike, directory: string): Promise<boolean> {
	return (await readWorkspaceDirectories(repoRoot)).includes(directory)
}

/**
 * Directories under a `parent/*` pattern that contain no `package.json`, the complement
 * of {@link readWorkspaceDirectories}: a directory with no manifest is no workspace,
 * but a retired workspace's compiled `out/` remains.
 */
// repo-health-ignore export-name-affix -- answers the complement of the shared reader's filter.
export async function retiredWorkspaceDirectories(repoRoot: PathBuilderLike): Promise<string[]> {
	const { patterns: entries, excluded } = await readWorkspaceEntries(repoRoot)
	const retired: string[] = []

	for (const entry of entries) {
		const parent = TRAILING_STAR.exec(entry)?.groups?.["parent"]

		if (!parent) continue

		const children = (
			await Globerator.from("*", {
				cwd: resolvePath(repoRoot, parent),
				withFileTypes: true,
				onlyFiles: false,
			}).toArray()
		)
			.filter((dirent) => dirent.isDirectory())
			.map((dirent) => dirent.name)
			.toSorted()

		for (const child of children) {
			const directory = `${parent}/${child}`

			if (!excluded.has(directory) && !(await isWorkspaceDirectory(repoRoot, directory))) {
				retired.push(directory)
			}
		}
	}

	return [...new Set(retired)]
}
