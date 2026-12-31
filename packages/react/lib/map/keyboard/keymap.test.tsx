// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test, vi } from "vitest"

import { type ShortcutBinding, useKeymap } from "#map/keyboard/keymap"
import { renderComponent } from "#test/render"

function KeymapHarness({ bindings }: { readonly bindings: readonly ShortcutBinding[] }) {
	useKeymap(bindings)

	return (
		<div>
			<input data-testid="search-box" type="search" />
			<button type="button" data-testid="map-focus">
				Map
			</button>
		</div>
	)
}

test("useKeymap dispatches shortcuts, calls preventDefault on '/', and ignores repeat or focused inputs", () => {
	const onSlash = vi.fn()
	const onTemporal = vi.fn()

	const { container } = renderComponent(
		<KeymapHarness
			bindings={[
				{
					id: "slash",
					key: "/",
					displayKey: "/",
					description: "Search",
					group: "Search & Help",
					handler: onSlash,
				},
				{
					id: "temporal",
					key: "t",
					displayKey: "T",
					description: "Solar time",
					group: "Panels",
					handler: onTemporal,
				},
			]}
		/>
	)

	const slashEvent = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })
	document.body.dispatchEvent(slashEvent)
	expect(onSlash).toHaveBeenCalledTimes(1)
	expect(slashEvent.defaultPrevented).toBe(true)

	// Held repeat keys don't toggle panels repeatedly.
	document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "t", repeat: true, bubbles: true, cancelable: true }))
	expect(onTemporal).not.toHaveBeenCalled()

	// Keystrokes inside an input don't fire global shortcuts.
	const input = container.querySelector('[data-testid="search-box"]') as HTMLInputElement
	input.focus()
	input.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true, cancelable: true }))
	expect(onTemporal).not.toHaveBeenCalled()
})
