// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { MatchTable, type WOFLinkTarget } from "@mailwoman/react/pipeline/MatchTable"
import { expect, test, vi } from "vitest"
import { userEvent } from "vitest/browser"

import { renderComponent } from "../../test/render.tsx"

test("MatchTable states a matched place as a WOF permalink and intercepts primary clicks", async () => {
	const opened: WOFLinkTarget[] = []

	const { container } = renderComponent(
		<MatchTable
			onOpenTarget={(target) => opened.push(target)}
			matches={[
				{
					tag: "locality",
					value: "Brislington",
					matched: true,
					name: "Brislington",
					placetype: "borough",
					placeID: "wof:85786019",
					note: null,
				},
				{
					tag: "street",
					value: "Bristol Hill",
					matched: false,
					name: null,
					placetype: null,
					placeID: null,
					note: "no street data for this region",
				},
			]}
		/>
	)

	const rows = container.querySelectorAll("tbody tr")

	expect(rows).toHaveLength(2)
	expect(rows[0]?.textContent).toContain("Brislington (borough) wof:85786019")
	expect(rows[1]?.textContent).toContain("no match: no street data for this region")

	const link = rows[0]?.querySelector("a")

	expect(link).not.toBeNull()
	expect(link?.getAttribute("href")).toBe("/?q=Brislington&place=wof:85786019")

	await userEvent.click(link as HTMLAnchorElement)
	await vi.waitFor(() => expect(opened).toHaveLength(1))

	expect(opened[0]).toEqual({
		name: "Brislington",
		placetype: "borough",
		lngLat: null,
		wofID: 85_786_019,
	})
})
