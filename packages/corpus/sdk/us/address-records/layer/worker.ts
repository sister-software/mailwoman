// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The worker process a parallel US address-layer build forks for one state.
 *
 *   It reads the task file the parent wrote, builds that state with no manifest,
 *   and writes the run counts to the result file.
 *   The state's own `build.json` records its record and refusal counts.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { cliArguments } from "@mailwoman/platform-node/scripting/arguments"

import {
	buildUSAddressLayer,
	type BuildUSAddressLayerOptions,
	type USStateWorkerResult,
} from "#sdk/us/address-records/layer"

async function runStateWorker(): Promise<void> {
	const [taskPath, resultPath] = cliArguments()

	if (!taskPath || !resultPath) {
		throw new Error("US address-layer worker: expected a task file path and a result file path")
	}

	// The parent's exit closes the channel, and a worker left running would keep writing a state no manifest lists.
	process.on("disconnect", () => process.exit(1))

	const task = await readLocalJSONFile<BuildUSAddressLayerOptions>(taskPath)
	const result = await buildUSAddressLayer({ ...task, jobs: 1, resume: false, writeManifest: false })

	await writeLocalJSONFile(
		{ refusedRuns: result.refusedRuns, missingRuns: result.missingRuns } satisfies USStateWorkerResult,
		resultPath
	)
}

if (import.meta.main) {
	runStateWorker().then(
		() => {
			process.removeAllListeners("disconnect")
			process.disconnect?.()
			process.exit(0)
		},
		(error: unknown) => {
			console.error(error instanceof Error ? (error.stack ?? error.message) : error)

			process.exit(1)
		}
	)
}
