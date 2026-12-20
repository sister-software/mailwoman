// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * State machine and segment helpers driving the homepage hero sequence.
 *
 * Each cycle frames a country, types its address, reveals parsed spans, and zooms to the point.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { TourStops, type TourSpan, type TourStop } from "./tour.ts"

/**
 * Ordered playback phases for each stop in the homepage hero demo.
 */
export const HERO_DEMO_PHASES = ["country", "typing", "parsed", "zooming", "resolved"] as const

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
const INITIAL_COUNTRY_BEAT_MS = 700
const NEXT_COUNTRY_SETTLE_BEAT_MS = 450
const MOBILE_COUNTRY_BEAT_MS = 450
const POST_TYPE_BEAT_MS = 220
const PARSED_HOLD_MS = 1400
const MOBILE_LOCATING_MS = 450
const RESOLVED_HOLD_MS = 2800
const MAP_READY_FALLBACK_MS = 3500
const COUNTRY_FLIGHT_FALLBACK_MS = 4500
const ZOOM_FLIGHT_FALLBACK_MS = 4500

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
	typedText: string
	onCameraSettled: (settledPhase: "country" | "zooming") => void
}

/**
 * Drives the hero demo through country framing, typing, span reveal, rooftop zoom, and hold.
 *
 * Runs with the map on desktop viewports and continues typing, parsing, and resolving coordinates on mobile.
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
	const [typedCount, setTypedCount] = useState(0)
	const [cameraReadyForPhase, setCameraReadyForPhase] = useState(true)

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

	const onCameraSettled = useCallback((settledPhase: "country" | "zooming") => {
		if (settledPhase === "country") {
			setCameraReadyForPhase(true)

			return
		}

		setPhase((current) => (current === "zooming" ? "resolved" : current))
	}, [])

	useEffect(() => {
		if (reducedMotion || !documentVisible) return

		if (phase === "country") {
			if (!canStartDesktop) return

			if (mapActive && !isInitialStopRef.current && !cameraReadyForPhase) {
				const fallback = globalThis.setTimeout(() => setCameraReadyForPhase(true), COUNTRY_FLIGHT_FALLBACK_MS)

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
			const timer = globalThis.setTimeout(() => setPhase("zooming"), PARSED_HOLD_MS)

			return () => globalThis.clearTimeout(timer)
		}

		if (phase === "zooming") {
			const waitMs = mapActive ? ZOOM_FLIGHT_FALLBACK_MS : MOBILE_LOCATING_MS
			const timer = globalThis.setTimeout(() => setPhase("resolved"), waitMs)

			return () => globalThis.clearTimeout(timer)
		}

		// phase === "resolved"
		const timer = globalThis.setTimeout(() => {
			setIndex((current) => (current + 1) % TourStops.length)
			setTypedCount(0)
			setCameraReadyForPhase(!mapActive)
			setPhase("country")
		}, RESOLVED_HOLD_MS)

		return () => globalThis.clearTimeout(timer)
	}, [
		cameraReadyForPhase,
		canStartDesktop,
		chars.length,
		documentVisible,
		mapActive,
		phase,
		reducedMotion,
		showMap,
		typedCount,
	])

	const effectivePhase: HeroDemoPhase = reducedMotion ? "resolved" : phase

	const typedText =
		effectivePhase === "country" ? "" : effectivePhase === "typing" ? chars.slice(0, typedCount).join("") : stop.query

	return {
		index: activeIndex,
		stop,
		phase: effectivePhase,
		typedText,
		onCameraSettled,
	}
}
