// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import type { TrainingManifest } from "@mailwoman/source-register/training-manifest"

/**
 * Reads every committed frozen training manifest, `packages/corpus/data/training-manifests/<corpus>.json`.
 *
 * An effective manifest (`*.effective.json`) records an epoch's draw rather than a corpus and isn't read.
 */
export async function readCommittedTrainingManifests(): Promise<TrainingManifest[]> {
	const directory = resolvePackagePath("@mailwoman/corpus", "data", "training-manifests")
	const paths = (await sortedGlob(directory, "*.json")).filter((path) => !path.endsWith(".effective.json"))

	return Promise.all(paths.map((path) => readLocalJSONFile<TrainingManifest>(path)))
}
