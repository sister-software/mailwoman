// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Declarative keyboard shortcut matcher, tooltip formatter, and React hook for map chrome.
 */

import { useEffect, useEffectEvent } from "react"

import { type KeyboardEventLike, type KeyboardTargetLike, shouldIgnoreKeyboardTarget } from "#map/canvas/keyboard-pan"

/**
 * Display section grouping shortcuts inside `<ShortcutsSheet>`.
 *
 * @public
 */
export type ShortcutGroup = "Navigation" | "Panels" | "Search & Help"

/**
 * One declarative keyboard shortcut registered with {@link useKeymap}.
 *
 * @public
 */
export interface ShortcutBinding {
	readonly id: string
	readonly key: string
	readonly displayKey: string
	readonly description: string
	readonly group: ShortcutGroup
	readonly shift?: boolean
	/**
	 * Calls `event.preventDefault()` when matched.
	 *
	 * @defaultValue `true`
	 */
	readonly preventDefault?: boolean
	readonly handler: () => void
}

/**
 * Formats a button tooltip with its keyboard shortcut, e.g. `"Solar time (T)"`.
 *
 * @public
 */
export function formatShortcutTitle(label: string, displayKey?: string): string {
	return displayKey ? `${label} (${displayKey})` : label
}

/**
 * Matches shortcuts while ignoring repeats, modifiers, and interactive form targets.
 *
 * @public
 */
export function matchShortcutBinding(
	event: KeyboardEventLike & { readonly repeat?: boolean },
	target: KeyboardTargetLike | null,
	bindings: readonly ShortcutBinding[]
): ShortcutBinding | null {
	if (event.repeat) return null

	if (shouldIgnoreKeyboardTarget(event, target)) return null

	const pressed = event.key.toLowerCase()

	for (const binding of bindings) {
		if (binding.key === "?") {
			if (event.key === "?") return binding

			continue
		}

		const wantsShift = Boolean(binding.shift)

		if (event.shiftKey !== wantsShift) continue

		if (pressed === binding.key.toLowerCase()) {
			return binding
		}
	}

	return null
}

/**
 * Attaches a declarative document `keydown` shortcut listener for active map bindings.
 *
 * @public
 */
export function useKeymap(bindings: readonly ShortcutBinding[], enabled = true): void {
	const dispatch = useEffectEvent((event: KeyboardEvent) => {
		const target = event.target instanceof Element ? event.target : null
		const matched = matchShortcutBinding(event, target, bindings)

		if (!matched) return

		if (matched.preventDefault !== false) {
			event.preventDefault()
		}

		matched.handler()
	})

	useEffect(() => {
		if (!enabled || typeof document === "undefined") return

		const onKeyDown = (event: KeyboardEvent) => dispatch(event)

		document.addEventListener("keydown", onKeyDown)

		return () => document.removeEventListener("keydown", onKeyDown)
	}, [enabled])
}
