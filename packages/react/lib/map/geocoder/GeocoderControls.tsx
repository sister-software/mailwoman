// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import { coordinatePairText } from "@mailwoman/spatial/point/text"
import type React from "react"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import type { MapInstance } from "react-map-gl/maplibre"

import { cx } from "#common/cx"
import { useMapBearing } from "#map/camera/useMapBearing"
import type { UseCompareState } from "#map/geocoder/useCompareState"
import type { UseGeocode } from "#map/geocoder/useGeocode"
import type { UsePlaceAutocomplete } from "#map/geocoder/usePlaceAutocomplete"
import { type MapPick, useMapPick } from "#map/pick/useMapPick"
import type { AmbientContext, GeocoderPanels, GeocoderRuntime, PlaceTarget, ScreenshotContext } from "#map/types"

import { LoadingIndicator } from "../../common/LoadingIndicator.tsx"
import type { Preset } from "../../common/PresetChips.tsx"
import { DebugInfo } from "../chrome/DebugInfo.tsx"
import { LoadLedgerList } from "../chrome/LoadLedgerList.tsx"
import { MapCompass } from "../chrome/MapCompass.tsx"
import { MapControlButton, MapControlGroup, MapControlStack } from "../chrome/MapControlStack.tsx"
import { MapProgressBar } from "../chrome/MapProgressBar.tsx"
import { MapSearchBar, SearchGlyph } from "../chrome/MapSearchBar.tsx"
import { MapSheet } from "../chrome/MapSheet.tsx"
import { MapContextMenu, MapContextMenuAction, useMapContextMenu } from "../pick/MapContextMenu.tsx"
import { MapPlaceCard, pickQuery } from "../pick/MapPlaceCard.tsx"
import { CompareToggle } from "./CompareToggle.tsx"
import { PlaceAutocomplete } from "./PlaceAutocomplete.tsx"
import { ResultPanel } from "./ResultPanel.tsx"
import { VersionPicker } from "./VersionPicker.tsx"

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

type SheetName = "about" | "examples" | "layers" | "developer" | null

/**
 * The media query for the bottom-drawer layout.
 * It must match the breakpoint in `styles.css`.
 */
const DRAWER_LAYOUT = "(max-width: 600px)"

/**
 * The pointer travel, in px, that turns a press on the header into a drag instead of a tap.
 */
const DRAG_TRAVEL_PX = 3

/**
 * The downward travel, in px, that turns a pull at the top of the panel's scroll into a drawer drag.
 */
const OVERSCROLL_PROMOTE_PX = 8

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
	const { busy, result, selectedCandidate } = geocode
	const loading = runtime.loading
	const errorMessage = geocode.parseError ?? runtime.errorMessage ?? null

	// Only one side sheet is open at a time, because two would stack on the same edge.
	const [openSheet, setOpenSheet] = useState<SheetName>(developer ? "developer" : null)

	// Screenshot mode owns the bottom card slot and suppresses map-click pins while open.
	const [screenshotActive, setScreenshotActive] = useState(false)
	const [cleanChrome, setCleanChrome] = useState(false)

	// This flag hides the result panel until the next query resets it.
	const [resultDismissed, setResultDismissed] = useState(false)

	// The drawer height is in px.
	// A `null` height leaves the size to the stylesheet.
	const sheetRef = useRef<HTMLElement>(null)
	const bodyRef = useRef<HTMLDivElement>(null)
	const [sheetHeight, setSheetHeight] = useState<number | null>(null)
	const sheetDragRef = useRef<{ startY: number; startHeight: number; moved: boolean } | null>(null)

	// The detents are computed on each call, so a rotated or resized viewport needs no resize listener.
	const sheetDetents = useCallback(() => {
		const viewport = window.innerHeight

		return {
			medium: viewport * 0.52,
			large: viewport * 0.88,
			floor: viewport * 0.15,
			// A drag released below this height dismisses the result.
			dismissBelow: viewport * 0.28,
			// At or below this height, the drawer counts as collapsed.
			// The control rail then returns.
			collapsedBelow: viewport * 0.2,
		}
	}, [])

	// This ref holds a pull that started at the top of the panel's scroll.
	// It becomes a drag after `OVERSCROLL_PROMOTE_PX` of downward travel.
	const overscrollRef = useRef<{ startY: number; pointerId: number } | null>(null)

	// Drag gestures apply only in the drawer layout.
	// The desktop column is sized by its content.
	const isDrawerLayout = () => globalThis.window && globalThis.matchMedia(DRAWER_LAYOUT).matches

	const beginSheetDrag = useCallback((clientY: number, pointerId: number) => {
		const sheet = sheetRef.current

		if (!sheet) return

		sheet.setPointerCapture(pointerId)
		sheetDragRef.current = { startY: clientY, startHeight: sheet.getBoundingClientRect().height, moved: false }
	}, [])

	// The whole header is the grab target, except the search input and header action buttons.
	const onHeaderPointerDown = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			if (!isDrawerLayout()) return

			if (
				event.target instanceof Element &&
				event.target.closest("input, .mw-map-search-action, .mw-map-sheet__close")
			) {
				return
			}

			beginSheetDrag(event.clientY, event.pointerId)
		},
		[beginSheetDrag]
	)

	const onGripPointerMove = useCallback(
		(event: React.PointerEvent<HTMLElement>) => {
			const drag = sheetDragRef.current

			if (!drag) return

			// An upward drag makes the drawer taller, so the delta is inverted against the pointer's y.
			const delta = drag.startY - event.clientY

			if (Math.abs(delta) > DRAG_TRAVEL_PX) {
				drag.moved = true
			}

			const { floor, large } = sheetDetents()

			setSheetHeight(Math.min(large, Math.max(floor, drag.startHeight + delta)))
		},
		[sheetDetents]
	)

	// A tap, keyboard activation of the handle and the handle's `aria-expanded` state
	// all use this midpoint to select the drawer detent.
	const detentMidpoint = useCallback(() => {
		const { medium, large } = sheetDetents()

		return (medium + large) / 2
	}, [sheetDetents])

	const atLargeDetent = () => sheetHeight !== null && sheetHeight > detentMidpoint()

	const toggleDetent = useCallback(() => {
		const { medium, large } = sheetDetents()
		const current = sheetRef.current?.getBoundingClientRect().height ?? medium

		setSheetHeight(current > detentMidpoint() ? medium : large)
	}, [sheetDetents, detentMidpoint])

	const onGripPointerUp = useCallback(() => {
		const drag = sheetDragRef.current

		if (!drag) return

		sheetDragRef.current = null

		const { medium, large, dismissBelow } = sheetDetents()
		const midpoint = (medium + large) / 2
		const current = sheetRef.current?.getBoundingClientRect().height ?? medium

		// A press without travel counts as a tap.
		// It toggles between the two detents.
		if (!drag.moved) {
			toggleDetent()

			return
		}

		if (current < dismissBelow) {
			setResultDismissed(true)
			setSheetHeight(null)

			return
		}

		setSheetHeight(current > midpoint ? large : medium)
	}, [sheetDetents, toggleDetent])

	// A downward pull on a panel scrolled to its top drags the drawer down.
	// This handler only arms the pull; `onPanelPointerMove` promotes it, so taps
	// and upward scrolls are unaffected.
	const onPanelPointerDown = useCallback((event: React.PointerEvent<HTMLElement>) => {
		if (!isDrawerLayout()) return

		if (sheetDragRef.current) return

		const body = bodyRef.current

		if (!sheetRef.current || (body && body.scrollTop > 0)) return

		if (event.target instanceof Element && event.target.closest(".mw-map-panel__header")) return

		overscrollRef.current = { startY: event.clientY, pointerId: event.pointerId }
	}, [])

	const onPanelPointerMove = useCallback(
		(event: React.PointerEvent<HTMLElement>) => {
			if (sheetDragRef.current) {
				onGripPointerMove(event)

				return
			}

			const armed = overscrollRef.current

			if (!armed || armed.pointerId !== event.pointerId) return

			const sheet = sheetRef.current
			const body = bodyRef.current

			if (!sheet) return

			if (body && body.scrollTop > 0) {
				overscrollRef.current = null

				return
			}

			if (event.clientY - armed.startY < OVERSCROLL_PROMOTE_PX) return

			overscrollRef.current = null
			// The drag starts from the pull's origin, so the drawer doesn't jump by the threshold.
			sheetDragRef.current = { startY: armed.startY, startHeight: sheet.getBoundingClientRect().height, moved: true }
			sheet.setPointerCapture(event.pointerId)
			onGripPointerMove(event)
		},
		[onGripPointerMove]
	)

	const onPanelPointerUp = useCallback(() => {
		overscrollRef.current = null
		onGripPointerUp()
	}, [onGripPointerUp])

	const toggleSheet = (name: Exclude<SheetName, null>) => {
		setScreenshotActive(false)
		setCleanChrome(false)
		setOpenSheet((current) => (current === name ? null : name))
	}

	const closeSheet = useCallback(() => setOpenSheet(null), [])

	const closeScreenshot = useCallback(() => {
		setScreenshotActive(false)
		setCleanChrome(false)
	}, [])

	useEffect(() => {
		onCleanChromeChange?.(screenshotActive && cleanChrome)

		return () => onCleanChromeChange?.(false)
	}, [screenshotActive, cleanChrome, onCleanChromeChange])

	// The query and target key submitted last, from the field or from the host's URL, so the
	// URL's query isn't submitted a second time after the host records the submit it heard.
	const lastSubmitted = useRef<string | null>(null)

	const submissionKey = (text: string, placeTarget?: PlaceTarget | null): string => {
		const id = placeTarget?.wofID
			? `wof:${placeTarget.wofID}`
			: placeTarget?.wikidataID
				? `wd:${placeTarget.wikidataID}`
				: placeTarget?.underseaID
					? `undersea:${placeTarget.underseaID}`
					: ""

		return id ? `${text}\u0000${id}` : text
	}

	// Every user-initiated query goes through this function, so `onSubmitQuery` fires from one place.
	const runQuery = useCallback(
		(text: string, placeTarget?: PlaceTarget | null) => {
			// A new query shows the result panel again at its default height.
			setResultDismissed(false)
			setSheetHeight(null)
			lastSubmitted.current = submissionKey(text, placeTarget)
			onSubmitQuery?.(text, placeTarget ?? null)
			void geocode.submit(text, placeTarget ?? null)
		},
		[onSubmitQuery, geocode]
	)

	// An emptied field removes the result and its pin.
	// It also tells the host to drop the query from its URL.
	const clearQuery = useCallback(() => {
		geocode.reset()
		setSheetHeight(null)
		lastSubmitted.current = null
		onSubmitQuery?.("", null)
	}, [onSubmitQuery, geocode])

	// The URL's query waits for `runtime.ready` because the parse pipeline drops
	// a submit made before the model loads.
	// A later value, such as the one the back button restores, fills the field and runs.
	// A URL with no query after one with a query is the entry before the first search.
	// It clears the field and the result.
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
		// This calls `geocode.submit` directly because the query is already in the URL.
		void geocode.submit(query, target)
	}, [query, target, runtime.ready, geocode])

	// A drawer-breakpoint crossing clears any dragged height.
	// The height could clip the desktop column.
	useEffect(() => {
		const layout = globalThis.matchMedia(DRAWER_LAYOUT)
		const onChange = () => setSheetHeight(null)

		layout.addEventListener("change", onChange)

		return () => layout.removeEventListener("change", onChange)
	}, [])

	// A user pan, zoom, or rotate shrinks the drawer to its floor detent without dismissing the result.
	// Programmatic camera moves, such as the fly-to after a query, have no `originalEvent` and are ignored.
	useEffect(() => {
		if (!map) return

		const collapse = (event: { originalEvent?: unknown }) => {
			if (!event.originalEvent) return

			if (!isDrawerLayout()) return

			const { floor } = sheetDetents()

			setSheetHeight((current) => (current !== null && current <= floor ? current : floor))
		}

		map.on("dragstart", collapse)
		map.on("zoomstart", collapse)
		map.on("rotatestart", collapse)

		return () => {
			map.off("dragstart", collapse)
			map.off("zoomstart", collapse)
			map.off("rotatestart", collapse)
		}
	}, [map, sheetDetents])

	// A click on the map opens the place card for what it landed on and pins that point.
	// A second map click while a pin is already placed dismisses that pin instead of moving it.
	// The search field stays untouched until the visitor activates Search in the place card.
	const [pick, setPick] = useState<MapPick | null>(null)

	const closeCard = useCallback(() => {
		setPick(null)
		geocode.pin(null)
	}, [geocode])

	const toggleScreenshot = useCallback(() => {
		setScreenshotActive((current) => {
			if (current) {
				setCleanChrome(false)

				return false
			}

			setOpenSheet(null)
			setPick(null)
			geocode.pin(null)

			return true
		})
	}, [geocode])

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

	// Escape dismisses the result, place card, and screenshot mode only while no side sheet is open.
	// `MapSheet` also listens for Escape on the document, so one keystroke would otherwise close both.
	useEffect(() => {
		if (openSheet) return

		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				if (screenshotActive) {
					closeScreenshot()

					return
				}

				setResultDismissed(true)
				closeCard()
			}
		}

		document.addEventListener("keydown", onKeyDown)

		return () => document.removeEventListener("keydown", onKeyDown)
	}, [openSheet, screenshotActive, closeScreenshot, closeCard])

	useMapPick(screenshotActive ? null : map, onMapPick)

	// A search from a clicked map feature fills the field with its formatted name and passes
	// its structured identity (`wikidataID`, `wofID`, `underseaID`, `lngLat`) beside the text.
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

	// The right-click menu.
	// Its one built-in action searches the point itself.
	// The runtime reads that query as a coordinate pair.
	const contextMenu = useMapContextMenu(map)
	const menuPoint = contextMenu.point

	const searchMenuPoint = useCallback(() => {
		if (!menuPoint) return

		const [lon, lat] = menuPoint.lngLat

		contextMenu.close()
		searchFromMap(coordinatePairText(lat, lon))
	}, [menuPoint, contextMenu, searchFromMap])

	const chips = presets.map((preset) => ({ label: preset.label, value: preset.value }))
	// The model download doesn't open the result panel.
	// The progress bar reports it instead.
	const showSheet = Boolean(busy || result || errorMessage) && !resultDismissed
	const resultMatchesInput = Boolean(showSheet && result && !busy && geocode.text.trim() === result.input.trim())
	const showSuggestions = !resultMatchesInput || (result != null && isLowConfidenceResult(result, selectedCandidate))
	const suggestionCaption = resultMatchesInput ? "Did you mean:" : "Suggestions:"

	// The control rail hides while the drawer is raised above its collapsed height.
	const drawerRaised =
		showSheet && (sheetHeight === null || (globalThis.window && sheetHeight > sheetDetents().collapsedBelow))

	// A failed load is over, so the bar stops and the error takes its place.
	const bundleLoading = Boolean(loading && !runtime.ready && !runtime.errorMessage)
	const steps = loading?.stepLabels.length ?? 0

	// The step index is the step in progress, so the steps before it are complete.
	// The model downloads during the first step.
	// While bytes arrive, the bar follows the byte fraction scaled into the first step's share,
	// so it doesn't move backwards when step progress takes over.
	const stepFraction = steps ? Math.max(0, loading?.stepIndex ?? 0) / steps : null
	const byteFraction = loading?.byteFraction

	const fraction =
		typeof byteFraction === "number" && steps ? (byteFraction * 1) / steps : (byteFraction ?? stepFraction)

	return (
		<>
			<MapProgressBar active={bundleLoading} fraction={fraction} label="Loading the geocoder" />

			{/* One panel holds the search, examples and result. On desktop it is a left column sized to its content.
			    On narrow screens it is a bottom drawer. */}
			<section
				className="mw-map-panel"
				aria-label="Search and results"
				ref={sheetRef}
				onPointerDown={onPanelPointerDown}
				onPointerMove={onPanelPointerMove}
				onPointerUp={onPanelPointerUp}
				onPointerCancel={onPanelPointerUp}
				{...(sheetHeight === null ? {} : { style: { maxHeight: `${Math.round(sheetHeight)}px` } })}
			>
				{/*
				 * The header holds the mobile grab bar and search field.
				 * It stays pinned while the result scrolls.
				 */}
				<div className="mw-map-panel__header" onPointerDown={onHeaderPointerDown}>
					{/* The handle appears only with a result on narrow drawer layouts. */}
					{showSheet ? (
						<div className="mw-map-panel__grip">
							<button
								type="button"
								className="mw-map-sheet__handle"
								aria-label="Resize the panel"
								aria-expanded={atLargeDetent()}
								// The header handles pointer gestures.
								// A click with `detail === 0` comes from the keyboard,
								// so only that toggles the detent here.
								onClick={(event) => {
									if (event.detail !== 0) return

									toggleDetent()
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
							{/*
							 * The search bar has no trailing control because `type="search"`
							 * provides a native clear button.
							 *
							 * An empty field clears the result, its pin and the URL's query,
							 * so that button is the one way to clear a search.
							 */}
							<MapSearchBar label="Search addresses" leading={<SearchGlyph />} busy={busy}>
								<input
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
									// Focus selects the value only while it equals the placeholder, so typing replaces it.
									onFocus={(event) => {
										if (placeholder && event.currentTarget.value === placeholder) {
											event.currentTarget.select()
										}
									}}
									disabled={!runtime.ready}
									placeholder={placeholder}
									// An address is full of proper nouns and codes the browser's dictionary lacks.
									spellCheck={false}
									onKeyDown={autocomplete.onInputKeyDown}
									{...autocomplete.inputProps}
								/>
							</MapSearchBar>
						</form>

						{panels.searchAction}
					</div>
				</div>

				<div className="mw-map-panel__body" ref={bodyRef}>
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

			{/* Every floating control uses this rail to prevent overlap. The compass has its own group because it appears
			    and disappears. The rail hides while the drawer is raised. */}
			<MapControlStack label="Map controls" className={drawerRaised ? "mw-map-control-stack--drawer-open" : undefined}>
				<MapControlGroup>
					<MapControlButton
						label="About this geocoder"
						active={openSheet === "about"}
						onPress={() => toggleSheet("about")}
					>
						<span aria-hidden="true">i</span>
					</MapControlButton>

					{chips.length ? (
						<MapControlButton
							label="Example addresses"
							active={openSheet === "examples"}
							onPress={() => toggleSheet("examples")}
						>
							<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">
								<path
									d="M5 3.5h10a1 1 0 0 1 1 1v12.5l-6-3.4-6 3.4V4.5a1 1 0 0 1 1-1Z"
									fill="none"
									stroke="currentColor"
									strokeWidth="1.6"
									strokeLinejoin="round"
								/>
							</svg>
						</MapControlButton>
					) : null}

					{panels.layers ? (
						<MapControlButton label="Map layers" active={openSheet === "layers"} onPress={() => toggleSheet("layers")}>
							<span aria-hidden="true">≡</span>
						</MapControlButton>
					) : null}

					{panels.screenshot ? (
						<MapControlButton label="Screenshot mode" active={screenshotActive} onPress={toggleScreenshot}>
							<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">
								<path
									d="M3.5 6.5h2.2l1.2-1.8h6.2l1.2 1.8h2.2a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z"
									fill="none"
									stroke="currentColor"
									strokeWidth="1.5"
									strokeLinejoin="round"
								/>
								<circle cx="10" cy="11" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
							</svg>
						</MapControlButton>
					) : null}

					<MapControlButton
						label="Developer controls"
						active={openSheet === "developer"}
						onPress={() => toggleSheet("developer")}
					>
						<span aria-hidden="true">⚙</span>
					</MapControlButton>
				</MapControlGroup>

				{panels.locationControl ? <MapControlGroup>{panels.locationControl}</MapControlGroup> : null}

				<MapControlGroup className="mw-map-control-group--compass">
					<LiveMapCompass map={map} />
				</MapControlGroup>
			</MapControlStack>

			{openSheet === "about" ? (
				<MapSheet title="About" onClose={closeSheet}>
					{panels.header}
				</MapSheet>
			) : null}

			{openSheet === "examples" ? (
				<MapSheet title="Examples" onClose={closeSheet}>
					<div className="mw-map-examples" role="group" aria-label="Example addresses">
						{chips.map((chip) => {
							const value = chip.value ?? chip.label
							const active = value === geocode.text

							return (
								<button
									key={value}
									type="button"
									className={cx("mw-map-example-item", active && "mw-map-example-item--active")}
									aria-pressed={active}
									disabled={!runtime.ready || busy}
									onClick={() => {
										closeSheet()
										geocode.setText(value)
										geocode.reset()
										runQuery(value)
									}}
								>
									<span className="mw-map-example-item__label">{chip.label}</span>
									{chip.value && chip.value !== chip.label ? (
										<span className="mw-map-example-item__value">{chip.value}</span>
									) : null}
								</button>
							)
						})}
					</div>
				</MapSheet>
			) : null}

			{openSheet === "layers" ? (
				<MapSheet title="Layers" onClose={closeSheet}>
					{panels.layers?.({ map })}
				</MapSheet>
			) : null}

			{openSheet === "developer" ? (
				<MapSheet title="Developer" onClose={closeSheet}>
					{panels.releaseInfo ? (
						<div className="mw-map-sheet__row">
							<span className="mw-map-sheet__label">This release</span>
							{panels.releaseInfo}
						</div>
					) : null}

					<div className="mw-map-sheet__row">
						<VersionPicker
							versions={versions}
							selected={runtime.selectedVersion ?? null}
							onSelect={onSelectVersion}
							disabled={busy}
						/>
					</div>

					<div className="mw-map-sheet__row">
						<span className="mw-map-sheet__label">Debug info</span>
						<DebugInfo
							activeBackend={runtime.activeBackend}
							selectedVersion={runtime.selectedVersion}
							ready={runtime.ready}
						/>
					</div>

					<div className="mw-map-sheet__row">
						<CompareToggle
							versions={versions}
							primaryVersion={runtime.selectedVersion ?? null}
							compareMode={compare.compareMode}
							onCompareModeChange={compare.setCompareMode}
							compareVersion={compare.compareVersion}
							onCompareVersionChange={compare.setCompareVersion}
							disabled={busy}
						/>
					</div>

					{panels.developerExtras}
				</MapSheet>
			) : null}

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
					idle={!showSheet && !pick && !openSheet && !menuPoint && !screenshotActive}
					openTarget={openTarget}
				/>
			) : null}

			{panels.footer}
		</>
	)
}

/**
 * Isolates map rotation subscriptions from {@linkcode GeocoderControls}.
 *
 * Map rotation updates then re-render only the compass button.
 */
function LiveMapCompass({ map }: { map: MapInstance | null }): ReactNode {
	const { bearing, resetNorth } = useMapBearing(map)

	return <MapCompass bearing={bearing} onResetNorth={resetNorth} />
}
