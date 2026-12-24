// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * State machine and segment helpers driving the homepage hero sequence.
 *
 * Each cycle frames a country with its outline and unlabeled address, glides parsed spans apart,
 * morphs the outline through containing places into the building footprint, and scales up its label.
 */

import { useCallback, useEffect, useRef, useState } from "react"

import { TourStops, type TourSpan, type TourStop } from "./tour.ts"

/**
 * Ordered playback phases for each stop in the homepage hero demo.
 */
export const HERO_DEMO_PHASES = ["country", "parsed", "place", "zooming", "resolved"] as const

export type HeroDemoPhase = (typeof HERO_DEMO_PHASES)[number]

/**
 * One contiguous substring of an address rendered by the hero ribbon.
 */
export type HeroRibbonSegment =
	| {
			readonly kind: "gap"
			readonly text: string
	  }
	| {
			readonly kind: "span"
			readonly text: string
			readonly tag: string
			readonly confidence: number
			readonly index: number
	  }

const INITIAL_COUNTRY_BEAT_MS = 1050
const NEXT_COUNTRY_SETTLE_BEAT_MS = 950
const MOBILE_COUNTRY_BEAT_MS = 850
const PARSED_HOLD_MS = 1450
const PLACE_SETTLE_BEAT_MS = 950
const MOBILE_PLACE_BEAT_MS = 750
const MOBILE_LOCATING_MS = 450
const FOOTPRINT_TO_LABEL_DELAY_MS = 380
const RESOLVED_HOLD_MS = 2900
const MAP_READY_FALLBACK_MS = 3500
const CAMERA_FLIGHT_FALLBACK_MS = 4500

/**
 * Splits `query` into alternating untagged gaps and tagged span columns in source order.
 */
export function buildRibbonSegments(query: string, spans: readonly TourSpan[]): HeroRibbonSegment[] {
	if (!query) return []

	const sorted = spans
		.filter((span) => span.start >= 0 && span.end > span.start && span.end <= query.length)
		.toSorted((left, right) => left.start - right.start || left.end - right.end)

	const segments: HeroRibbonSegment[] = []
	let cursor = 0
	let spanIndex = 0

	for (const span of sorted) {
		if (span.start < cursor) continue

		if (span.start > cursor) {
			segments.push({ kind: "gap", text: query.slice(cursor, span.start) })
		}

		segments.push({
			kind: "span",
			text: query.slice(span.start, span.end),
			tag: span.tag,
			confidence: span.confidence,
			index: spanIndex,
		})

		spanIndex += 1
		cursor = span.end
	}

	if (cursor < query.length) {
		segments.push({ kind: "gap", text: query.slice(cursor) })
	}

	return segments
}

export interface HeroDemoSequenceOptions {
	defaultIndex: number
	showMap: boolean
	mapReady: boolean
	reducedMotion: boolean
	/**
	 * Pauses all sequence progression when the hero section is scrolled outside the viewport.
	 */
	paused?: boolean
}

export interface HeroDemoSequenceState {
	index: number
	stop: TourStop
	phase: HeroDemoPhase
	/**
	 * Active index inside `stop.places` during the `"place"` phase, or `-1` otherwise.
	 */
	placeIndex: number
	/**
	 * Whether the current camera leg has settled.
	 */
	cameraSettled: boolean
	/**
	 * Whether the target venue label should scale up after the building footprint settles.
	 */
	venueLabelVisible: boolean
	onCameraSettled: (key: string) => void
}

/**
 * Computes the unique camera key identifying one camera target in the demo sequence.
 */
export function cameraStepKey(stop: TourStop, phase: HeroDemoPhase, placeIndex: number): string {
	if (phase === "place") {
		return `${stop.query}:place:${placeIndex}`
	}

	if (phase === "zooming" || phase === "resolved") {
		return `${stop.query}:rooftop`
	}

	return `${stop.query}:country`
}

/**
 * Drives the hero demo through country outline, FLIP parsing, place dives, and resolution.
 *
 * Pauses completely while `paused` is true or the tab is hidden.
 * Freezes on the completed initial stop when `reducedMotion` is set.
 */
export function useHeroDemoSequence({
	defaultIndex,
	showMap,
	mapReady,
	reducedMotion,
	paused = false,
}: HeroDemoSequenceOptions): HeroDemoSequenceState {
	const [index, setIndex] = useState(defaultIndex)
	const [phase, setPhase] = useState<HeroDemoPhase>(() => (reducedMotion ? "resolved" : "country"))
	const [placeIndex, setPlaceIndex] = useState(-1)

	const [settledKey, setSettledKey] = useState<string>(() =>
		cameraStepKey(TourStops[defaultIndex] ?? TourStops[0], "country", -1)
	)

	const [venueLabelKey, setVenueLabelKey] = useState<string | null>(null)

	const [documentVisible, setDocumentVisible] = useState(() =>
		typeof document === "undefined" ? true : document.visibilityState !== "hidden"
	)

	const [mapWaitExpired, setMapWaitExpired] = useState(false)

	const isInitialStopRef = useRef(true)
	const activeIndex = reducedMotion ? defaultIndex : index
	const stop = TourStops[activeIndex] ?? TourStops[0]

	useEffect(() => {
		if (typeof document === "undefined") return

		const onVisibilityChange = () => {
			setDocumentVisible(document.visibilityState !== "hidden")
		}

		document.addEventListener("visibilitychange", onVisibilityChange)

		return () => document.removeEventListener("visibilitychange", onVisibilityChange)
	}, [])

	// Allow the showcase card to begin even if remote map tiles are blocked or slow.
	useEffect(() => {
		if (!showMap || mapReady || reducedMotion || paused) return

		const timer = globalThis.setTimeout(() => setMapWaitExpired(true), MAP_READY_FALLBACK_MS)

		return () => globalThis.clearTimeout(timer)
	}, [showMap, mapReady, reducedMotion, paused])

	const mapActive = showMap && mapReady
	const canStartDesktop = !showMap || mapReady || mapWaitExpired
	const currentKey = cameraStepKey(stop, phase, placeIndex)
	const isCameraSettled = reducedMotion || !mapActive || settledKey === currentKey

	const onCameraSettled = useCallback((key: string) => {
		setSettledKey(key)

		if (key.endsWith(":rooftop")) {
			setPhase((current) => (current === "zooming" ? "resolved" : current))
		}
	}, [])

	// Scale up the target venue label only after the building footprint settles.
	useEffect(() => {
		if (reducedMotion || paused || !documentVisible || phase !== "resolved") return

		const timer = globalThis.setTimeout(() => setVenueLabelKey(currentKey), FOOTPRINT_TO_LABEL_DELAY_MS)

		return () => globalThis.clearTimeout(timer)
	}, [currentKey, documentVisible, paused, phase, reducedMotion])

	useEffect(() => {
		if (reducedMotion || paused || !documentVisible) return

		if (phase === "country") {
			if (!canStartDesktop) return

			if (mapActive && !isInitialStopRef.current && !isCameraSettled) {
				const fallback = globalThis.setTimeout(() => setSettledKey(currentKey), CAMERA_FLIGHT_FALLBACK_MS)

				return () => globalThis.clearTimeout(fallback)
			}

			const beatMs = !showMap
				? MOBILE_COUNTRY_BEAT_MS
				: isInitialStopRef.current
					? INITIAL_COUNTRY_BEAT_MS
					: NEXT_COUNTRY_SETTLE_BEAT_MS

			const timer = globalThis.setTimeout(() => {
				isInitialStopRef.current = false
				setPhase("parsed")
			}, beatMs)

			return () => globalThis.clearTimeout(timer)
		}

		if (phase === "parsed") {
			const timer = globalThis.setTimeout(() => {
				if (stop.places.length) {
					setPlaceIndex(0)
					setPhase("place")
				} else {
					setPlaceIndex(-1)
					setPhase("zooming")
				}
			}, PARSED_HOLD_MS)

			return () => globalThis.clearTimeout(timer)
		}

		if (phase === "place") {
			if (mapActive && !isCameraSettled) {
				const fallback = globalThis.setTimeout(() => setSettledKey(currentKey), CAMERA_FLIGHT_FALLBACK_MS)

				return () => globalThis.clearTimeout(fallback)
			}

			const holdMs = showMap ? PLACE_SETTLE_BEAT_MS : MOBILE_PLACE_BEAT_MS

			const timer = globalThis.setTimeout(() => {
				if (placeIndex + 1 < stop.places.length) {
					setPlaceIndex(placeIndex + 1)
				} else {
					setPlaceIndex(-1)
					setPhase("zooming")
				}
			}, holdMs)

			return () => globalThis.clearTimeout(timer)
		}

		if (phase === "zooming") {
			const waitMs = mapActive ? CAMERA_FLIGHT_FALLBACK_MS : MOBILE_LOCATING_MS

			const timer = globalThis.setTimeout(() => {
				setSettledKey(currentKey)
				setPhase("resolved")
			}, waitMs)

			return () => globalThis.clearTimeout(timer)
		}

		// phase === "resolved"
		const timer = globalThis.setTimeout(() => {
			setIndex((current) => (current + 1) % TourStops.length)
			setPlaceIndex(-1)
			setVenueLabelKey(null)
			setPhase("country")
		}, RESOLVED_HOLD_MS)

		return () => globalThis.clearTimeout(timer)
	}, [
		canStartDesktop,
		currentKey,
		documentVisible,
		isCameraSettled,
		mapActive,
		paused,
		phase,
		placeIndex,
		reducedMotion,
		showMap,
		stop.places.length,
	])

	const effectivePhase: HeroDemoPhase = reducedMotion ? "resolved" : phase
	const venueLabelVisible = reducedMotion || (effectivePhase === "resolved" && venueLabelKey === currentKey)

	return {
		index: activeIndex,
		stop,
		phase: effectivePhase,
		placeIndex: effectivePhase === "place" ? placeIndex : -1,
		cameraSettled: isCameraSettled,
		venueLabelVisible,
		onCameraSettled,
	}
}
