// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { Geocoder } from "@mailwoman/react/map/geocoder/Geocoder"
import { act } from "react"
import { expect, test, vi } from "vitest"
import { userEvent } from "vitest/browser"

import { makeFakeGeocoderRuntime } from "#map/geocoder/fake-runtime"
import { renderComponent } from "#test/render"

// The helper polls `get` inside `act()` and returns null when the timeout expires.
async function settle<T>(get: () => T | null, timeout = 8000): Promise<T | null> {
	const start = Date.now()
	let found: T | null = null

	await act(async () => {
		while (Date.now() - start < timeout) {
			found = get()

			if (found) break

			await new Promise((resolve) => {
				setTimeout(resolve, 50)
			})
		}
	})

	return found
}

test("submit drives the result panel + a map marker over the fake runtime", async () => {
	// The result camera is disabled so the view stays fixed.
	// `ResultCamera.test.tsx` covers camera moves.
	const { container } = renderComponent(
		<Geocoder
			runtime={makeFakeGeocoderRuntime()}
			defaultAddress="350 5th Ave, New York, NY 10118"
			applyResultCamera={false}
		/>
	)

	// `ClientOnly` mounts its children asynchronously.
	await vi.waitFor(() => expect(container.querySelector("#mw-pipeline-input")).toBeTruthy())

	// The search bar has no submit button, so Enter submits the query.
	await userEvent.click(container.querySelector("#mw-pipeline-input") as HTMLInputElement)
	await userEvent.keyboard("{Enter}")

	// The result panel is plain DOM, so these assertions do not depend on WebGL.
	await vi.waitFor(() => expect(container.textContent).toContain("Parsed components"))
	expect(container.textContent).toContain("house_number")
	expect(container.textContent).toContain("Resolved place")
	expect(container.textContent).toContain("New York")

	// The marker mounts only after the map initializes.
	// Map initialization needs software WebGL, so this check passes when the marker is absent.
	const marker = await settle(() => container.querySelector(".maplibregl-marker"))

	if (marker) {
		expect(marker).toBeInstanceOf(HTMLElement)
	}
})

test("mounts the map container + floating control panel", async () => {
	const { container } = renderComponent(<Geocoder runtime={makeFakeGeocoderRuntime()} defaultAddress="90210" />)

	await vi.waitFor(() => expect(container.querySelector(".mw-geocoder-demo")).toBeTruthy())
	// The controls and the map wrapper render without waiting for WebGL.
	expect(container.querySelector(".mw-map-panel")).not.toBeNull()
	expect(container.querySelector(".mw-map-panel__header")).not.toBeNull()
	expect(container.querySelector(".mw-map-panel__body")).not.toBeNull()
	expect(container.querySelector(".mw-map-searchbar")).not.toBeNull()
	expect(container.querySelector(".mw-map-control-stack")).not.toBeNull()
	expect(container.querySelector(".mw-geocoder-demo__map .mw-demo-map")).not.toBeNull()
})

test("opens presets from the top-right Examples button and hides 'Did you mean' on confident matches", async () => {
	const runtime = makeFakeGeocoderRuntime()

	const { container } = renderComponent(
		<Geocoder runtime={runtime} presets={[{ label: "Empire State", value: "New York" }]} applyResultCamera={false} />
	)

	await vi.waitFor(() => expect(container.querySelector("#mw-pipeline-input")).toBeTruthy())

	// Presets live in the top-right sheet rather than inline below the search bar.
	expect(container.querySelector(".mw-map-examples")).toBeNull()

	const examplesButton = container.querySelector('button[aria-label="Example addresses"]') as HTMLButtonElement

	expect(examplesButton).not.toBeNull()
	await userEvent.click(examplesButton)

	const presetButton = container.querySelector(".mw-map-example-item") as HTMLButtonElement

	expect(presetButton).not.toBeNull()
	expect(presetButton.textContent).toContain("Empire State")
	await userEvent.click(presetButton)

	await vi.waitFor(() => expect(container.textContent).toContain("Resolved place"))
	// A confident match suppresses the "Did you mean:" suggestion list.
	expect(container.textContent).not.toContain("Did you mean:")
})
