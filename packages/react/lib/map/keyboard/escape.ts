// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Centralized bubble-phase `Escape` dismissal stack for floating map chrome.
 *
 * Uses one bubble-phase listener so synthetic `onKeyDown` handlers run first.
 * Dispatches only to the highest-priority active layer, breaking ties LIFO.
 */

import { createContext, createElement, type ReactNode, useContext, useEffect, useEffectEvent, useState } from "react"

/**
 * Dismissal precedence for map chrome layers.
 * Higher numbers dismiss first.
 *
 * @public
 */
export const EscapePriority = {
	ResultOrCard: 10,
	Sheet: 20,
	FooterPopover: 30,
	ContextMenu: 40,
} as const

/**
 * Valid priority level for {@link useEscapeLayer}.
 *
 * @public
 */
export type EscapePriority = (typeof EscapePriority)[keyof typeof EscapePriority]

interface EscapeEntry {
	readonly id: number
	readonly priority: EscapePriority
	readonly sequence: number
	readonly onEscape: () => void
}

function isNativeWidgetTarget(target: EventTarget | null): boolean {
	if (!target || typeof target !== "object" || !("tagName" in target)) return false

	const tag = String((target as { tagName?: unknown }).tagName).toUpperCase()

	if (tag === "SELECT") return true

	if (tag === "INPUT") {
		const type = String((target as { type?: unknown }).type ?? "").toLowerCase()

		return type === "date" || type === "color"
	}

	return false
}

class EscapeStack {
	readonly #entries = new Map<number, EscapeEntry>()
	#nextID = 0
	#nextSeq = 0
	#attached = false

	readonly #onKeyDown = (event: KeyboardEvent) => {
		if (event.key !== "Escape" || event.defaultPrevented) return

		if (isNativeWidgetTarget(event.target)) return

		let winner: EscapeEntry | null = null

		for (const entry of this.#entries.values()) {
			if (
				!winner ||
				entry.priority > winner.priority ||
				(entry.priority === winner.priority && entry.sequence > winner.sequence)
			) {
				winner = entry
			}
		}

		if (!winner) return

		event.preventDefault()
		winner.onEscape()
	}

	register(priority: EscapePriority, onEscape: () => void): () => void {
		const id = ++this.#nextID
		const sequence = ++this.#nextSeq

		this.#entries.set(id, { id, priority, sequence, onEscape })

		if (!this.#attached && typeof document !== "undefined") {
			document.addEventListener("keydown", this.#onKeyDown)
			this.#attached = true
		}

		return () => {
			this.#entries.delete(id)

			if (this.#attached && !this.#entries.size && typeof document !== "undefined") {
				document.removeEventListener("keydown", this.#onKeyDown)
				this.#attached = false
			}
		}
	}
}

const defaultEscapeStack = new EscapeStack()
const EscapeContext = createContext<EscapeStack>(defaultEscapeStack)

/**
 * Scopes an isolated {@link EscapeStack} to a map subtree.
 *
 * Components outside `<EscapeProvider>` fall back to a shared document stack.
 *
 * @public
 */
export function EscapeProvider({ children }: { readonly children: ReactNode }): ReactNode {
	const [stack] = useState(() => new EscapeStack())

	return createElement(EscapeContext.Provider, { value: stack }, children)
}

/**
 * Registers an active dismissible layer on the surrounding `Escape` stack.
 *
 * @public
 */
export function useEscapeLayer(priority: EscapePriority, active: boolean, onEscape: () => void): void {
	const stack = useContext(EscapeContext)
	const handleEscape = useEffectEvent(onEscape)

	useEffect(() => {
		if (!active) return

		return stack.register(priority, () => handleEscape())
	}, [stack, priority, active])
}
