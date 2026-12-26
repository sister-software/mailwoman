// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react"

import { cx } from "#common/cx"
import { EscapePriority, useEscapeLayer } from "#map/keyboard/escape"

export interface MapFooterProps {
	/**
	 * The left side: a wordmark, a body name, a line saying what the page does.
	 */
	identity?: ReactNode
	/**
	 * What's loading right now, beside the identity.
	 */
	status?: ReactNode
	/**
	 * The credits, one entry per source, shown in the popover the attribution button opens.
	 */
	attribution?: ReactNode[]
	/**
	 * What the attribution button reads.
	 *
	 * @defaultValue `"Sources"`
	 */
	attributionLabel?: string
	className?: string
}

export function MapFooter({
	identity,
	status,
	attribution,
	attributionLabel = "Sources",
	className,
}: MapFooterProps): ReactNode {
	const [open, setOpen] = useState(false)
	const popoverID = useId()
	const root = useRef<HTMLElement>(null)
	const buttonRef = useRef<HTMLButtonElement>(null)

	const closeWithFocus = useCallback(() => {
		setOpen(false)
		buttonRef.current?.focus({ preventScroll: true })
	}, [])

	useEscapeLayer(EscapePriority.FooterPopover, open, closeWithFocus)

	useEffect(() => {
		if (!open) return

		const onPointerDown = (event: PointerEvent) => {
			if (!root.current?.contains(event.target as Node)) {
				setOpen(false)
			}
		}

		document.addEventListener("pointerdown", onPointerDown)

		return () => {
			document.removeEventListener("pointerdown", onPointerDown)
		}
	}, [open])

	if (!identity && !status && !attribution?.length) return null

	return (
		<footer className={cx("mw-map-footer", className)} ref={root}>
			<div className="mw-map-footer__identity">
				{identity}
				{status ? <span className="mw-map-footer__status">{status}</span> : null}
			</div>

			{attribution?.length ? (
				<div className="mw-map-footer__sources">
					{open ? (
						<div className="mw-map-footer__popover" id={popoverID} role="group" aria-label="Map data sources">
							{attribution.map((entry, index) => (
								// The entries are a fixed, ordered credit list that never reorders, so position is the identity.
								<span key={index} className="mw-map-footer__credit">
									{entry}
								</span>
							))}
						</div>
					) : null}

					<button
						ref={buttonRef}
						type="button"
						className="mw-map-footer__attribution-button"
						aria-expanded={open}
						aria-controls={open ? popoverID : undefined}
						onClick={() => setOpen((value) => !value)}
					>
						{attributionLabel}
					</button>
				</div>
			) : null}
		</footer>
	)
}
