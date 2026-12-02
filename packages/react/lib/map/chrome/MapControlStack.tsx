// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Provide accessible map-control buttons arranged in grouped capsules.
 */

import type { ReactNode } from "react"

import { cx } from "#common/cx"

export interface MapControlButtonProps {
	/**
	 * The mark inside the control — an SVG icon or a single glyph.
	 */
	children: ReactNode
	/**
	 * The control's accessible name.
	 *
	 * Required: the visible content is a mark rather than a word.
	 */
	label: string
	title?: string
	onPress: () => void
	/**
	 * Reads as active, for a control that toggles a layer or a mode.
	 */
	active?: boolean
	disabled?: boolean
	className?: string
}

export function MapControlButton({
	children,
	label,
	title = label,
	onPress,
	active,
	disabled,
	className,
}: MapControlButtonProps): ReactNode {
	return (
		<button
			type="button"
			className={cx("mw-map-control", active && "mw-map-control--active", className)}
			aria-label={label}
			aria-pressed={active}
			title={title}
			disabled={disabled}
			onClick={onPress}
		>
			{children}
		</button>
	)
}

export interface MapControlGroupProps {
	children: ReactNode
	className?: string
}

/**
 * One capsule.
 *
 * Put related controls in the same group.
 * Give an unrelated one its own.
 */
export function MapControlGroup({ children, className }: MapControlGroupProps): ReactNode {
	return <div className={cx("mw-map-control-group", className)}>{children}</div>
}

export interface MapControlStackProps {
	/**
	 * Groups, top to bottom.
	 */
	children: ReactNode
	/**
	 * Which edge the column sits against.
	 *
	 * @defaultValue `"right"`
	 */
	side?: "left" | "right"
	className?: string
	/**
	 * Accessible name for the column, e.g. "Map controls".
	 */
	label?: string
}

export function MapControlStack({ children, side = "right", className, label }: MapControlStackProps): ReactNode {
	return (
		<div
			className={cx("mw-map-control-stack", `mw-map-control-stack--${side}`, className)}
			role="group"
			aria-label={label}
		>
			{children}
		</div>
	)
}
