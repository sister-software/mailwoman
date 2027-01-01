// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Every surface that appears as an input on a gauntlet board, so a recipe can refuse to train on one.
 *
 *   A recipe's own reserve list holds the strings its author knew about. The boards are a separate instrument with a
 *   separate history — `cz/bare-postcode.jsonl` was authored months before the recipe that trains on Czech postcodes —
 *   so neither register knows the other exists. A board row that reaches the corpus measures recall of one string
 *   instead of a capability.
 *
 *   read from disk rather than imported. `mailwoman` depends on `@mailwoman/corpus`, so this package cannot import the
 *   gauntlet loader without a cycle. A recipe is a build tool reading the repository it is built in.
 *   This is a file read rather than a dependency. The shipped package never calls this.
 */

import { repoRootPath } from "@mailwoman/platform-node/paths"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"
import { Globerator } from "spliterator/node/fs"

/**
 * The committed board corpus, as a path rather than a module.
 */
export const GAUNTLET_CASES_DIR: PathBuilderLike = repoRootPath(
	"packages",
	"mailwoman",
	"tools",
	"eval-harness",
	"gauntlet",
	"cases"
)

/**
 * The comparison surface: case-folded, every run of whitespace removed.
 *
 * Whitespace-insensitive because a postcode's board spelling and its corpus spelling
 * differ by exactly that — `100 00` against `10000` — and a check that missed the
 * pair would report a clean build over a leaked row.
 */
export function normalizeGauntletSurface(surface: string): string {
	return surface.trim().toUpperCase().replaceAll(/\s+/gu, "")
}

/**
 * Every board row's `input`, normalized.
 *
 * Reads the whole corpus once.
 * Callers retain the output.
 *
 * A row that doesn't parse is skipped.
 * The gauntlet loader validates the corpus.
 *
 * A recipe that refused to build over a malformed board row would stop a build
 * for a check that's advisory to it.
 */
export async function readGauntletInputs(dir: PathBuilderLike = GAUNTLET_CASES_DIR): Promise<ReadonlySet<string>> {
	const inputs = new Set<string>()

	// Each immediate subdirectory is read independently so `generalization/` parked
	// passes remain board inputs a recipe must not train on.
	const entries = await Globerator.from("*", { cwd: dir, withFileTypes: true, onlyFiles: false }).toArray()
	const directories = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)

	const root = PathBuilder.from(dir)

	for (const directory of [".", ...directories]) {
		const here = directory === "." ? root : root(directory)

		for (const file of await Globerator.files("jsonl", {
			cwd: here,
			absolute: false,
			recursive: false,
		}).toArray()) {
			try {
				for await (const row of JSONSpliterator.fromAsync<{ input?: unknown }>(here(file))) {
					if (typeof row.input === "string" && row.input.trim()) {
						inputs.add(normalizeGauntletSurface(row.input))
					}
				}
			} catch {
				// A file this cannot read or parse is skipped.
				// The gauntlet loader is what validates the board corpus and reports the file and line.
				// A recipe stopping its build over one malformed row would turn an
				// advisory check into a blocked build.
				continue
			}
		}
	}

	return inputs
}
