// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "vitest"
import { userEvent } from "vitest/browser"

import { useReturnFocus } from "#map/keyboard/useReturnFocus"
import { renderComponent } from "#test/render"

function ReturnFocusHarness() {
	const rf = useReturnFocus()

	return (
		<div>
			<button type="button" data-testid="trigger-a" ref={rf.buttonRef("a")} onClick={() => rf.rememberTrigger("a")}>
				Open A
			</button>
			<button type="button" data-testid="restore" onClick={rf.restoreTrigger}>
				Restore
			</button>
			<button type="button" data-testid="clear" onClick={rf.clearTrigger}>
				Clear
			</button>
		</div>
	)
}

test("useReturnFocus restores focus to the remembered trigger and skips when cleared", async () => {
	const { container } = renderComponent(<ReturnFocusHarness />)

	const triggerA = container.querySelector('[data-testid="trigger-a"]') as HTMLButtonElement
	const restoreBtn = container.querySelector('[data-testid="restore"]') as HTMLButtonElement
	const clearBtn = container.querySelector('[data-testid="clear"]') as HTMLButtonElement

	await userEvent.click(triggerA)
	await userEvent.click(restoreBtn)
	expect(document.activeElement).toBe(triggerA)

	// A cleared trigger prevents unsolicited focus restoration.
	await userEvent.click(triggerA)
	await userEvent.click(clearBtn)
	await userEvent.click(restoreBtn)
	expect(document.activeElement).toBe(restoreBtn)
})
