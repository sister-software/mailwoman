// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Shared harness for the corpus-recipe tests.
 *
 *   It lives under `test-kit/` and is excluded from corpus's build project,
 *   so it is never emitted into `out/` and never reaches the published tarball.
 */

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile, writeLocalJSONLFile } from "@mailwoman/platform-node/fs/writers"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import type { PathBuilder } from "path-ts"

import type { RecipeOptions } from "#recipes/scaffold"

/**
 * The fields a recipe assertion reads off an emitted row.
 *
 * A declared shape lets the code check `parseJSONStrict`'s `unknown` value.
 */
export interface RecipeRow {
	raw: string
	template?: string
	register?: string | null
	surface?: string
	base_source_id?: string | null
	source?: string
	source_id?: string
	components?: Partial<Record<string, string>>
	labels?: string[]
	tokens?: string[]
	span_tags?: string[]
	span_starts?: number[]
	span_ends?: number[]
}

/**
 * A recipe's `run` surface, as the tests drive it.
 */
export interface CorpusRecipe<TStats> {
	run(options: RecipeOptions, emit: (line: string) => void): Promise<TStats>
}

/**
 * The two input paths a recipe reads, plus the directory holding them.
 *
 * The caller owns it, because a recipe opens both files by path well after this function returns.
 */
export type RecipeInputs = TemporaryDirectory & { input: PathBuilder; exclude: PathBuilder }

/**
 * Write the tuple + reserved-surface inputs a recipe reads, into a fresh temporary directory.
 */
export async function scratch(prefix: string, tuples: object[], surfaces: string[]): Promise<RecipeInputs> {
	const dir = await temporaryDirectory(`${prefix}-`)
	const input = dir.path("tuples.jsonl")
	const exclude = dir.path("surfaces.txt")

	await writeLocalJSONLFile(tuples, input)
	await writeLocalTextFile("# reserved\n" + surfaces.join("\n") + "\n", exclude)

	return dir.moveWith({ input, exclude })
}

/**
 * The register id included in a harness-built tuple set.
 *
 * It identifies no publisher, so a row written under it cannot be mistaken for a real register's record.
 */
export const TEST_REGISTER = "test-harness"

/**
 * Bind a recipe and its seed to a runner the tests call with only the tuples and reserved surfaces.
 *
 * The seed is required because these suites assert on generated distributions.
 */
export function recipeRunner<TStats>(prefix: string, recipe: CorpusRecipe<TStats>, seed: number) {
	return async function run(
		tuples: object[],
		surfaces: string[],
		opts: Partial<RecipeOptions> = {}
	): Promise<{ stats: TStats; rows: RecipeRow[] }> {
		await using inputs = await scratch(prefix, tuples, surfaces)
		const lines: string[] = []

		const stats = await recipe.run(
			{
				output: "",
				seed,
				variants: 1,
				input: inputs.input,
				excludeSurfaces: inputs.exclude,
				// The tuples come from this harness rather than a publisher.
				// A recipe that reads them refuses to run without a register.
				register: TEST_REGISTER,
				...opts,
			},
			(line) => lines.push(line)
		)

		return { stats, rows: lines.map((line) => parseJSONStrict<RecipeRow>(line)) }
	}
}
