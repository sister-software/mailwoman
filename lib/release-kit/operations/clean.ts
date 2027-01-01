// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `release.clean` removes whole generated trees rather than asking TypeScript to enumerate the
 *   outputs it still knows, so orphaned files left by a source rename or branch switch are removed too.
 */

import { tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import { removeDirectory } from "@mailwoman/platform-node/fs/writers"
import { assertDirectoryIsUntracked, cleanDirectory, cleanFile } from "@mailwoman/platform-node/module/clean"
import { WorkspacePackages, type WorkspacePackage } from "@mailwoman/platform-node/module/workspace"
import { retiredWorkspaceDirectories } from "@mailwoman/platform-node/repo/workspaces"
import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { relative, resolvePath } from "path-ts"
import { Globerator } from "spliterator/node/fs"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { text } from "#release-kit/operations/inputs"

const directoryNames = ["out", "dist"] as const
const buildMetadataNames = ["tsconfig.tsbuildinfo", "tsconfig.test.tsbuildinfo"] as const

const cleanOutput = z.object({
	dryRun: z.boolean(),
	directories: z.array(z.string()),
	files: z.array(z.string()),
})

/**
 * `release.clean` — remove generated workspace output and build metadata.
 * Also remove Docker's non-workspace TypeScript output.
 *
 * A package name limits the cleanup to one registered workspace.
 */
export const cleanOperation = defineOperation({
	id: "release.clean",
	description:
		"Remove generated out/dist trees and TypeScript build metadata, including stale outputs unknown to the current compiler (--workspace <package> limits scope).",
	effect: OperationEffect.LocalWrite,
	options: { workspace: { type: "string" } },
	inputSchema: z.object({ workspace: text }).strict(),
	outputSchema: cleanOutput,
	async run(input, context) {
		const workspaces = await WorkspacePackages.read(context.repoRoot)

		let packageNames: readonly WorkspacePackage[] = workspaces.packageNames

		if (input.workspace) {
			if (!workspaces.validate(input.workspace)) {
				throw new Error(`Unknown workspace package: ${input.workspace}`)
			}

			packageNames = [input.workspace]
		}

		const directoryTargets = packageNames.flatMap((packageName) =>
			directoryNames.map((directoryName) => workspaces.packagePathBuilder(packageName, directoryName).toString())
		)

		const fileTargets = packageNames.flatMap((packageName) =>
			buildMetadataNames.map((fileName) => workspaces.packagePathBuilder(packageName, fileName).toString())
		)

		// `docker` is a root TypeScript project but deliberately not a Yarn workspace:
		// its manifest consumes published npm packages.
		if (!input.workspace) {
			directoryTargets.push(resolvePath(context.repoRoot, "docker", "out"))
			directoryTargets.push(resolvePath(context.repoRoot, "docker", "dist"))
			fileTargets.push(resolvePath(context.repoRoot, "docker", "tsconfig.tsbuildinfo"))
			fileTargets.push(resolvePath(context.repoRoot, "docker", "tsconfig.test.tsbuildinfo"))
		}

		// `cleanDirectory` recreates the directory it empties.
		// Sweep retired workspaces separately so their empty shells are removed.
		const retired = input.workspace ? [] : await retiredWorkspaceDirectories(context.repoRoot)
		const retiredRoots = retired.map((directory) => resolvePath(context.repoRoot, directory).toString())

		const allowedRoots = [...directoryTargets, ...fileTargets, ...retiredRoots]
		const directories: string[] = []
		const files: string[] = []

		for (const target of directoryTargets) {
			const stats = await tryStat(target)

			if (!stats) continue

			const displayPath = relative(context.repoRoot, target)

			context.log(`${context.dryRun ? "Would clean" : "Cleaning"} ${displayPath}`)
			await cleanDirectory(target, { allowedRoots, dryRun: context.dryRun, cachedStats: stats })
			directories.push(displayPath)
		}

		for (const target of fileTargets) {
			const stats = await tryStat(target)

			if (!stats) continue

			const displayPath = relative(context.repoRoot, target)

			context.log(`${context.dryRun ? "Would remove" : "Removing"} ${displayPath}`)
			await cleanFile(target, { allowedRoots, dryRun: context.dryRun, cachedStats: stats })
			files.push(displayPath)
		}

		for (const root of retiredRoots) {
			for (const directoryName of directoryNames) {
				const target = resolvePath(root, directoryName)
				const stats = await tryStat(target)

				if (!stats) continue

				assertDirectoryIsUntracked(target, allowedRoots)

				const displayPath = relative(context.repoRoot, target)

				context.log(`${context.dryRun ? "Would clean" : "Cleaning"} ${displayPath}`)

				if (!context.dryRun) {
					await removeDirectory(target, stats)
				}

				directories.push(displayPath)
			}

			for (const fileName of buildMetadataNames) {
				const target = resolvePath(root, fileName)
				const stats = await tryStat(target)

				if (!stats) continue

				const displayPath = relative(context.repoRoot, target)

				context.log(`${context.dryRun ? "Would remove" : "Removing"} ${displayPath}`)
				await cleanFile(target, { allowedRoots, dryRun: context.dryRun, cachedStats: stats })
				files.push(displayPath)
			}

			// The shell goes only when the generated names were all it held. a dry run
			// discounts the names it would have removed.
			const generated = new Set<string>([...directoryNames, ...buildMetadataNames])

			const remaining = (
				await Globerator.from("*", { cwd: root, withFileTypes: true, onlyFiles: false }).toArray()
			).filter((dirent) => !(context.dryRun && generated.has(dirent.name)))

			if (remaining.length) continue

			assertDirectoryIsUntracked(root, allowedRoots)

			const displayPath = relative(context.repoRoot, root)

			context.log(`${context.dryRun ? "Would remove" : "Removing"} ${displayPath}`)

			if (!context.dryRun) {
				await removeDirectory(root)
			}

			directories.push(displayPath)
		}

		return { dryRun: context.dryRun, directories, files }
	},
	formatOutput(output) {
		const verb = output.dryRun ? "Would clean" : "Cleaned"
		const directoryNoun = output.directories.length === 1 ? "directory" : "directories"
		const fileNoun = output.files.length === 1 ? "build metadata file" : "build metadata files"

		return `${verb} ${output.directories.length} ${directoryNoun}; ${output.files.length} ${fileNoun}.`
	},
})
