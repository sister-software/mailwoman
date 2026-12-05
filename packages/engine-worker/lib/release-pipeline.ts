// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Loads the default `en-us` release the way Earth does, without its gazetteer:
 *   the gazetteer Worker answers place lookups, so this isolate holds the classifier,
 *   the FST prior, the street-morphology matcher, the pair indexes and the anchor regions.
 */

import { runClassifyStage } from "mailwoman/browser-runtime/classify"
import { silentAssetProgress } from "mailwoman/browser-runtime/family-bundles"
import { loadReleaseAssets } from "mailwoman/browser-runtime/load-assets"
import { fetchReleasesManifest } from "mailwoman/browser-runtime/manifest"

import { bundledNeuralWASMModule, installBundledWasm } from "#bundled-wasm"
import type { ReleasePipeline } from "#engine"

/**
 * Loads the releases manifest's default release and returns its parse stack.
 *
 * Requests the packed `model.mwn1` weights, zero-copy `GLX1` binary lexicons,
 * sector-aggregated Great Britain postcodes, and the slim v7 decoder FST
 * so the isolate stays inside Cloudflare Workers' 128 MiB memory budget.
 *
 * @throws When the manifest is missing or lists no default release.
 */
export async function loadDefaultReleasePipeline(): Promise<ReleasePipeline> {
	await installBundledWasm()

	const manifest = await fetchReleasesManifest("en-us")
	const release = manifest?.releases.find((entry) => entry.version === manifest.defaultVersion)

	if (!release) throw new Error("The en-us releases manifest lists no default release")

	const neuralWASMModule = bundledNeuralWASMModule()

	const { classifier, fstMatcher, streetMorphologyMatcher, selectPairIndex, anchorRegions } = await loadReleaseAssets(
		release,
		silentAssetProgress(),
		{
			preferPackedModel: true,
			preferBinaryLexicons: true,
			preferGBSectorPostcodes: true,
			preferSlimFST: true,
			...(neuralWASMModule ? { neuralWASMModule } : {}),
		}
	)

	return {
		version: release.version,
		parse: async (input) => {
			const { tree } = await runClassifyStage(input, {
				classifier,
				fst: fstMatcher,
				streetMorphology: streetMorphologyMatcher,
				selectPairIndex,
				anchorRegions,
			})

			return tree
		},
	}
}
