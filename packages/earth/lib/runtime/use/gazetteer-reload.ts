// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Hooks that load and reload the two halves of the local geocoding stack:
 *   the classifier bundle inside the dedicated Parser Web Worker and the byte-range
 *   gazetteer inside the shared SQLite range worker.
 *
 *   `CandidateDatabaseService` owns the shared `candidate.db` handle on the page's scope,
 *   and a release bundle only reads `CandidateLookupService`.
 *   A classifier reload therefore finds the gazetteer still open.
 *
 *   A gazetteer reload invalidates `CandidateDatabaseService`, so `CandidateLookupService`
 *   and `GazetteerService` reopen together.
 */

import type { ReleaseInfo } from "@mailwoman/browser-runtime/manifest"
import type { ParserWorkerClient } from "@mailwoman/browser-runtime/parser-worker/client"
import { adminGazetteerURL } from "@mailwoman/browser-runtime/resources"
import { ArtifactRole, type LedgerEntry, type LoadLedgerSnapshot } from "@mailwoman/core/asset/load-ledger"
import { createCalibrator, type Calibrator } from "@mailwoman/core/decoder/calibration"
import type { FSTProvenance } from "@mailwoman/core/pipeline/client-result"
import type { AssetsLoadContext } from "@mailwoman/react"
import type { MailwomanLookupLike } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import type { ServiceRegistry } from "async-init"
import { useCallback, useEffect, useRef } from "react"

import { HeavyPhase } from "#memory/crash-guard"
import { reportModelBytes } from "#memory/ledger"
import { guardHeavyPhase } from "#memory/profile"
import { CandidateLookupService, createPageScope, reopenCandidateLookup } from "#runtime/page-services"
import { resolveNeuralWASMURL, spawnParserWorker } from "#runtime/parser/factory"

/**
 * Loaded release state held on the main thread while neural and lexical assets
 * stay in the Parser Web Worker.
 */
export interface WorkerReleaseAssets {
	client: ParserWorkerClient
	modelBytes: number | null
	backend: string
	fstActive: boolean
	fstProvenance: FSTProvenance | null
	supportsTrace: boolean
	hasAnchorLookup: boolean
	calibrator: Calibrator | null
	lookup: MailwomanLookupLike | null
	gazetteerError: string | null
	release: () => Promise<void>
}

/**
 * Owns a lazily created page service scope for `sqliteRuntimeBaseURL`.
 *
 * Disposes that scope when `sqliteRuntimeBaseURL` changes or the caller unmounts.
 *
 * When `shared` is passed, the caller's shared scope is returned and left for its owner to dispose.
 */
export function usePageScope(sqliteRuntimeBaseURL: string, shared?: () => ServiceRegistry): () => ServiceRegistry {
	const ownedRef = useRef<ServiceRegistry | null>(null)

	useEffect(
		() => () => {
			const scope = ownedRef.current

			ownedRef.current = null
			void scope?.dispose()
		},
		[sqliteRuntimeBaseURL]
	)

	return useCallback(
		(): ServiceRegistry => shared?.() ?? (ownedRef.current ??= createPageScope(sqliteRuntimeBaseURL)),
		[shared, sqliteRuntimeBaseURL]
	)
}

function appendGazetteerLedgerEntry(snapshot: LoadLedgerSnapshot | null, entry: LedgerEntry): LoadLedgerSnapshot {
	const existing = snapshot?.entries ?? []
	const withoutOld = existing.filter((item) => item.url !== entry.url)

	return {
		entries: [...withoutOld, entry],
		waitingForNetwork: snapshot?.waitingForNetwork ?? 0,
	}
}

/**
 * The release loader the page's runtime hands to `useReleaseRuntime`.
 *
 * Loads the neural classifier, FST matchers, calibration table, and postcode/pair indexes inside one
 * dedicated Parser Web Worker, then attaches the shared `CandidateLookupService` on the main thread.
 */
export function useReleaseAssetLoader(pageScope: () => ServiceRegistry): {
	loadAssets: (release: ReleaseInfo, ctx: AssetsLoadContext) => Promise<WorkerReleaseAssets>
	disposeAssets: (assets: WorkerReleaseAssets) => Promise<void>
} {
	const workerRef = useRef<ParserWorkerClient | null>(null)

	useEffect(
		() => () => {
			workerRef.current?.terminate()
			workerRef.current = null
		},
		[]
	)

	// The disposer frees a superseded bundle's native memory inside the parser worker.
	// The page's scope owns the gazetteer and closes it.
	const disposeAssets = useCallback((assets: WorkerReleaseAssets): Promise<void> => assets.release(), [])

	// The load marks the model phase, so a reload after the tab is killed mid-load finds the breadcrumb.
	const loadAssets = useCallback(
		(release: ReleaseInfo, ctx: AssetsLoadContext): Promise<WorkerReleaseAssets> =>
			guardHeavyPhase(HeavyPhase.Model, async () => {
				const client = (workerRef.current ??= spawnParserWorker())
				let lastStepIndex = 0
				let lastLedger: LoadLedgerSnapshot | null = null

				const workerProgress: AssetsLoadContext = {
					signal: ctx.signal,
					setProgress: ctx.setProgress,
					setStepLabels: (labels) => ctx.setStepLabels(release.hasWOFDB ? [...labels, "Loading WOF database"] : labels),
					setStepIndex: (index) => {
						lastStepIndex = index
						ctx.setStepIndex(index)
					},
					setBackend: ctx.setBackend,
					setByteFraction: ctx.setByteFraction,
					setLedger: (snapshot) => {
						lastLedger = snapshot
						ctx.setLedger?.(snapshot)
					},
				}

				const loaded = await client.loadRelease(release, workerProgress, {
					neuralWASMURL: resolveNeuralWASMURL(),
				})

				reportModelBytes(loaded.modelBytes)

				let lookup: MailwomanLookupLike | null = null
				let gazetteerError: string | null = null

				if (release.hasWOFDB && !ctx.signal.aborted) {
					const gazetteerURL = adminGazetteerURL()

					ctx.setLedger?.(
						appendGazetteerLedgerEntry(lastLedger, {
							role: ArtifactRole.Gazetteer,
							url: gazetteerURL,
							received: 0,
							total: null,
							source: null,
							state: "loading",
							error: null,
						})
					)

					try {
						lookup = await pageScope().resolve(CandidateLookupService)

						ctx.setLedger?.(
							appendGazetteerLedgerEntry(lastLedger, {
								role: ArtifactRole.Gazetteer,
								url: gazetteerURL,
								received: 0,
								total: null,
								source: "unknown",
								state: "done",
								error: null,
							})
						)
					} catch (error) {
						gazetteerError = error instanceof Error ? error.message : String(error)

						ctx.setLedger?.(
							appendGazetteerLedgerEntry(lastLedger, {
								role: ArtifactRole.Gazetteer,
								url: gazetteerURL,
								received: 0,
								total: null,
								source: null,
								state: "failed",
								error: gazetteerError,
							})
						)
					}

					ctx.setStepIndex(lastStepIndex + 1)
				}

				let calibrator: Calibrator | null = null

				if (loaded.calibrationTable != null) {
					const expectedModelVersion = loaded.modelVersion ?? release.version

					try {
						calibrator = createCalibrator(loaded.calibrationTable, { expectedModelVersion })
					} catch (error) {
						const reason = error instanceof Error ? error.message : String(error)

						console.warn(`Skipping incompatible calibration table for ${expectedModelVersion}: ${reason}`)
					}
				}

				return {
					client,
					modelBytes: loaded.modelBytes,
					backend: loaded.backend,
					fstActive: loaded.fstActive,
					fstProvenance: loaded.fstProvenance,
					supportsTrace: loaded.supportsTrace,
					hasAnchorLookup: loaded.hasAnchorLookup,
					calibrator,
					lookup,
					gazetteerError,
					release: () => client.release(),
				}
			}),
		[pageScope]
	)

	return { loadAssets, disposeAssets }
}

/**
 * The release-runtime state the stack reloads read.
 */
interface ReloadableRuntime {
	selectedRelease: { hasWOFDB?: boolean } | null
	assets: WorkerReleaseAssets | null
	retry: () => void
	updateAssets: (update: (assets: WorkerReleaseAssets) => WorkerReleaseAssets) => void
}

/**
 * The gazetteer-only and model-only reloads for the Developer sheet, each `null` when it doesn't apply.
 *
 * The model reload is the runtime's `retry`: the next load reads the gazetteer the scope already holds.
 * It is `null` when the bundle has no gazetteer, because a full reload then does the same work.
 */
export function useStackReloads(
	rt: ReloadableRuntime,
	pageScope: () => ServiceRegistry
): { reloadGazetteer: (() => Promise<void>) | null; reloadModel: (() => void) | null } {
	const reloadGazetteer = useGazetteerReload(rt.selectedRelease?.hasWOFDB ?? false, pageScope, rt.updateAssets)

	return { reloadGazetteer, reloadModel: rt.assets?.lookup ? rt.retry : null }
}

/**
 * Returns a function that reopens the gazetteer and swaps it into the live bundle through
 * `updateAssets`, or `null` when the selected release ships no gazetteer.
 *
 * The bundle shows no gazetteer while the new one opens, so a query in that time resolves without one.
 * A failed reopen leaves `lookup` null and records the reason in `gazetteerError`.
 */
export function useGazetteerReload(
	releaseHasGazetteer: boolean,
	pageScope: () => ServiceRegistry,
	updateAssets: (update: (assets: WorkerReleaseAssets) => WorkerReleaseAssets) => void
): (() => Promise<void>) | null {
	const reload = useCallback(async (): Promise<void> => {
		// The bundle drops the lookup before the scope closes it, so no query reads a closed range worker.
		updateAssets((assets) => ({ ...assets, lookup: null }))

		const reading = await reopenCandidateLookup(pageScope())

		updateAssets((assets) => ({ ...assets, ...reading }))
	}, [pageScope, updateAssets])

	return releaseHasGazetteer ? reload : null
}
