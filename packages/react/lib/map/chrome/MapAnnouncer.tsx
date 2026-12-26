// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Dual-slot visually-hidden polite live region for screen reader map announcements.
 *
 * Two alternating `aria-live="polite"` slots ensure identical back-to-back messages
 * (such as pressing `N` twice) always register as a fresh DOM mutation without timers.
 */

import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from "react"

type AnnounceFn = (message: string) => void

const noopAnnounce: AnnounceFn = () => {}

const MapAnnouncerContext = createContext<AnnounceFn>(noopAnnounce)

/**
 * Provides polite live-region announcements to map controls and shortcuts.
 *
 * @public
 */
export function MapAnnouncerProvider({ children }: { readonly children: ReactNode }): ReactNode {
	const [slots, setSlots] = useState<readonly [string, string]>(["", ""])
	const nextSlotRef = useRef<0 | 1>(0)

	const announce = useCallback<AnnounceFn>((message) => {
		const trimmed = message.trim()

		if (!trimmed) return

		const slot = nextSlotRef.current
		nextSlotRef.current = slot === 0 ? 1 : 0
		setSlots(slot === 0 ? [trimmed, ""] : ["", trimmed])
	}, [])

	return (
		<MapAnnouncerContext.Provider value={announce}>
			{children}
			<span className="mw-sr-only" role="status" aria-live="polite" aria-atomic="true">
				{slots[0]}
			</span>
			<span className="mw-sr-only" role="status" aria-live="polite" aria-atomic="true">
				{slots[1]}
			</span>
		</MapAnnouncerContext.Provider>
	)
}

/**
 * Returns the polite live-region `announce(message)` callback from {@link MapAnnouncerProvider}.
 *
 * @public
 */
export function useAnnounce(): AnnounceFn {
	return useContext(MapAnnouncerContext)
}
