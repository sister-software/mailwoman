// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman corpus migrate-overlays` — rewrite every overlay parquet of a corpus onto
 *   the current row schema, where an overlay parquet is a file the corpus manifest lists
 *   and its base manifest doesn't, compared by `sha256`.
 *
 *   Each migrated file is written beside its original as `<name>.migrated.parquet`
 *   and no file is swapped, so the existing corpus stays readable by the code that built it.
 *   Pass the migrated files to `mailwoman corpus overlay-manifest` to assemble the new corpus.
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { CommandError } from "@mailwoman/platform-node/scripting/command"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask } from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "migrate-overlays",
	description: "Migrate a corpus's overlay parquets onto the current row schema.",
	options: {
		manifest: { type: "string", required: true, description: "MANIFEST.json of the corpus whose overlays to migrate" },
		base: {
			type: "string",
			required: true,
			description: "MANIFEST.json of the base corpus; its files are skipped",
		},
	},
} as const satisfies CommandSpec

const Cmd: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const {
			readers: { readLocalJSONFile },
			manifest: { baseManifestFiles, localManifestFilePath },
			overlayParquet: { migrateOverlayParquet },
		} = await allKeyed({
			readers: import("@mailwoman/platform-node/fs/readers"),
			manifest: import("@mailwoman/corpus/overlay/manifest"),
			overlayParquet: import("@mailwoman/corpus/tools/migrate/overlay-parquet"),
		})

		type Manifest = Parameters<typeof baseManifestFiles>[0]

		// A manifest file without a hash could match another unhashed file.
		// The migration could then skip an overlay as a base.
		const readHashedFiles = async (path: string) => {
			const files = baseManifestFiles(await readLocalJSONFile<Manifest>(path))
			const unhashed = files.find((file) => typeof file.sha256 !== "string")

			if (unhashed) throw new CommandError(`${path} lists ${unhashed.path} without a sha256`)

			return files
		}

		const corpusFiles = await readHashedFiles(options.manifest)
		const baseHashes = new Set((await readHashedFiles(options.base)).map((file) => file.sha256))
		const overlays = corpusFiles.filter((file) => !baseHashes.has(file.sha256))

		console.log(`${overlays.length} overlay files, ${corpusFiles.length - overlays.length} base files`)

		const refused: string[] = []

		for (const file of overlays) {
			const input = localManifestFilePath(file.path)
			const output = input.replace(/\.parquet$/u, ".migrated.parquet")

			try {
				const summary = await migrateOverlayParquet(input, output)

				console.log(
					`  ${summary.rows.toLocaleString("en-US")} rows  ${Object.keys(summary.bySource).join(", ")}  ${output}`
				)
			} catch (error) {
				refused.push(`${input}: ${(error as Error).message}`)
			}
		}

		if (refused.length) {
			throw new CommandError(
				`${refused.length} of ${overlays.length} overlays were not migrated:\n${refused.join("\n")}`
			)
		}

		return `migrated ${overlays.length} overlays`
	})

	return <CommandTaskResult state={state} />
}

export default Cmd
