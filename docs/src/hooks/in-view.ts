// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { useEffect, useRef, useState, type RefObject } from "react"

export interface ScrollAnimationState {
	/**
	 * Attach to the figure or container whose entry triggers the one-shot animation.
	 */
	ref: RefObject<HTMLDivElement | null>
	/**
	 * True once the element has entered the viewport (or immediately when reduced motion is active).
	 */
	hasEntered: boolean
	/**
	 * True only during the entrance animation window so hover or resize updates do not replay.
	 */
	isAnimating: boolean
}

/**
 * Triggers a one-shot animation when an element scrolls into view and keeps its final state permanently.
 *
 * When `prefers-reduced-motion: reduce` is enabled or `IntersectionObserver` is unavailable,
 * the element renders directly in its final state without animating.
 */
export function useAnimateOnceInView(durationMs = 700): ScrollAnimationState {
	const ref = useRef<HTMLDivElement | null>(null)
	const [hasEntered, setHasEntered] = useState(false)
	const [isAnimating, setIsAnimating] = useState(false)

	useEffect(() => {
		const prefersReduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
		const target = ref.current

		if (prefersReduced || !target || typeof IntersectionObserver === "undefined") {
			setHasEntered(true)
			setIsAnimating(false)

			return
		}

		let timer: ReturnType<typeof globalThis.setTimeout> | undefined

		const trigger = () => {
			setHasEntered(true)
			setIsAnimating(true)
			timer = globalThis.setTimeout(() => setIsAnimating(false), durationMs + 120)
		}

		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					observer.disconnect()
					trigger()
				}
			},
			{ threshold: 0.2 }
		)

		observer.observe(target)

		return () => {
			observer.disconnect()

			if (timer != null) {
				globalThis.clearTimeout(timer)
			}
		}
	}, [durationMs])

	return { ref, hasEntered, isAnimating }
}
