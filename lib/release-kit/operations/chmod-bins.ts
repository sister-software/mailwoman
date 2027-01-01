// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `release.chmod-bins` restores executable mode (`0o755`) on every compiled workspace `bin` entry.
 *
 * `tsc -b` writes JavaScript files with `0o644` permissions.
 * Yarn symlinks under `node_modules/.bin/` stay unexecutable until their targets are marked executable.
 */

import { tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import { changeMode } from "@mailwoman/platform-node/fs/writers"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { WorkspacePackages, type WorkspacePackage } from "@mailwoman/platform-node/module/workspace"
import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { relative } from "path-ts"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { text } from "#release-kit/operations/inputs"

const EXECUTABLE_MODE = 0o755
const PERMISSION_MASK = 0o777

const chmodBinsOutput = z.object({
	dryRun: z.boolean(),
	updated: z.array(z.string()),
	alreadyExecutable: z.array(z.string()),
	skipped: z.array(z.string()),
})

function binTargetsOf(bin: string | Partial<Record<string, string>> | undefined): string[] {
	if (typeof bin === "string") return [bin]

	if (bin && typeof bin === "object") {
		return [...new Set(Object.values(bin).filter((entry): entry is string => typeof entry === "string"))]
	}

	return []
}

/**
 * `release.chmod-bins` — mark every existing compiled workspace `bin` target executable (`0o755`).
 *
 * Skips uncompiled targets so partial builds succeed, and is a no-op on Windows.
 */
export const chmodBinsOperation = defineOperation({
	id: "release.chmod-bins",
	description:
		"Mark existing compiled workspace bin targets executable (0o755) after tsc -b (--workspace <package> limits scope).",
	effect: OperationEffect.LocalWrite,
	options: { workspace: { type: "string" } },
	inputSchema: z.object({ workspace: text }).strict(),
	outputSchema: chmodBinsOutput,
	formatOutput: () => "",
	async run(input, context) {
		const workspaces = await WorkspacePackages.read(context.repoRoot)

		let packageNames: readonly WorkspacePackage[] = workspaces.packageNames

		if (input.workspace) {
			if (!workspaces.validate(input.workspace)) {
				throw new Error(`Unknown workspace package: ${input.workspace}`)
			}

			packageNames = [input.workspace]
		}

		const updated: string[] = []
		const alreadyExecutable: string[] = []
		const skipped: string[] = []

		for (const packageName of packageNames) {
			const manifestPath = workspaces.packagePathBuilder(packageName, "package.json").toString()
			const manifest = await readPackageJSON(manifestPath)
			const targets = binTargetsOf(manifest.bin)

			for (const entry of targets) {
				const target = workspaces.packagePathBuilder(packageName, entry).toString()
				const displayPath = relative(context.repoRoot, target)
				const stats = await tryStat(target)

				if (!stats || process.platform === "win32") {
					skipped.push(displayPath)

					continue
				}

				if ((stats.mode & PERMISSION_MASK) === EXECUTABLE_MODE) {
					alreadyExecutable.push(displayPath)

					continue
				}

				if (!context.dryRun) {
					await changeMode(target, EXECUTABLE_MODE)
				}

				context.log(`${context.dryRun ? "Would chmod 0755" : "Chmod 0755"} ${displayPath}`)
				updated.push(displayPath)
			}
		}

		return {
			dryRun: context.dryRun,
			updated,
			alreadyExecutable,
			skipped,
		}
	},
})
