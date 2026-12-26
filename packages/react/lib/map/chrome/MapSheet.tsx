// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Side panel over the map with a focusable heading, close button, and priority `Escape` dismissal.
 */

import { type ReactNode, type Ref, useEffect, useId, useRef } from "react"

import { cx } from "#common/cx"
import { EscapePriority, useEscapeLayer } from "#map/keyboard/escape"

export interface SheetCloseProps {
	/**
	 * What's being closed, for the accessible name: "Close the result", "Close About".
	 */
	label: string
	onClose: () => void
	className?: string
	ref?: Ref<HTMLButtonElement>
}

/**
 * Accessible button for dismissing a sheet.
 */
export function SheetClose({ label, onClose, className, ref }: SheetCloseProps): ReactNode {
	return (
		<button
			ref={ref}
			type="button"
			className={cx("mw-map-sheet__close", className)}
			aria-label={label}
			onClick={onClose}
		>
			<span aria-hidden="true">×</span>
		</button>
	)
}

export interface MapSheetProps {
	/**
	 * Optional DOM `id` targeted by a rail button's `aria-controls`.
	 */
	id?: string
	/**
	 * The sheet's heading.
	 * It also supplies the accessible name via `aria-labelledby`.
	 */
	title: string
	/**
	 * Dismiss the sheet.
	 */
	onClose: () => void
	/**
	 * Moves keyboard focus to the sheet heading on mount.
	 *
	 * @defaultValue `true`
	 */
	autoFocus?: boolean
	children: ReactNode
	className?: string
}

export function MapSheet({ id, title, onClose, autoFocus = true, children, className }: MapSheetProps): ReactNode {
	const headingID = useId()
	const headingRef = useRef<HTMLHeadingElement>(null)

	useEscapeLayer(EscapePriority.Sheet, true, onClose)

	useEffect(() => {
		if (!autoFocus) return

		headingRef.current?.focus({ preventScroll: true })
	}, [autoFocus, title])

	return (
		<aside id={id} className={cx("mw-map-sheet mw-map-sheet--side", className)} aria-labelledby={headingID}>
			<div className="mw-map-sheet__header">
				<h2 id={headingID} ref={headingRef} tabIndex={-1} className="mw-map-sheet__title">
					{title}
				</h2>

				<SheetClose label={`Close ${title}`} onClose={onClose} />
			</div>

			<div className="mw-map-sheet__body">{children}</div>
		</aside>
	)
}
