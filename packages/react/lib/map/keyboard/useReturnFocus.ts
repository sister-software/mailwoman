// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Tracks rail trigger button elements via cached React 19 ref callbacks with cleanup
 * so closing a side sheet explicitly restores focus only on intentional dismissal.
 */

import { useCallback, useMemo, useRef } from "react"

/**
 * Return value of {@link useReturnFocus}.
 *
 * @public
 */
export interface ReturnFocusHandle {
	readonly buttonRef: (key: string) => (element: HTMLButtonElement | null) => () => void
	readonly rememberTrigger: (key: string) => void
	readonly clearTrigger: () => void
	readonly restoreTrigger: () => void
}

/**
 * Coordinates explicit focus restoration back to the rail button that opened a side sheet.
 *
 * @public
 */
export function useReturnFocus(): ReturnFocusHandle {
	const buttonsRef = useRef<Map<string, HTMLButtonElement>>(new Map())
	const callbacksRef = useRef<Map<string, (element: HTMLButtonElement | null) => () => void>>(new Map())
	const lastTriggerRef = useRef<string | null>(null)

	const buttonRef = useCallback((key: string) => {
		const cached = callbacksRef.current.get(key)

		if (cached) return cached

		const callback = (element: HTMLButtonElement | null) => {
			if (element) {
				buttonsRef.current.set(key, element)
			}

			return () => {
				if (buttonsRef.current.get(key) === element) {
					buttonsRef.current.delete(key)
				}
			}
		}

		callbacksRef.current.set(key, callback)

		return callback
	}, [])

	const rememberTrigger = useCallback((key: string) => {
		lastTriggerRef.current = key
	}, [])

	const clearTrigger = useCallback(() => {
		lastTriggerRef.current = null
	}, [])

	const restoreTrigger = useCallback(() => {
		const key = lastTriggerRef.current
		lastTriggerRef.current = null

		if (!key) return

		const button = buttonsRef.current.get(key)
		button?.focus({ preventScroll: true })
	}, [])

	return useMemo(
		() => ({ buttonRef, rememberTrigger, clearTrigger, restoreTrigger }),
		[buttonRef, rememberTrigger, clearTrigger, restoreTrigger]
	)
}
