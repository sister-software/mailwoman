// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Reads the compiled model this package ships in `data/geographic-model.json`.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { resolvePath } from "path-ts"

import { type CompiledGeographicModel, parseCompiledGeographicModel } from "#artifact"

/**
 * The authoring directory and the artifact it compiles to.
 *
 * Probes for `model/model.json`, so a missing `data/` throws naming the path.
 */
export async function packagedModelPaths(): Promise<{ source: string; artifact: string }> {
	const candidates = [resolvePackagePath("@mailwoman/geographic-model", "data")]
	const probes: Array<[string, boolean]> = []

	for (const candidate of candidates) {
		probes.push([candidate, await pathExists(resolvePath(candidate, "model/model.json"))])
	}

	const found = probes.find(([, exists]) => exists)?.[0]

	if (!found) {
		throw new Error(`geographic-model: could not find data/model — looked in ${candidates.join(", ")}`)
	}

	return { source: resolvePath(found, "model"), artifact: resolvePath(found, "geographic-model.json") }
}

/**
 * Read the committed artifact.
 *
 * The reader checks the format version.
 * It trusts the records because the loader validated them on input.
 */
export async function readCompiledGeographicModel(): Promise<CompiledGeographicModel> {
	const text = await readLocalTextFile((await packagedModelPaths()).artifact)

	// A corrupt committed artifact is a broken build and the `SyntaxError` names the offset.
	// The package's parse wrappers live in `@mailwoman/core`, which this package deliberately doesn't depend on.
	// oxlint-disable-next-line no-restricted-properties -- see the note above.
	return parseCompiledGeographicModel(JSON.parse(text))
}
