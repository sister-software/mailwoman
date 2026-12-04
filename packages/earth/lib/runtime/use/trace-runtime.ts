// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Classifier-only release runtime for the `/trace` workbench.
 *
 *   It loads the neural classifier and any non-base script family bundle needed for `traceParse`,
 *   without creating a page service scope, opening `candidate.db`, or warming the gazetteer lookup.
 */

import type { AssetsLoadContext, ReleaseManifest } from "@mailwoman/react"
import { useReleaseRuntime } from "@mailwoman/react"
import { postPruneMessage } from "@mailwoman/service-worker-cache/prune"
import { FamilyBundles, silentAssetProgress } from "mailwoman/browser-runtime/family-bundles"
import { loadReleaseAssets, type ReleaseAssets } from "mailwoman/browser-runtime/load-assets"
import type { ReleaseInfo } from "mailwoman/browser-runtime/manifest"
import type { ParseTraceLike } from "mailwoman/browser-runtime/types"
import ortWASMURL from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url"
import { useCallback, useEffect, useMemo } from "react"

import { HeavyPhase } from "#memory/crash-guard"
import { reportModelBytes } from "#memory/ledger"
import { guardHeavyPhase } from "#memory/profile"
import { takeReleasesManifest } from "#runtime/use/geocoder-runtime"

export interface TraceRuntimeHandle {
	traceParse: (input: string) => Promise<ParseTraceLike | null>
	supportsTrace: boolean
	ready: boolean
	loadingProgress: string | null
	errorMessage: string | null
}

/**
 * Loads only the classifier assets needed by the `/trace` workbench, never opening `candidate.db`.
 */
export function useTraceRuntime(): TraceRuntimeHandle {
	const loadManifest = useCallback(async (): Promise<ReleaseManifest<ReleaseInfo> | null> => takeReleasesManifest(), [])

	const loadAssets = useCallback(
		(release: ReleaseInfo, ctx: AssetsLoadContext): Promise<ReleaseAssets> =>
			guardHeavyPhase(HeavyPhase.Model, async () => {
				const assets = await loadReleaseAssets(release, ctx, { ortWASMURL })

				reportModelBytes(assets.modelBytes ?? null)

				return assets
			}),
		[]
	)

	const disposeAssets = useCallback((assets: ReleaseAssets): Promise<void> => assets.release(), [])

	const rt = useReleaseRuntime<ReleaseAssets, ReleaseInfo>({ loadManifest, loadAssets, disposeAssets })

	const familyBundles = useMemo(
		() =>
			new FamilyBundles<ReleaseAssets>({
				load: (family, release) => loadReleaseAssets(release, silentAssetProgress(), { ortWASMURL, locale: family }),
				dispose: (assets) => assets.release(),
			}),
		[]
	)

	useEffect(
		() => () => {
			void familyBundles.dispose()
		},
		[familyBundles]
	)

	useEffect(() => {
		if (rt.selectedVersion) {
			postPruneMessage(rt.selectedVersion)
		}
	}, [rt.selectedVersion])

	const traceParse = useCallback(
		async (input: string): Promise<ParseTraceLike | null> => {
			const isByteStem = rt.selectedRelease?.encoder === "byte-stem"
			const reader = isByteStem ? rt.assets : ((await familyBundles.forInput(input).catch(() => null)) ?? rt.assets)
			const classifier = reader?.classifier

			if (!classifier?.traceParse) return null

			try {
				return await classifier.traceParse(input, { addressSystemConventions: "auto" })
			} catch {
				return null
			}
		},
		[rt.assets, rt.selectedRelease, familyBundles]
	)

	return {
		traceParse,
		supportsTrace: rt.assets?.classifier?.traceParse != null,
		ready: rt.ready,
		loadingProgress: rt.manifestAbsent ? null : rt.loadingProgress,
		errorMessage: rt.errorMessage,
	}
}
