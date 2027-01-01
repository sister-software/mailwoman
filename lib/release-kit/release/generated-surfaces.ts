// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Regenerate every version-stamped generated document after a release bump.
 *
 *   The man page embeds `mailwoman <version>` in its `.TH` line, so every bump stales it.
 *   The docs CLI reference contains no version stamp today, but it is generated from
 *   the same help tree, so regenerating both keeps one sequence.
 *
 *   Runs after `mwops release prepare-version` and requires a compiled tree.
 *   The generators spawn the compiled CLI (the Ink commands cannot run under bare type-stripping),
 *   and the caller compiles instead of trusting whatever `out/` a runner left behind.
 *
 *   Reports each generated file's changed/unchanged state so the prepare job can stage exactly what moved.
 *   A second run on the same tree is a no-op by construction, since the generators
 *   are deterministic over the compiled CLI.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { dirtyTrackedFiles } from "@mailwoman/platform-node/repo/git"
import { runProcess } from "@mailwoman/platform-node/scripting/process"
import { resolvePath } from "path-ts"

/**
 * The generated surfaces, each with the generator that owns it.
 *
 * Each version-stamped generated document needs a row here.
 * The prepare job stages exactly these paths.
 */
const GENERATED_SURFACES: ReadonlyArray<{ file: string; generator: readonly string[] }> = [
	{
		file: "packages/mailwoman/man/mailwoman.1",
		generator: ["packages/mailwoman/out/cli/main.js", "dev", "generate", "man-page"],
	},
	{ file: "docs/articles/reference/cli.mdx", generator: ["docs/scripts/generate-cli-reference.mts"] },
]

export interface GeneratedSurfaceState {
	file: string
	changed: boolean
}

export async function releaseGeneratedSurfaces(
	repoRoot: string,
	log: (line: string) => void
): Promise<GeneratedSurfaceState[]> {
	const compiledCLI = resolvePath(repoRoot, "packages/mailwoman/out/cli/main.js")

	if (!(await pathExists(compiledCLI))) {
		throw new Error(
			`release-generated-surfaces: ${compiledCLI} is missing — run \`yarn compile\` first. The generators spawn ` +
				"the compiled CLI, and running against a stale or absent out/ is how a version stamp goes wrong silently."
		)
	}

	// Each generator is `node <entry> [args]` with the entry resolved against the repo root.
	// Two surfaces sharing a generator run it once.
	const generators = new Map(GENERATED_SURFACES.map((surface) => [surface.generator.join(" "), surface.generator]))

	for (const [entry, ...args] of generators.values()) {
		log(`$ node ${entry} ${args.join(" ")}`.trimEnd())

		await runProcess(process.execPath, [resolvePath(repoRoot, entry!), ...args], {
			cwd: repoRoot,
			stdin: "inherit",
			stdout: "inherit",
			stderr: "inherit",
		})
	}

	const states: GeneratedSurfaceState[] = []

	for (const surface of GENERATED_SURFACES) {
		const changed = (await dirtyTrackedFiles(repoRoot, [surface.file])).length > 0

		log(`${changed ? "changed  " : "unchanged"} ${surface.file}`)
		states.push({ file: surface.file, changed })
	}

	return states
}
