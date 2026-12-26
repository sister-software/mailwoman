// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Bottom-drawer detent drag, overscroll promotion, and map-move collapse for narrow viewports.
 */

import type React from "react"
import { type RefObject, useCallback, useEffect, useRef, useState } from "react"
import type { MapInstance } from "react-map-gl/maplibre"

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
 * Options for {@link useBottomDrawer}.
 */
export interface UseBottomDrawerOptions {
	readonly map: MapInstance | null
	readonly showSheet: boolean
	readonly onDismissResult: () => void
}

/**
 * Return value of {@link useBottomDrawer}.
 */
export interface UseBottomDrawer {
	readonly sheetRef: RefObject<HTMLElement | null>
	readonly bodyRef: RefObject<HTMLDivElement | null>
	readonly sheetHeight: number | null
	readonly atLargeDetent: boolean
	readonly drawerRaised: boolean
	readonly resetHeight: () => void
	readonly toggleDetent: () => void
	readonly onHeaderPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
	readonly onPanelPointerDown: (event: React.PointerEvent<HTMLElement>) => void
	readonly onPanelPointerMove: (event: React.PointerEvent<HTMLElement>) => void
	readonly onPanelPointerUp: () => void
}

function isDrawerLayout(): boolean {
	return Boolean(globalThis.window && globalThis.matchMedia(DRAWER_LAYOUT).matches)
}

/**
 * Manages mobile bottom-drawer detents and gesture dragging for the geocoder search panel.
 */
export function useBottomDrawer({ map, showSheet, onDismissResult }: UseBottomDrawerOptions): UseBottomDrawer {
	const sheetRef = useRef<HTMLElement>(null)
	const bodyRef = useRef<HTMLDivElement>(null)
	const [sheetHeight, setSheetHeight] = useState<number | null>(null)
	const sheetDragRef = useRef<{ startY: number; startHeight: number; moved: boolean } | null>(null)
	const overscrollRef = useRef<{ startY: number; pointerId: number } | null>(null)

	const sheetDetents = useCallback(() => {
		const viewport = window.innerHeight

		return {
			medium: viewport * 0.52,
			large: viewport * 0.88,
			floor: viewport * 0.15,
			dismissBelow: viewport * 0.28,
			collapsedBelow: viewport * 0.2,
		}
	}, [])

	const beginSheetDrag = useCallback((clientY: number, pointerId: number) => {
		const sheet = sheetRef.current

		if (!sheet) return

		sheet.setPointerCapture(pointerId)
		sheetDragRef.current = { startY: clientY, startHeight: sheet.getBoundingClientRect().height, moved: false }
	}, [])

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

			const delta = drag.startY - event.clientY

			if (Math.abs(delta) > DRAG_TRAVEL_PX) {
				drag.moved = true
			}

			const { floor, large } = sheetDetents()

			setSheetHeight(Math.min(large, Math.max(floor, drag.startHeight + delta)))
		},
		[sheetDetents]
	)

	const detentMidpoint = useCallback(() => {
		const { medium, large } = sheetDetents()

		return (medium + large) / 2
	}, [sheetDetents])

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

		if (!drag.moved) {
			toggleDetent()

			return
		}

		if (current < dismissBelow) {
			onDismissResult()
			setSheetHeight(null)

			return
		}

		setSheetHeight(current > midpoint ? large : medium)
	}, [sheetDetents, toggleDetent, onDismissResult])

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

	const resetHeight = useCallback(() => setSheetHeight(null), [])

	// A drawer-breakpoint crossing clears any dragged height that could clip the desktop column.
	useEffect(() => {
		const layout = globalThis.matchMedia(DRAWER_LAYOUT)
		const onChange = () => setSheetHeight(null)

		layout.addEventListener("change", onChange)

		return () => layout.removeEventListener("change", onChange)
	}, [])

	// A user pan, zoom, or rotate shrinks the drawer to its floor detent without dismissing the result.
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

	const atLargeDetent = sheetHeight !== null && sheetHeight > detentMidpoint()

	const drawerRaised = Boolean(
		showSheet && (sheetHeight === null || (globalThis.window && sheetHeight > sheetDetents().collapsedBelow))
	)

	return {
		sheetRef,
		bodyRef,
		sheetHeight,
		atLargeDetent,
		drawerRaised,
		resetHeight,
		toggleDetent,
		onHeaderPointerDown,
		onPanelPointerDown,
		onPanelPointerMove,
		onPanelPointerUp,
	}
}
