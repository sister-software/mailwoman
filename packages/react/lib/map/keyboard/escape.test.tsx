// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { act, useState } from "react"
import { expect, test } from "vitest"

import { EscapePriority, EscapeProvider, useEscapeLayer } from "#map/keyboard/escape"
import { renderComponent } from "#test/render"

function EscapeStackHarness({ log }: { readonly log: string[] }) {
	const [menuOpen, setMenuOpen] = useState(true)
	const [sheetOpen, setSheetOpen] = useState(true)
	const [cardOpen, setCardOpen] = useState(true)

	useEscapeLayer(EscapePriority.ResultOrCard, cardOpen, () => {
		log.push("card")
		setCardOpen(false)
	})

	useEscapeLayer(EscapePriority.Sheet, sheetOpen, () => {
		log.push("sheet")
		setSheetOpen(false)
	})

	useEscapeLayer(EscapePriority.ContextMenu, menuOpen, () => {
		log.push("menu")
		setMenuOpen(false)
	})

	return (
		<div>
			<input
				data-testid="combo"
				onKeyDown={(event) => {
					if (event.key === "Escape") {
						event.preventDefault()
						log.push("autocomplete")
					}
				}}
			/>
			<select data-testid="native-select">
				<option value="a">A</option>
			</select>
		</div>
	)
}

test("useEscapeLayer dismisses one layer per Escape in priority order and respects synthetic preventDefault", async () => {
	const log: string[] = []

	const { container } = renderComponent(
		<EscapeProvider>
			<EscapeStackHarness log={log} />
		</EscapeProvider>
	)

	// React synthetic onKeyDown calling preventDefault() runs before document's bubble-phase listener.
	const combo = container.querySelector('[data-testid="combo"]') as HTMLInputElement
	combo.focus()
	combo.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
	expect(log).toEqual(["autocomplete"])

	// Native <select> handles its own Escape first without dismissing map overlays.
	const select = container.querySelector('[data-testid="native-select"]') as HTMLSelectElement
	select.focus()
	select.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
	expect(log).toEqual(["autocomplete"])

	// Subsequent Escape keys on body dismiss strictly top-down: ContextMenu -> Sheet -> ResultOrCard.
	act(() => {
		document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
	})

	expect(log).toEqual(["autocomplete", "menu"])

	act(() => {
		document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
	})

	expect(log).toEqual(["autocomplete", "menu", "sheet"])

	act(() => {
		document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
	})

	expect(log).toEqual(["autocomplete", "menu", "sheet", "card"])
})
