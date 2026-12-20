// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * State machine and segment helpers driving the homepage hero sequence.
 *
 * Each cycle frames a country with its outline, types the address, glides parsed spans apart,
 * dives straight through containing places, outlines the building footprint, and scales up its label.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { TourStops, type TourSpan, type TourStop } from "./tour.ts"

/**
 * Ordered playback phases for each stop in the homepage hero demo.
 */
export const HERO_DEMO_PHASES = ["country", "typing", "parsed", "place", "zooming", "resolved"] as const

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

const TARGET_TYPING_DURATION_MS = 1350
const MIN_CHAR_STEP_MS = 28
const MAX_CHAR_STEP_MS = 55
const INITIAL_COUNTRY_BEAT_MS = 900
const NEXT_COUNTRY_SETTLE_BEAT_MS = 850
const MOBILE_COUNTRY_BEAT_MS = 550
const POST_TYPE_BEAT_MS = 240
const PARSED_HOLD_MS = 1500
const PLACE_SETTLE_BEAT_MS = 850
const MOBILE_PLACE_BEAT_MS = 700
const MOBILE_LOCATING_MS = 450
const FOOTPRINT_TO_LABEL_DELAY_MS = 400
const RESOLVED_HOLD_MS = 2900
const MAP_READY_FALLBACK_MS = 3500
const CAMERA_FLIGHT_FALLBACK_MS = 4500

/**
 * Computes the per-character typing interval so both short CJK and long Latin addresses stay well-paced.
 */
export function typingStepDurationMs(charCount: number): number {
	if (charCount <= 0) return MAX_CHAR_STEP_MS

	return Math.max(MIN_CHAR_STEP_MS, Math.min(MAX_CHAR_STEP_MS, Math.round(TARGET_TYPING_DURATION_MS / charCount)))
}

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
	 * Whether the current camera leg has settled so outlines can fade in.
	 */
	cameraSettled: boolean
	/**
	 * Whether the target venue label should scale up after the building footprint outline finishes.
	 */
	venueLabelVisible: boolean
	typedCount: number
	typedText: string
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
 * Drives the hero demo through country outline, typing, FLIP parsing, place dives, and resolution.
 *
 * Runs with the map on desktop and continues typing, parsing, and place steps on mobile.
 * Freezes on the completed initial stop when `reducedMotion` is set.
 */
export function useHeroDemoSequence({
	defaultIndex,
	showMap,
	mapReady,
	reducedMotion,
}: HeroDemoSequenceOptions): HeroDemoSequenceState {
	const [index, setIndex] = useState(defaultIndex)
	const [phase, setPhase] = useState<HeroDemoPhase>(() => (reducedMotion ? "resolved" : "country"))
	const [placeIndex, setPlaceIndex] = useState(-1)
	const [typedCount, setTypedCount] = useState(0)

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
	const chars = useMemo(() => Array.from(stop.query), [stop.query])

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
		if (!showMap || mapReady || reducedMotion) return

		const timer = globalThis.setTimeout(() => setMapWaitExpired(true), MAP_READY_FALLBACK_MS)

		return () => globalThis.clearTimeout(timer)
	}, [showMap, mapReady, reducedMotion])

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

	// Scale up the target venue label only after the building footprint outline finishes fading in.
	useEffect(() => {
		if (reducedMotion || phase !== "resolved") return

		const timer = globalThis.setTimeout(() => setVenueLabelKey(currentKey), FOOTPRINT_TO_LABEL_DELAY_MS)

		return () => globalThis.clearTimeout(timer)
	}, [currentKey, phase, reducedMotion])

	useEffect(() => {
		if (reducedMotion || !documentVisible) return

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
				setTypedCount(0)
				setPhase("typing")
			}, beatMs)

			return () => globalThis.clearTimeout(timer)
		}

		if (phase === "typing") {
			if (typedCount < chars.length) {
				const stepMs = typingStepDurationMs(chars.length)
				const timer = globalThis.setTimeout(() => setTypedCount((count) => count + 1), stepMs)

				return () => globalThis.clearTimeout(timer)
			}

			const timer = globalThis.setTimeout(() => setPhase("parsed"), POST_TYPE_BEAT_MS)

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
			setTypedCount(0)
			setPlaceIndex(-1)
			setVenueLabelKey(null)
			setPhase("country")
		}, RESOLVED_HOLD_MS)

		return () => globalThis.clearTimeout(timer)
	}, [
		canStartDesktop,
		chars.length,
		currentKey,
		documentVisible,
		isCameraSettled,
		mapActive,
		phase,
		placeIndex,
		reducedMotion,
		showMap,
		stop.places.length,
		typedCount,
	])

	const effectivePhase: HeroDemoPhase = reducedMotion ? "resolved" : phase
	const effectiveTypedCount = effectivePhase === "country" ? 0 : effectivePhase === "typing" ? typedCount : chars.length

	const typedText = chars.slice(0, effectiveTypedCount).join("")
	const venueLabelVisible = reducedMotion || (effectivePhase === "resolved" && venueLabelKey === currentKey)

	return {
		index: activeIndex,
		stop,
		phase: effectivePhase,
		placeIndex: effectivePhase === "place" ? placeIndex : -1,
		cameraSettled: isCameraSettled,
		venueLabelVisible,
		typedCount: effectiveTypedCount,
		typedText,
		onCameraSettled,
	}
}
