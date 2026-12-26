// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Loads the default global release the way Earth does, without its gazetteer:
 *   the gazetteer Worker answers place lookups, so this isolate holds the classifier,
 *   the FST prior, the street-morphology matcher, the pair indexes and the anchor regions.
 */

import { GLOBAL_RELEASE_LOCALE, runClassifyStage } from "@mailwoman/browser-runtime/classify"
import { silentAssetProgress } from "@mailwoman/browser-runtime/family-bundles"
import { loadReleaseAssets } from "@mailwoman/browser-runtime/load-assets"
import { fetchReleasesManifest } from "@mailwoman/browser-runtime/manifest"

import { bundledNeuralWASMModule, installBundledWasm } from "#bundled-wasm"
import type { ReleasePipeline } from "#engine"

/**
 * Loads the releases manifest's default release and returns its parse stack.
 *
 * Requests the packed `model.mwn1` weights, zero-copy `GLX1` binary lexicons,
 * compact unit-grade postcodes, and the slim v7 decoder FST so the isolate stays
 * inside Cloudflare Workers' 128 MiB memory budget.
 *
 * @throws When the manifest is missing or lists no default release.
 */
export async function loadDefaultReleasePipeline(): Promise<ReleasePipeline> {
	await installBundledWasm()

	const manifest = await fetchReleasesManifest(GLOBAL_RELEASE_LOCALE)
	const release = manifest?.releases.find((entry) => entry.version === manifest.defaultVersion)

	if (!manifest || !release) throw new Error("The global releases manifest lists no default release")

	const neuralWASMModule = bundledNeuralWASMModule()

	const { classifier, fstMatcher, streetMorphologyMatcher, selectPairIndex, anchorRegions } = await loadReleaseAssets(
		release,
		silentAssetProgress(),
		{
			locale: manifest.locale,
			preferPackedModel: true,
			preferBinaryLexicons: true,
			preferCompactPostcodes: true,
			preferSlimFST: true,
			...(neuralWASMModule ? { neuralWASMModule } : {}),
		}
	)

	const rankerArtifact = release.artifacts?.["correction-ranker.json"] ?? null

	return {
		version: release.version,
		locale: manifest.locale,
		...(rankerArtifact ? { rankerIntegrity: rankerArtifact } : {}),
		parse: async (input, opts) => {
			const { tree } = await runClassifyStage(
				input,
				{
					classifier,
					fst: fstMatcher,
					streetMorphology: streetMorphologyMatcher,
					selectPairIndex,
					anchorRegions,
				},
				opts?.onViterbiDecodeState ? { onViterbiDecodeState: opts.onViterbiDecodeState } : undefined
			)

			return tree
		},
	}
}
