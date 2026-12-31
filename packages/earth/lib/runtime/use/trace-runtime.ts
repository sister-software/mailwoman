// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Classifier-only release runtime for the `/trace` workbench.
 *
 *   It loads the neural classifier and any non-base script family bundle inside one
 *   dedicated Parser Web Worker for `traceParse`, without creating a page service scope,
 *   opening `candidate.db`, or warming the gazetteer lookup.
 */

import type { ReleaseInfo } from "@mailwoman/browser-runtime/manifest"
import type { ParserWorkerClient } from "@mailwoman/browser-runtime/parser-worker/client"
import type { ParseTraceLike } from "@mailwoman/browser-runtime/types"
import type { AssetsLoadContext, ReleaseManifest } from "@mailwoman/react"
import { useReleaseRuntime } from "@mailwoman/react"
import { postPruneMessage } from "@mailwoman/service-worker-cache/prune"
import { useCallback, useEffect, useRef } from "react"

import { HeavyPhase } from "#memory/crash-guard"
import { reportModelBytes } from "#memory/ledger"
import { guardHeavyPhase } from "#memory/profile"
import { resolveNeuralWASMURL, spawnParserWorker } from "#runtime/parser/factory"
import { takeReleasesManifest } from "#runtime/use/geocoder-runtime"

interface TraceWorkerAssets {
	client: ParserWorkerClient
	supportsTrace: boolean
	release: () => Promise<void>
}

export interface TraceRuntimeHandle {
	traceParse: (input: string) => Promise<ParseTraceLike | null>
	supportsTrace: boolean
	ready: boolean
	loadingProgress: string | null
	errorMessage: string | null
}

/**
 * Loads only the classifier assets needed by the `/trace` workbench inside a
 * dedicated Parser Web Worker, never opening `candidate.db`.
 */
export function useTraceRuntime(): TraceRuntimeHandle {
	const loadManifest = useCallback(async (): Promise<ReleaseManifest<ReleaseInfo> | null> => takeReleasesManifest(), [])
	const workerRef = useRef<ParserWorkerClient | null>(null)

	useEffect(
		() => () => {
			workerRef.current?.terminate()
			workerRef.current = null
		},
		[]
	)

	const loadAssets = useCallback(
		(release: ReleaseInfo, ctx: AssetsLoadContext): Promise<TraceWorkerAssets> =>
			guardHeavyPhase(HeavyPhase.Model, async () => {
				const client = (workerRef.current ??= spawnParserWorker())
				const loaded = await client.loadRelease(release, ctx, { neuralWASMURL: resolveNeuralWASMURL() })

				reportModelBytes(loaded.modelBytes)

				return {
					client,
					supportsTrace: loaded.supportsTrace,
					release: () => client.release(),
				}
			}),
		[]
	)

	const disposeAssets = useCallback((assets: TraceWorkerAssets): Promise<void> => assets.release(), [])

	const rt = useReleaseRuntime<TraceWorkerAssets, ReleaseInfo>({ loadManifest, loadAssets, disposeAssets })

	useEffect(() => {
		if (rt.selectedVersion) {
			postPruneMessage(rt.selectedVersion)
		}
	}, [rt.selectedVersion])

	const traceParse = useCallback(
		async (input: string): Promise<ParseTraceLike | null> => {
			if (!rt.assets?.supportsTrace) return null

			try {
				return await rt.assets.client.trace(input)
			} catch {
				return null
			}
		},
		[rt.assets]
	)

	return {
		traceParse,
		supportsTrace: rt.assets?.supportsTrace ?? false,
		ready: rt.ready,
		loadingProgress: rt.manifestAbsent ? null : rt.loadingProgress,
		errorMessage: rt.errorMessage,
	}
}
