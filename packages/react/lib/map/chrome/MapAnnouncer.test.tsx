// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { MapAnnouncerProvider, useAnnounce } from "@mailwoman/react/map/chrome/MapAnnouncer"
import { expect, test } from "vitest"
import { userEvent } from "vitest/browser"

import { renderComponent } from "#test/render"

function AnnouncerHarness() {
	const announce = useAnnounce()

	return (
		<button type="button" data-testid="announce" onClick={() => announce("Camera reset to north")}>
			Reset
		</button>
	)
}

test("MapAnnouncer alternates between two polite live-region slots for identical messages", async () => {
	const { container } = renderComponent(
		<MapAnnouncerProvider>
			<AnnouncerHarness />
		</MapAnnouncerProvider>
	)

	const button = container.querySelector('[data-testid="announce"]') as HTMLButtonElement
	const regions = container.querySelectorAll('[role="status"][aria-live="polite"]')
	expect(regions).toHaveLength(2)

	await userEvent.click(button)
	expect(regions[0]?.textContent).toBe("Camera reset to north")
	expect(regions[1]?.textContent).toBe("")

	await userEvent.click(button)
	expect(regions[0]?.textContent).toBe("")
	expect(regions[1]?.textContent).toBe("Camera reset to north")
})
