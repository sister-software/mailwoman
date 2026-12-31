// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { WOFLinkTarget } from "@mailwoman/react/pipeline/MatchTable"
import { ResolvedPlace } from "@mailwoman/react/pipeline/ResolvedPlace"
import { expect, test, vi } from "vitest"
import { userEvent } from "vitest/browser"

import { renderComponent } from "../../test/render.tsx"

const PLACE = {
	id: 85_977_539,
	name: "New York",
	placetype: "locality",
	lat: 40.7128,
	lon: -74.006,
	score: 0.82,
	bbox: null,
	tier: null,
	uncertaintyM: null,
}

test("ResolvedPlace lists the place's fields and links WOF id and hierarchy ancestors", async () => {
	const opened: WOFLinkTarget[] = []

	const { container } = renderComponent(
		<ResolvedPlace
			place={PLACE}
			onOpenTarget={(target) => opened.push(target)}
			ancestors={[
				{ id: 85_688_543, name: "New York", placetype: "region", depth: 1 },
				{ id: 85_633_793, name: "United States", placetype: "country", depth: 2 },
			]}
		/>
	)

	expect(container.textContent).toContain("New York")
	expect(container.textContent).toContain("locality")
	expect(container.textContent).toContain("85977539")
	expect(container.textContent).toContain("40.7128")

	const links = Array.from(container.querySelectorAll("a"))

	expect(links.map((a) => a.getAttribute("href"))).toEqual([
		"/?q=New%20York&place=wof:85977539",
		"/?q=New%20York&place=wof:85688543",
		"/?q=United%20States&place=wof:85633793",
	])

	await userEvent.click(links[2] as HTMLAnchorElement)
	await vi.waitFor(() => expect(opened).toHaveLength(1))

	expect(opened[0]).toEqual({
		name: "United States",
		placetype: "country",
		lngLat: null,
		wofID: 85_633_793,
	})
})
