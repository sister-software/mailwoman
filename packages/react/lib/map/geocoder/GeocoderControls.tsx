// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import { coordinatePairText } from "@mailwoman/spatial/point/text"
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import type { MapInstance } from "react-map-gl/maplibre"

import { useBottomDrawer } from "#map/geocoder/useBottomDrawer"
import type { UseCompareState } from "#map/geocoder/useCompareState"
import type { UseGeocode } from "#map/geocoder/useGeocode"
import type { UsePlaceAutocomplete } from "#map/geocoder/usePlaceAutocomplete"
import { EscapePriority, useEscapeLayer } from "#map/keyboard/escape"
import { type ShortcutBinding, useKeymap } from "#map/keyboard/keymap"
import { useReturnFocus } from "#map/keyboard/useReturnFocus"
import { type MapPick, useMapPick } from "#map/pick/useMapPick"
import type {
	AmbientContext,
	GeocoderPanels,
	GeocoderRuntime,
	MapPanelEntry,
	PlaceTarget,
	ScreenshotContext,
} from "#map/types"

import { LoadingIndicator } from "../../common/LoadingIndicator.tsx"
import type { Preset } from "../../common/PresetChips.tsx"
import { LoadLedgerList } from "../chrome/LoadLedgerList.tsx"
import { useAnnounce } from "../chrome/MapAnnouncer.tsx"
import { MapProgressBar } from "../chrome/MapProgressBar.tsx"
import { MapSearchBar, SearchGlyph } from "../chrome/MapSearchBar.tsx"
import { MapContextMenu, MapContextMenuAction, useMapContextMenu } from "../pick/MapContextMenu.tsx"
import { MapPlaceCard, pickQuery } from "../pick/MapPlaceCard.tsx"
import { type ActiveSheet, type BuiltinSheet, GeocoderControlRail } from "./GeocoderControlRail.tsx"
import { GeocoderSideSheet } from "./GeocoderSideSheet.tsx"
import { PlaceAutocomplete } from "./PlaceAutocomplete.tsx"
import { ResultPanel } from "./ResultPanel.tsx"

/**
 * Props for {@linkcode GeocoderControls}.
 */
export interface GeocoderControlsProps {
	runtime: GeocoderRuntime
	geocode: UseGeocode
	autocomplete: UsePlaceAutocomplete
	compare: UseCompareState
	/**
	 * The query the host's URL names.
	 *
	 * Each new value is submitted once the runtime is ready, unless it is the query submitted last.
	 */
	query?: string | null
	/**
	 * Optional structured place target restored from the host URL (such as `?place=wd:Q4628`).
	 */
	target?: PlaceTarget | null
	panels: GeocoderPanels
	presets: ReadonlyArray<Preset>
	/**
	 * The input placeholder.
	 *
	 * A host that pre-fills the field with the same text gets its value selected
	 * on focus, so typing replaces it.
	 */
	placeholder: string
	map?: MapInstance | null
	/**
	 * Called before each user-initiated query, so the host can write the query and target to its URL.
	 */
	onSubmitQuery?: (query: string, target?: PlaceTarget | null) => void
	onSelectVersion: (version: string) => void
	/**
	 * Called when screenshot mode toggles clean chrome on or off.
	 */
	onCleanChromeChange?: (clean: boolean) => void
	/**
	 * Whether the developer panel starts open.
	 *
	 * @defaultValue `false`
	 */
	developer?: boolean
}

const NO_EXTRA_PANELS: readonly MapPanelEntry[] = []

const BUILTIN_SHEET_LABELS: Record<BuiltinSheet, string> = {
	about: "About",
	examples: "Examples",
	layers: "Layers",
	developer: "Developer",
	shortcuts: "Keyboard Shortcuts",
}

/**
 * Mean component confidence below which a resolved parse triggers "Did you mean:" suggestions.
 */
const LOW_COMPONENT_CONFIDENCE = 0.65

/**
 * Input-kind confidence below which a parse triggers "Did you mean:" suggestions.
 */
const LOW_KIND_CONFIDENCE = 0.5

/**
 * Reports whether `result` resolved with low confidence or failed to resolve a place.
 */
function isLowConfidenceResult(result: ParseResult, selectedCandidate: ResolvedPlaceView | null): boolean {
	if (!selectedCandidate) return true

	if (selectedCandidate.tier != null) return false

	if (result.matches?.length && result.matches.every((match) => !match.matched)) return true

	if (typeof selectedCandidate.score === "number" && selectedCandidate.score <= 0) return true

	const confidences = result.nodes
		.map((node) => node.confidence)
		.filter((confidence): confidence is number => typeof confidence === "number")

	if (confidences.length) {
		const mean = confidences.reduce((sum, value) => sum + value, 0) / confidences.length

		if (mean < LOW_COMPONENT_CONFIDENCE) return true
	}

	if (result.kindResult && result.kindResult.confidence < LOW_KIND_CONFIDENCE) return true

	return false
}

/**
 * Renders the host's ambient overlay through a component boundary so callback
 * props aren't treated as invoked during render.
 */
function AmbientSlot({
	render,
	map,
	idle,
	openTarget,
}: AmbientContext & { render: (context: AmbientContext) => ReactNode }): ReactNode {
	return render({ map, idle, openTarget })
}

/**
 * Renders the host's screenshot composition surface through a component boundary.
 */
function ScreenshotSlot({
	render,
	map,
	cleanChrome,
	onCleanChromeChange,
	onClose,
}: ScreenshotContext & { render: (context: ScreenshotContext) => ReactNode }): ReactNode {
	return render({ map, cleanChrome, onCleanChromeChange, onClose })
}

/**
 * Renders the host's custom result block through a component boundary.
 */
function ResultSlot({
	render,
	result,
	selectedCandidate,
	selectedCandidateIndex,
	onSelectCandidate,
	openTarget,
}: Parameters<NonNullable<GeocoderPanels["result"]>>[0] & {
	render: NonNullable<GeocoderPanels["result"]>
}): ReactNode {
	return render({ result, selectedCandidate, selectedCandidateIndex, onSelectCandidate, openTarget })
}

function submissionKey(text: string, placeTarget?: PlaceTarget | null): string {
	const id = placeTarget?.wofID
		? `wof:${placeTarget.wofID}`
		: placeTarget?.wikidataID
			? `wd:${placeTarget.wikidataID}`
			: placeTarget?.underseaID
				? `undersea:${placeTarget.underseaID}`
				: ""

	return id ? `${text}\u0000${id}` : text
}

/**
 * Renders the search and result panels, map control rail and side sheets over the map.
 *
 * On narrow screens, users can drag the search panel between bottom-drawer detents.
 */
export function GeocoderControls({
	runtime,
	geocode,
	autocomplete,
	compare,
	panels,
	presets,
	placeholder,
	map = null,
	query = null,
	target = null,
	onSubmitQuery,
	onSelectVersion,
	onCleanChromeChange,
	developer = false,
}: GeocoderControlsProps): ReactNode {
	const versions = runtime.availableVersions ?? []
	const extraPanels = panels.extraPanels ?? NO_EXTRA_PANELS
	const { busy, result, selectedCandidate } = geocode
	const loading = runtime.loading
	const errorMessage = geocode.parseError ?? runtime.errorMessage ?? null

	const sideSheetID = useId()
	const searchInputRef = useRef<HTMLInputElement>(null)
	const returnFocus = useReturnFocus()
	const announce = useAnnounce()

	// Only one side sheet is open at a time, because two would stack on the same edge.
	const [activeSheet, setActiveSheet] = useState<ActiveSheet>(developer ? { kind: "builtin", name: "developer" } : null)

	// Screenshot mode owns the bottom card slot and suppresses map-click pins while open.
	const [screenshotActive, setScreenshotActive] = useState(false)
	const [cleanChrome, setCleanChrome] = useState(false)

	// This flag hides the result panel until the next query resets it.
	const [resultDismissed, setResultDismissed] = useState(false)

	const dismissResult = useCallback(() => setResultDismissed(true), [])

	const showSheet = Boolean(busy || result || errorMessage) && !resultDismissed
	const drawer = useBottomDrawer({ map, showSheet, onDismissResult: dismissResult })

	const closeSheet = useCallback(
		(options?: { readonly restoreFocus?: boolean }) => {
			setActiveSheet(null)

			if (options?.restoreFocus) {
				returnFocus.restoreTrigger()
			} else {
				returnFocus.clearTrigger()
			}
		},
		[returnFocus]
	)

	const closeSheetWithFocus = useCallback(() => {
		closeSheet({ restoreFocus: true })
		announce("Closed panel")
	}, [closeSheet, announce])

	const toggleBuiltinSheet = useCallback(
		(name: BuiltinSheet) => {
			setScreenshotActive(false)
			setCleanChrome(false)

			setActiveSheet((current) => {
				if (current?.kind === "builtin" && current.name === name) {
					returnFocus.clearTrigger()
					announce(`Closed ${BUILTIN_SHEET_LABELS[name]}`)

					return null
				}

				returnFocus.rememberTrigger(`builtin:${name}`)
				announce(`Opened ${BUILTIN_SHEET_LABELS[name]}`)

				return { kind: "builtin", name }
			})
		},
		[returnFocus, announce]
	)

	const toggleExtraSheet = useCallback(
		(id: string) => {
			const entry = extraPanels.find((panel) => panel.id === id)
			const title = entry?.title ?? entry?.label ?? id

			setScreenshotActive(false)
			setCleanChrome(false)

			setActiveSheet((current) => {
				if (current?.kind === "extra" && current.id === id) {
					returnFocus.clearTrigger()
					announce(`Closed ${title}`)

					return null
				}

				returnFocus.rememberTrigger(`extra:${id}`)
				announce(`Opened ${title}`)

				return { kind: "extra", id }
			})
		},
		[extraPanels, returnFocus, announce]
	)

	const closeScreenshot = useCallback(() => {
		setScreenshotActive(false)
		setCleanChrome(false)
		announce("Closed screenshot mode")
	}, [announce])

	useEffect(() => {
		onCleanChromeChange?.(screenshotActive && cleanChrome)

		return () => onCleanChromeChange?.(false)
	}, [screenshotActive, cleanChrome, onCleanChromeChange])

	const lastSubmitted = useRef<string | null>(null)

	const runQuery = useCallback(
		(text: string, placeTarget?: PlaceTarget | null) => {
			setResultDismissed(false)
			drawer.resetHeight()
			lastSubmitted.current = submissionKey(text, placeTarget)
			onSubmitQuery?.(text, placeTarget ?? null)
			void geocode.submit(text, placeTarget ?? null)
		},
		[onSubmitQuery, geocode, drawer]
	)

	const clearQuery = useCallback(() => {
		geocode.reset()
		drawer.resetHeight()
		lastSubmitted.current = null
		onSubmitQuery?.("", null)
	}, [onSubmitQuery, geocode, drawer])

	const lastSyncedQueryRef = useRef<string | null>(query)

	useEffect(() => {
		const nextKey = query ? submissionKey(query, target) : null
		const hadURLQuery = lastSyncedQueryRef.current != null

		lastSyncedQueryRef.current = query

		if (nextKey === lastSubmitted.current) return

		if (!query) {
			if (!hadURLQuery || lastSubmitted.current === null) return

			lastSubmitted.current = null
			geocode.setText("")
			geocode.reset()

			return
		}

		if (!runtime.ready) return

		lastSubmitted.current = nextKey
		geocode.setText(query)
		// oxlint-disable-next-line react/set-state-in-effect -- The history is the external system here: a restored entry's result shows again as a submitted one would.
		setResultDismissed(false)
		void geocode.submit(query, target)
	}, [query, target, runtime.ready, geocode])

	const [pick, setPick] = useState<MapPick | null>(null)

	const closeCard = useCallback(() => {
		setPick(null)
		geocode.pin(null)
	}, [geocode])

	const toggleScreenshot = useCallback(() => {
		setScreenshotActive((current) => {
			if (current) {
				setCleanChrome(false)
				announce("Closed screenshot mode")

				return false
			}

			closeSheet({ restoreFocus: false })
			setPick(null)
			geocode.pin(null)
			announce("Opened screenshot mode")

			return true
		})
	}, [geocode, closeSheet, announce])

	const onMapPick = useCallback(
		(picked: MapPick) => {
			if (pick != null || geocode.pinned != null) {
				closeCard()

				return
			}

			const [lon, lat] = picked.lngLat

			geocode.pin({
				id: 0,
				name: pickQuery(picked),
				placetype: picked.placetype ?? "point",
				lat,
				lon,
				score: null,
				bbox: null,
				tier: null,
				uncertaintyM: null,
			})

			setPick(picked)
		},
		[geocode, pick, closeCard]
	)

	const handleResultOrCardEscape = useCallback(() => {
		if (screenshotActive) {
			closeScreenshot()

			return
		}

		setResultDismissed(true)
		closeCard()
	}, [screenshotActive, closeScreenshot, closeCard])

	useEscapeLayer(
		EscapePriority.ResultOrCard,
		Boolean(!activeSheet && (screenshotActive || pick || showSheet)),
		handleResultOrCardEscape
	)

	const hasLayers = Boolean(panels.layers)
	const hasScreenshot = Boolean(panels.screenshot)

	const focusSearch = useCallback(() => {
		const input = searchInputRef.current

		if (!input) return

		input.focus()
		input.select()
	}, [])

	const resetNorth = useCallback(() => {
		map?.easeTo({ bearing: 0, pitch: 0 })
		announce("Camera reset to north")
	}, [map, announce])

	const shortcutBindings = useMemo<readonly ShortcutBinding[]>(
		() => [
			{
				id: "focus-search",
				key: "/",
				displayKey: "/",
				description: "Focus address search",
				group: "Search & Help",
				preventDefault: true,
				handler: focusSearch,
			},
			{
				id: "toggle-shortcuts",
				key: "?",
				displayKey: "?",
				description: "Show keyboard shortcuts",
				group: "Search & Help",
				handler: () => toggleBuiltinSheet("shortcuts"),
			},
			{
				id: "reset-north",
				key: "n",
				displayKey: "N",
				description: "Reset north and tilt",
				group: "Navigation",
				handler: resetNorth,
			},
			...(hasLayers
				? [
						{
							id: "toggle-layers",
							key: "l",
							displayKey: "L",
							description: "Map layers",
							group: "Panels" as const,
							handler: () => toggleBuiltinSheet("layers"),
						},
					]
				: []),
			...(hasScreenshot
				? [
						{
							id: "toggle-screenshot",
							key: "s",
							displayKey: "S",
							description: "Screenshot mode",
							group: "Panels" as const,
							handler: toggleScreenshot,
						},
					]
				: []),
			...extraPanels
				.filter((entry): entry is MapPanelEntry & { readonly shortcut: string } => Boolean(entry.shortcut))
				.map((entry) => ({
					id: `panel:${entry.id}`,
					key: entry.shortcut,
					displayKey: entry.shortcut.toUpperCase(),
					description: entry.shortcutDescription ?? entry.title ?? entry.label,
					group: "Panels" as const,
					handler: () => toggleExtraSheet(entry.id),
				})),
		],
		[
			focusSearch,
			resetNorth,
			hasLayers,
			hasScreenshot,
			extraPanels,
			toggleBuiltinSheet,
			toggleExtraSheet,
			toggleScreenshot,
		]
	)

	useKeymap(shortcutBindings)

	useMapPick(screenshotActive ? null : map, onMapPick)

	const searchFromMap = useCallback(
		(text: string, picked?: MapPick) => {
			setPick(null)
			geocode.setText(text)
			geocode.reset()

			const placeTarget: PlaceTarget | null =
				picked && picked.kind !== "ground"
					? {
							name: picked.name,
							placetype: picked.placetype,
							lngLat: picked.lngLat,
							wofID: picked.wofID ?? null,
							wikidataID: picked.wikidataID ?? null,
							underseaID: picked.underseaID ?? null,
							bbox: picked.bbox ?? null,
						}
					: null

			runQuery(text, placeTarget)
		},
		[geocode, runQuery]
	)

	const openTarget = useCallback(
		(placeTarget: PlaceTarget) => {
			const text =
				placeTarget.name ?? (placeTarget.lngLat ? coordinatePairText(placeTarget.lngLat[1], placeTarget.lngLat[0]) : "")

			if (!text) return

			setPick(null)
			geocode.setText(text)
			geocode.reset()
			runQuery(text, placeTarget)
		},
		[geocode, runQuery]
	)

	const selectExample = useCallback(
		(value: string) => {
			closeSheet({ restoreFocus: false })
			geocode.setText(value)
			geocode.reset()
			runQuery(value)
		},
		[closeSheet, geocode, runQuery]
	)

	const contextMenu = useMapContextMenu(map)
	const menuPoint = contextMenu.point

	const searchMenuPoint = useCallback(() => {
		if (!menuPoint) return

		const [lon, lat] = menuPoint.lngLat

		contextMenu.close()
		searchFromMap(coordinatePairText(lat, lon))
	}, [menuPoint, contextMenu, searchFromMap])

	const chips = presets.map((preset) => ({ label: preset.label, value: preset.value }))
	const resultMatchesInput = Boolean(showSheet && result && !busy && geocode.text.trim() === result.input.trim())
	const showSuggestions = !resultMatchesInput || (result != null && isLowConfidenceResult(result, selectedCandidate))
	const suggestionCaption = resultMatchesInput ? "Did you mean:" : "Suggestions:"

	const bundleLoading = Boolean(loading && !runtime.ready && !runtime.errorMessage)
	const steps = loading?.stepLabels.length ?? 0
	const stepFraction = steps ? Math.max(0, loading?.stepIndex ?? 0) / steps : null
	const byteFraction = loading?.byteFraction

	const fraction =
		typeof byteFraction === "number" && steps ? (byteFraction * 1) / steps : (byteFraction ?? stepFraction)

	return (
		<>
			<a className="mw-skip-link" href="#mw-map-controls">
				Skip to map controls
			</a>

			<MapProgressBar active={bundleLoading} fraction={fraction} label="Loading the geocoder" />

			<section
				className="mw-map-panel"
				aria-label="Search and results"
				ref={drawer.sheetRef}
				onPointerDown={drawer.onPanelPointerDown}
				onPointerMove={drawer.onPanelPointerMove}
				onPointerUp={drawer.onPanelPointerUp}
				onPointerCancel={drawer.onPanelPointerUp}
				{...(drawer.sheetHeight === null ? {} : { style: { maxHeight: `${Math.round(drawer.sheetHeight)}px` } })}
			>
				<div className="mw-map-panel__header" onPointerDown={drawer.onHeaderPointerDown}>
					{showSheet ? (
						<div className="mw-map-panel__grip">
							<button
								type="button"
								className="mw-map-sheet__handle"
								aria-label="Resize the panel"
								aria-expanded={drawer.atLargeDetent}
								onClick={(event) => {
									if (event.detail !== 0) return

									drawer.toggleDetent()
								}}
							/>
						</div>
					) : null}

					<div className="mw-map-panel__search-row">
						<form
							className="mw-map-panel__search"
							onSubmit={(event) => {
								event.preventDefault()
								runQuery(geocode.text)
							}}
						>
							<MapSearchBar label="Search addresses" leading={<SearchGlyph />} busy={busy}>
								<input
									ref={searchInputRef}
									id="mw-pipeline-input"
									type="search"
									aria-label="Address"
									value={geocode.text}
									onChange={(event) => {
										const text = event.target.value

										geocode.setText(text)

										if (text === "") {
											clearQuery()
										}
									}}
									onFocus={(event) => {
										if (placeholder && event.currentTarget.value === placeholder) {
											event.currentTarget.select()
										}
									}}
									disabled={!runtime.ready}
									placeholder={placeholder}
									spellCheck={false}
									onKeyDown={autocomplete.onInputKeyDown}
									{...autocomplete.inputProps}
								/>
							</MapSearchBar>
						</form>

						{panels.searchAction}
					</div>
				</div>

				<div className="mw-map-panel__body" ref={drawer.bodyRef}>
					{showSuggestions ? (
						<PlaceAutocomplete
							suggestions={autocomplete.suggestions}
							activeIndex={autocomplete.activeIndex}
							onPick={autocomplete.pick}
							onHover={autocomplete.setActiveIndex}
							listboxID={autocomplete.listboxID}
							optionID={autocomplete.optionID}
							caption={suggestionCaption}
						/>
					) : null}

					{panels.bias}

					{showSheet ? (
						<div className="mw-map-panel__result">
							{errorMessage ? (
								<div className="mw-load-error">
									<p className="mw-error">{errorMessage}</p>
									{runtime.errorMessage && runtime.retryLoad ? (
										<button type="button" className="mw-load-error__retry" onClick={runtime.retryLoad}>
											Retry
										</button>
									) : null}
								</div>
							) : null}

							{runtime.errorMessage && loading?.ledger ? <LoadLedgerList ledger={loading.ledger} open /> : null}

							{panels.aboveResult ? panels.aboveResult({ result }) : null}

							{busy ? (
								<div className="mw-result">
									<LoadingIndicator mode="staged" steps={runtime.parseStageLabels} activeStep={geocode.parseStage} />
								</div>
							) : result ? (
								panels.result ? (
									<ResultSlot
										render={panels.result}
										result={result}
										selectedCandidate={selectedCandidate}
										selectedCandidateIndex={geocode.selectedCandidateIndex}
										onSelectCandidate={geocode.selectCandidate}
										openTarget={openTarget}
									/>
								) : (
									<ResultPanel
										result={result}
										selectedCandidate={selectedCandidate}
										selectedCandidateIndex={geocode.selectedCandidateIndex}
										onSelectCandidate={geocode.selectCandidate}
										onOpenTarget={openTarget}
										extras={panels.extras}
										failure={panels.failure}
									/>
								)
							) : null}

							{panels.compare
								? panels.compare({ result, compareMode: compare.compareMode, compareVersion: compare.compareVersion })
								: null}

							{panels.permalink ? <div className="mw-map-sheet__actions">{panels.permalink(geocode.text)}</div> : null}
						</div>
					) : null}
				</div>
			</section>

			<GeocoderControlRail
				map={map}
				activeSheet={activeSheet}
				sideSheetID={sideSheetID}
				drawerRaised={drawer.drawerRaised}
				hasExamples={chips.length > 0}
				hasLayers={hasLayers}
				hasScreenshot={hasScreenshot}
				screenshotActive={screenshotActive}
				extraPanels={extraPanels}
				locationControl={panels.locationControl}
				buttonRef={returnFocus.buttonRef}
				onToggleBuiltin={toggleBuiltinSheet}
				onToggleExtra={toggleExtraSheet}
				onToggleScreenshot={toggleScreenshot}
			/>

			<GeocoderSideSheet
				sideSheetID={sideSheetID}
				activeSheet={activeSheet}
				map={map}
				runtime={runtime}
				panels={panels}
				extraPanels={extraPanels}
				shortcutBindings={shortcutBindings}
				chips={chips}
				currentQueryText={geocode.text}
				busy={busy}
				versions={versions}
				compare={compare}
				onSelectVersion={onSelectVersion}
				onSelectExample={selectExample}
				onClose={closeSheetWithFocus}
			/>

			{screenshotActive && panels.screenshot ? (
				<ScreenshotSlot
					render={panels.screenshot}
					map={map}
					cleanChrome={cleanChrome}
					onCleanChromeChange={setCleanChrome}
					onClose={closeScreenshot}
				/>
			) : pick ? (
				<MapPlaceCard pick={pick} onSearch={searchFromMap} onClose={closeCard} />
			) : null}

			{menuPoint ? (
				<MapContextMenu point={menuPoint} onClose={contextMenu.close}>
					{panels.contextMenu?.(menuPoint)}
					<MapContextMenuAction onSelect={searchMenuPoint}>Search this point</MapContextMenuAction>
				</MapContextMenu>
			) : null}

			{panels.ambient ? (
				<AmbientSlot
					render={panels.ambient}
					map={map}
					idle={!showSheet && !pick && !activeSheet && !menuPoint && !screenshotActive}
					openTarget={openTarget}
				/>
			) : null}

			{panels.footer}
		</>
	)
}
