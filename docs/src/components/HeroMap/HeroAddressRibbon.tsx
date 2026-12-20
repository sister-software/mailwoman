// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Annotated address ribbon for the homepage hero demo.
 *
 * Types the address as natural inline text, then runs a FLIP transform so each parsed span glides
 * into position to make room for its confidence underline, vertical leader tick, and tag label.
 */

import { translate } from "@docusaurus/Translate"
import { confidenceTier } from "@mailwoman/react/common/confidence-tiers"
import clsx from "clsx"
import { Fragment, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react"

import { buildRibbonSegments, type HeroDemoPhase, type HeroRibbonSegment } from "./sequence.ts"
import type { TourStop } from "./tour.ts"

import styles from "./HeroAddressRibbon.module.css"

const FLIP_DURATION_MS = 480
const FLIP_EASING = "cubic-bezier(0.22, 1, 0.36, 1)"
const STAGGER_STEP_MS = 40
const STREET_FOCUS_TAGS = new Set(["house_number", "street", "street_prefix", "street_suffix", "block"])

export interface HeroAddressRibbonProps {
	stop: TourStop
	phase: HeroDemoPhase
	placeIndex: number
	typedCount: number
	reducedMotion: boolean
	classes: {
		figure: string
		landmark: string
		landmarkName: string
		coords: string
		address: string
	}
}

interface SlicedSegment {
	readonly segment: HeroRibbonSegment
	readonly key: string
	readonly visibleText: string
	readonly hasCaret: boolean
}

function sliceSegmentsByCodepoints(
	segments: readonly HeroRibbonSegment[],
	typedCount: number,
	showCaret: boolean
): SlicedSegment[] {
	let remaining = typedCount
	const result: SlicedSegment[] = []

	for (let index = 0; index < segments.length; index++) {
		const segment = segments[index]!
		const chars = Array.from(segment.text)
		const take = Math.max(0, Math.min(chars.length, remaining))
		const visibleText = chars.slice(0, take).join("")
		remaining = Math.max(0, remaining - take)

		const key = segment.kind === "span" ? `span-${segment.index}` : `gap-${index}`

		result.push({
			segment,
			key,
			visibleText,
			hasCaret: false,
		})
	}

	if (showCaret) {
		for (let index = result.length - 1; index >= 0; index--) {
			if (result[index]!.visibleText.length) {
				result[index] = { ...result[index]!, hasCaret: true }

				break
			}
		}
	}

	return result
}

function isSpanFocused(tag: string, phase: HeroDemoPhase, activePlaceTag: string | undefined): boolean {
	if (phase === "place" && activePlaceTag) {
		return tag === activePlaceTag
	}

	if (phase === "zooming" || phase === "resolved") {
		return STREET_FOCUS_TAGS.has(tag)
	}

	return false
}

export function HeroAddressRibbon({
	stop,
	phase,
	placeIndex,
	typedCount,
	reducedMotion,
	classes,
}: HeroAddressRibbonProps): ReactNode {
	const segments = useMemo(() => buildRibbonSegments(stop.query, stop.spans), [stop.query, stop.spans])
	const showParsed = phase !== "country" && phase !== "typing"
	const showResolved = phase === "resolved"
	const showCaret = phase === "country" || phase === "typing"
	const [longitude, latitude] = stop.coordinates

	const itemRefs = useRef<Map<string, HTMLElement>>(new Map())
	const snapshotRectsRef = useRef<Map<string, DOMRect>>(new Map())
	const prevShowParsedRef = useRef(showParsed)
	const prevQueryRef = useRef(stop.query)

	// Capture each span's inline position while typing, then run a FLIP glide when labels open room.
	useLayoutEffect(() => {
		const queryChanged = prevQueryRef.current !== stop.query
		const justParsed = !queryChanged && !prevShowParsedRef.current && showParsed

		prevQueryRef.current = stop.query
		prevShowParsedRef.current = showParsed

		if (queryChanged) {
			snapshotRectsRef.current = new Map()
		}

		if (!showParsed) {
			const nextRects = new Map<string, DOMRect>()

			for (const [key, element] of itemRefs.current) {
				nextRects.set(key, element.getBoundingClientRect())
			}

			snapshotRectsRef.current = nextRects

			return
		}

		if (!justParsed || reducedMotion) return

		const before = snapshotRectsRef.current

		for (const [key, element] of itemRefs.current) {
			const first = before.get(key)

			if (!first || typeof element.animate !== "function") continue

			const last = element.getBoundingClientRect()
			const dx = first.left - last.left
			const dy = first.top - last.top

			if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue

			element.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" }], {
				duration: FLIP_DURATION_MS,
				easing: FLIP_EASING,
			})
		}
	}, [showParsed, stop.query, typedCount, reducedMotion])

	const setItemRef = (key: string) => (element: HTMLElement | null) => {
		if (element) {
			itemRefs.current.set(key, element)
		} else {
			itemRefs.current.delete(key)
		}
	}

	const sliced = useMemo(
		() => sliceSegmentsByCodepoints(segments, typedCount, showCaret),
		[segments, typedCount, showCaret]
	)

	const activePlace = placeIndex >= 0 ? stop.places[placeIndex] : undefined

	const breadcrumbNames = useMemo(() => {
		if (phase === "place" && placeIndex >= 0) {
			return [stop.country, ...stop.places.slice(0, placeIndex + 1).map((place) => place.name)]
		}

		if (phase === "zooming") {
			return [stop.country, ...stop.places.map((place) => place.name)]
		}

		return [stop.country]
	}, [phase, placeIndex, stop.country, stop.places])

	const spanCountLabel = translate(
		{ id: "home.hero.spanCount", message: "{count} components" },
		{ count: stop.spans.length }
	)

	const anyTyped = typedCount > 0

	return (
		<figure
			className={clsx(classes.figure, styles.demo)}
			data-phase={phase}
			data-place-index={placeIndex}
			data-landmark={stop.landmark}
		>
			<figcaption className={clsx(classes.landmark, styles.header)}>
				{showResolved ? (
					<span className={styles.place}>
						<span className={clsx(classes.landmarkName, styles.resolvedTitle)}>{stop.landmark}</span>
					</span>
				) : (
					<span className={styles.breadcrumbs}>
						{breadcrumbNames.map((name, idx) => (
							<Fragment key={`${name}-${idx}`}>
								{idx > 0 ? (
									<span className={styles.crumbSep} aria-hidden="true">
										›
									</span>
								) : null}
								<span className={clsx(styles.crumb, idx === breadcrumbNames.length - 1 && styles.crumbActive)}>
									{name}
								</span>
							</Fragment>
						))}
					</span>
				)}

				<span className={clsx(classes.coords, styles.statusSlot)}>
					{showResolved ? (
						<span className={styles.coordsResolved}>
							<span className={styles.pinDot} aria-hidden="true" />
							{latitude.toFixed(4)}, {longitude.toFixed(4)}
						</span>
					) : phase === "parsed" ? (
						<span className={styles.countBadge}>{spanCountLabel}</span>
					) : null}
				</span>
			</figcaption>

			<div
				className={clsx(styles.frame, showParsed && styles.frameParsed)}
				aria-live="off"
				data-testid="hero-address-ribbon"
			>
				<div
					className={clsx(classes.address, styles.track, showParsed ? styles.trackParsed : styles.trackTyping)}
					lang={stop.lang}
					dir="auto"
					title={stop.query}
				>
					{!showParsed && !anyTyped ? <span className={styles.caret} aria-hidden="true" /> : null}
					{sliced.map((item) => {
						if (!showParsed && !item.visibleText.length) return null

						if (item.segment.kind === "gap") {
							return (
								<span
									key={item.key}
									ref={setItemRef(item.key)}
									className={showParsed ? styles.gap : styles.inlinePiece}
								>
									{showParsed ? item.segment.text : item.visibleText}
									{item.hasCaret ? <span className={styles.caret} aria-hidden="true" /> : null}
								</span>
							)
						}

						if (!showParsed) {
							return (
								<span key={item.key} ref={setItemRef(item.key)} className={styles.inlinePiece}>
									{item.visibleText}
									{item.hasCaret ? <span className={styles.caret} aria-hidden="true" /> : null}
								</span>
							)
						}

						const tier = confidenceTier(item.segment.confidence)
						const focused = isSpanFocused(item.segment.tag, phase, activePlace?.spanTag)

						const style = reducedMotion
							? undefined
							: ({ "--hero-stagger": `${item.segment.index * STAGGER_STEP_MS}ms` } as CSSProperties)

						return (
							<span
								key={item.key}
								className={clsx(styles.segment, styles[`tier_${tier}`], focused && styles.segmentFocused)}
								style={style}
								title={`${item.segment.tag} · ${Math.round(item.segment.confidence * 100)}%`}
							>
								<span ref={setItemRef(item.key)} className={styles.segmentText}>
									{item.segment.text}
								</span>
								<span className={styles.tick} aria-hidden="true" />
								<span className={styles.tag}>{item.segment.tag}</span>
							</span>
						)
					})}
				</div>
			</div>
		</figure>
	)
}
