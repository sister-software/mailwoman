// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Everything here is presentation over the runtime handle.
 *   No code here loads or resolves.
 */

import type { ReleaseInfo } from "@mailwoman/browser-runtime/manifest"
import { CoverageCeilingTileSetID, CoverageFineTileSetID, CoverageLayerID } from "@mailwoman/cartographer/coverage"
import { JurisdictionLayerID, JurisdictionTileSetID } from "@mailwoman/cartographer/jurisdictions"
import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import { About } from "@mailwoman/react/common/About"
import type { GeocoderPanels, PlaceTarget } from "@mailwoman/react/map"
import { LoadLedgerList } from "@mailwoman/react/map/chrome/LoadLedgerList"
import { ResultPanel } from "@mailwoman/react/map/geocoder/ResultPanel"
import { FailureDiagnostic } from "@mailwoman/react/pipeline/FailureDiagnostic"
import type { PlaceHierarchyStep } from "@mailwoman/react/pipeline/ResolvedPlace"
import { useCallback, useEffect, useMemo, useState } from "react"

import type { GeocoderRuntimeHandle } from "#runtime/use/geocoder-runtime"

import { useScenePanels } from "../scene/look/useScenePanels.tsx"
import { AmbientViewportCard } from "./AmbientViewportCard.tsx"
import { CachePanel } from "./CachePanel.tsx"
import { Compare } from "./Compare.tsx"
import { CalibrationToggle, DevModeToggle, GeoBiasButton, GeoBiasNotice } from "./Controls.tsx"
import { DebugDrawer } from "./DebugDrawer.tsx"
import { EarthFooter } from "./EarthFooter.tsx"
import { FallbackDiagnostic } from "./FallbackDiagnostic.tsx"
import { LayerToggleControl } from "./LayerToggleControl/LayerToggleControl.tsx"
import { MapControls } from "./MapControls.tsx"
import { MemoryPanel } from "./MemoryPanel.tsx"
import { PermalinkButton } from "./PermalinkButton/PermalinkButton.tsx"
import { PlaceSummary } from "./PlaceSummary.tsx"
import { PointFormats } from "./PointFormats.tsx"
import { ResultExtras } from "./ResultExtras.tsx"
import { ScreenshotMode } from "./screenshot/ScreenshotMode.tsx"

export interface GeocoderPanelsOptions {
	/**
	 * The runtime handle the panels read: releases, the calibrator, the trace hook.
	 */
	handle: GeocoderRuntimeHandle
	/**
	 * Open the decode-path drawer on mount.
	 * The `/debug` route enables this option.
	 */
	debugDefault: boolean
}

/**
 * An absent step and an absent progress line are different readings, so each part
 * is tested on its own rather than filtered out of a list.
 */
function describeLoad(loading: NonNullable<GeocoderRuntimeHandle["runtime"]["loading"]>): string {
	const step = loading.stepLabels[loading.stepIndex]

	if (loading.ledger?.waitingForNetwork) return step ? `${step} · waiting for network` : "Waiting for network"

	if (step && loading.progress) return `${step} · ${loading.progress}`

	if (step) return step

	if (loading.progress) return loading.progress

	return "Loading…"
}

interface EarthResultViewProps {
	result: ParseResult
	selectedCandidate: ResolvedPlaceView | null
	selectedCandidateIndex: number
	onSelectCandidate: (index: number) => void
	openTarget: (target: PlaceTarget) => void
	lookupWikidataID: (place: ResolvedPlaceView) => Promise<string | null>
	lookupAncestors: (sprID: number) => Promise<ReadonlyArray<PlaceHierarchyStep>>
	onShowCoverageMap: () => void
}

const EMPTY_ANCESTORS: ReadonlyArray<PlaceHierarchyStep> = []

function renderResultExtras(result: ParseResult) {
	return <ResultExtras result={result} />
}

function renderFailureDiagnostic(result: ParseResult) {
	return <FailureDiagnostic nodes={result.nodes} />
}

function EarthResultView({
	result,
	selectedCandidate,
	selectedCandidateIndex,
	onSelectCandidate,
	openTarget,
	lookupWikidataID,
	lookupAncestors,
	onShowCoverageMap,
}: EarthResultViewProps) {
	const [loaded, setLoaded] = useState<{ id: number; items: ReadonlyArray<PlaceHierarchyStep> } | null>(null)
	const sprID = selectedCandidate && !selectedCandidate.tier && selectedCandidate.id > 0 ? selectedCandidate.id : 0

	useEffect(() => {
		if (sprID <= 0) return

		let active = true

		void lookupAncestors(sprID).then((items) => {
			if (active) {
				setLoaded({ id: sprID, items })
			}
		})

		return () => {
			active = false
		}
	}, [sprID, lookupAncestors])

	const ancestors = sprID > 0 && loaded?.id === sprID ? loaded.items : EMPTY_ANCESTORS

	const renderFallback = useCallback(
		(place: ResolvedPlaceView, parseResult: ParseResult) => (
			<FallbackDiagnostic
				place={place}
				result={parseResult}
				ancestors={ancestors}
				onShowCoverageMap={onShowCoverageMap}
			/>
		),
		[ancestors, onShowCoverageMap]
	)

	return (
		<>
			<PlaceSummary
				place={selectedCandidate}
				lookupWikidataID={lookupWikidataID}
				ancestors={ancestors}
				onOpenTarget={openTarget}
			/>
			<ResultPanel
				result={result}
				selectedCandidate={selectedCandidate}
				selectedCandidateIndex={selectedCandidateIndex}
				onSelectCandidate={onSelectCandidate}
				ancestors={ancestors}
				onOpenTarget={openTarget}
				extras={renderResultExtras}
				failure={renderFailureDiagnostic}
				fallbackDiagnostic={renderFallback}
			/>
		</>
	)
}

export function useGeocoderPanels({ handle, debugDefault }: GeocoderPanelsOptions): GeocoderPanels {
	const {
		runtime,
		releases,
		geoBias,
		calibrator,
		traceParse,
		supportsTrace,
		gazetteerError,
		loadLedger,
		reloadStack,
		reloadGazetteer,
		reloadModel,
		lookupWikidataID,
		lookupAncestors,
		activateOverlay,
	} = handle

	const [calibrateConfidence, setCalibrateConfidence] = useState(false)
	const [devMode, setDevMode] = useState(debugDefault)
	const [diagnosticRequest, setDiagnosticRequest] = useState(0)
	const extraPanels = useScenePanels()

	const showCoverageMap = useCallback(() => {
		activateOverlay?.(CoverageCeilingTileSetID, [
			CoverageLayerID.diagnosticAdminFill,
			CoverageLayerID.diagnosticAdminBorders,
			CoverageLayerID.diagnosticCeilingCells,
		])

		activateOverlay?.(CoverageFineTileSetID, [CoverageLayerID.diagnosticFineCells])
		activateOverlay?.(JurisdictionTileSetID, [JurisdictionLayerID.parserHit, JurisdictionLayerID.parserHatch])
		setDiagnosticRequest((n) => n + 1)
	}, [activateOverlay])

	const selectedVersion = runtime.selectedVersion ?? null
	const selectedRelease: ReleaseInfo | undefined = releases.find((r) => r.version === selectedVersion)

	// The footer shows the load while it runs and clears its status once the runtime is ready.
	// A failed load and a release whose gazetteer failed to open each keep a status,
	// because the page runs with less than its full stack in both.
	const loading = runtime.loading
	// The 3D layers wait for the runtime, so their downloads don't compete with the model's.
	const runtimeReady = runtime.ready

	const loadStatus = runtime.errorMessage
		? "Model failed to load"
		: runtime.ready
			? gazetteerError
				? "Gazetteer unavailable: parsing without place lookups"
				: null
			: loading
				? describeLoad(loading)
				: null

	/* oxlint-disable react/no-unstable-nested-components -- render props rather than components: the controls call each member (`panels.result({…})`) rather than mounting it */
	return useMemo<GeocoderPanels>(
		() => ({
			extraPanels,
			// The sheet's own title and capsule button are the disclosure, so a second one inside would repeat them.
			header: <About collapsible={false} />,
			releaseInfo: selectedRelease ? (
				<p style={{ margin: "0 0 0.75rem", fontSize: "0.85rem", opacity: 0.75 }}>
					<strong>{selectedRelease.version}</strong> — {selectedRelease.description} ({selectedRelease.modelSize},{" "}
					{selectedRelease.tokenizerVocab.toLocaleString()} vocab, {selectedRelease.steps.toLocaleString()} steps)
				</p>
			) : null,
			locationControl: <GeoBiasButton active={geoBias.active} onToggle={geoBias.toggle} />,
			bias: <GeoBiasNotice error={geoBias.error} />,
			permalink: (text) => <PermalinkButton text={text} />,
			// The two display toggles read on the model rather than an address, so they live
			// behind the Developer capsule rather than above every result.
			developerExtras: (
				<>
					{calibrator ? <CalibrationToggle checked={calibrateConfidence} onChange={setCalibrateConfidence} /> : null}
					{supportsTrace ? <DevModeToggle checked={devMode} onChange={setDevMode} /> : null}
					{loadLedger ? <LoadLedgerList ledger={loadLedger} /> : null}
					<CachePanel reloadStack={reloadStack} reloadGazetteer={reloadGazetteer} reloadModel={reloadModel} />
					<MemoryPanel />
				</>
			),
			result: ({ result, selectedCandidateIndex, onSelectCandidate, openTarget }) => {
				// A fresh copy, never a mutation of the runtime's result, because the resolver
				// and the compare read the raw nodes.
				const displayResult: ParseResult =
					calibrateConfidence && calibrator
						? {
								...result,
								nodes: result.nodes.map((n) => ({
									...n,
									confidence: n.confidence != null ? (calibrator(n.confidence) ?? n.confidence) : n.confidence,
								})),
							}
						: result

				const selectedCandidate =
					displayResult.candidates[selectedCandidateIndex] ?? displayResult.candidates[0] ?? null

				return (
					<EarthResultView
						result={displayResult}
						selectedCandidate={selectedCandidate}
						selectedCandidateIndex={selectedCandidateIndex}
						onSelectCandidate={onSelectCandidate}
						openTarget={openTarget}
						lookupWikidataID={lookupWikidataID}
						lookupAncestors={lookupAncestors}
						onShowCoverageMap={showCoverageMap}
					/>
				)
			},
			debugDrawer: ({ result }) => (
				<DebugDrawer result={result} devMode={devMode} traceParse={traceParse} onClose={() => setDevMode(false)} />
			),
			// The jurisdiction legend and hover card always mount.
			// The feature inspector is developer tooling, shown under the same
			// condition as the decode-path drawer.
			mapControls: <MapControls devMode={devMode} runtimeReady={runtimeReady} diagnosticRequest={diagnosticRequest} />,
			layers: ({ map }) => (
				<LayerToggleControl map={map} deferredOverlays={runtime.overlays} onActivateOverlay={activateOverlay} />
			),
			// The right-click menu lists the point in each encoding the spatial package writes.
			contextMenu: (point) => <PointFormats point={point} />,
			ambient: ({ map, idle, openTarget }) => <AmbientViewportCard map={map} idle={idle} openTarget={openTarget} />,
			screenshot: ({ map, cleanChrome, onCleanChromeChange, onClose }) => (
				<ScreenshotMode
					map={map}
					cleanChrome={cleanChrome}
					onCleanChromeChange={onCleanChromeChange}
					onClose={onClose}
				/>
			),
			// The identity and credits live in `EarthFooter` so this footer and the canned
			// runtime's cannot differ; `status` is the one thing only this path has.
			footer: <EarthFooter status={loadStatus} />,
			compare: (ctx) => (
				<Compare
					primary={ctx.result}
					compareMode={ctx.compareMode}
					compareVersion={ctx.compareVersion}
					primaryVersion={selectedVersion ?? "?"}
					releases={releases}
				/>
			),
		}),
		[
			selectedRelease,
			selectedVersion,
			releases,
			geoBias,
			calibrator,
			calibrateConfidence,
			devMode,
			supportsTrace,
			traceParse,
			loadStatus,
			loadLedger,
			reloadStack,
			reloadGazetteer,
			reloadModel,
			lookupWikidataID,
			lookupAncestors,
			activateOverlay,
			showCoverageMap,
			diagnosticRequest,
			runtime.overlays,
			runtimeReady,
			extraPanels,
		]
	)
	/* oxlint-enable react/no-unstable-nested-components */
}
