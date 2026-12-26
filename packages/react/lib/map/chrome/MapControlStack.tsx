// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Provide accessible map-control buttons arranged in grouped capsules.
 */

import type { ReactNode, Ref } from "react"

import { cx } from "#common/cx"

/**
 * Disclosure attributes for a rail button that opens a side sheet rather than toggling a mode.
 */
export interface MapControlDisclosure {
	readonly expanded: boolean
	readonly controlsID: string
}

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
	/**
	 * Disclosure state for a sheet button (`aria-expanded` and `aria-controls` without `aria-pressed`).
	 */
	disclosure?: MapControlDisclosure
	disabled?: boolean
	className?: string
	ref?: Ref<HTMLButtonElement>
}

export function MapControlButton({
	children,
	label,
	title = label,
	onPress,
	active,
	disclosure,
	disabled,
	className,
	ref,
}: MapControlButtonProps): ReactNode {
	const isActive = disclosure ? disclosure.expanded : Boolean(active)

	return (
		<button
			ref={ref}
			type="button"
			className={cx("mw-map-control", isActive && "mw-map-control--active", className)}
			aria-label={label}
			aria-pressed={disclosure ? undefined : active}
			aria-expanded={disclosure ? disclosure.expanded : undefined}
			aria-controls={disclosure ? disclosure.controlsID : undefined}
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
	id?: string
	className?: string
	/**
	 * Accessible name for the column, e.g. "Map controls".
	 */
	label?: string
}

export function MapControlStack({ children, side = "right", id, className, label }: MapControlStackProps): ReactNode {
	return (
		<div
			id={id}
			className={cx("mw-map-control-stack", `mw-map-control-stack--${side}`, className)}
			role="group"
			aria-label={label}
		>
			{children}
		</div>
	)
}
