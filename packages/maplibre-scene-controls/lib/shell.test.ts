// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// @vitest-environment jsdom

import { SceneLookStore } from "@mailwoman/cartographer/look"
import { afterEach, describe, expect, test } from "vitest"

import { AtmosphereControl, mountAtmospherePanel } from "#atmosphere-control"
import { BuildingsControl, mountBuildingsPanel } from "#buildings-control"
import { FoliageControl, mountFoliagePanel } from "#foliage-control"
import { createControlShell, setSceneControlDragging } from "#shell"
import type { SceneControlMap, SceneControlMapEvent } from "#sync"
import { mountTemporalPanel, TemporalControl } from "#temporal-control"
import { mountTransitionsPanel, TransitionsControl } from "#transitions-control"

function createMockMap(): {
	readonly map: SceneControlMap
	listenerCount(event: SceneControlMapEvent): number
} {
	const listeners = new Map<SceneControlMapEvent, Set<() => void>>()

	return {
		listenerCount: (event) => listeners.get(event)?.size ?? 0,
		map: {
			getCenter: () => ({ lat: 40.75, lng: -73.98 }),
			getZoom: () => 14.2,
			getPitch: () => 52,
			getBearing: () => 15,
			getLayer: () => undefined,
			getStyle: () => ({ layers: [] }),
			setPaintProperty: () => {},
			setLight: () => {},
			setSky: () => {},
			setVerticalFieldOfView: () => {},
			jumpTo: () => {},
			on: (event, listener) => {
				const set = listeners.get(event) ?? new Set()
				set.add(listener)
				listeners.set(event, set)
			},
			off: (event, listener) => {
				listeners.get(event)?.delete(listener)
			},
			triggerRepaint: () => {},
		},
	}
}

afterEach(() => {
	document.body.innerHTML = ""
})

describe("createControlShell and standalone IControl behavior", () => {
	test("places toggle inside .maplibregl-ctrl-group and popover sibling outside it", () => {
		const shell = createControlShell({ icon: "sun", title: "Solar Time", testID: "test-shell" })
		document.body.append(shell.root)

		expect(shell.root.classList.contains("maplibregl-ctrl")).toBe(true)
		expect(shell.root.classList.contains("mw-scene-ctrl")).toBe(true)
		expect(shell.root.classList.contains("maplibregl-ctrl-group")).toBe(false)

		const group = shell.root.querySelector(".maplibregl-ctrl-group")
		expect(group).not.toBeNull()
		expect(group?.contains(shell.toggleButton)).toBe(true)
		expect(group?.contains(shell.panel)).toBe(false)
		expect(shell.root.contains(shell.panel)).toBe(true)

		expect(shell.toggleButton.getAttribute("aria-controls")).toBe(shell.panel.id)
		expect(shell.toggleButton.getAttribute("aria-expanded")).toBe("false")
		expect(shell.root.dataset.open).toBe("false")

		shell.dispose()
	})

	test("enforces sibling mutual exclusion, Escape focus restoration, and drag-safe outside click", () => {
		const first = createControlShell({ icon: "sun", title: "First", testID: "first" })
		const second = createControlShell({ icon: "sky", title: "Second", testID: "second" })
		document.body.append(first.root, second.root)

		const events: string[] = []
		first.on("open", () => events.push("first:open"))
		first.on("close", () => events.push("first:close"))

		first.setOpen(true)
		expect(first.isOpen()).toBe(true)
		expect(first.root.dataset.open).toBe("true")

		// A sibling open closes the first popover.
		second.setOpen(true)
		expect(first.isOpen()).toBe(false)
		expect(second.isOpen()).toBe(true)
		expect(events).toEqual(["first:open", "first:close"])

		// Escape closes the open popover and restores focus to its toggle button.
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
		expect(second.isOpen()).toBe(false)
		expect(document.activeElement).toBe(second.toggleButton)

		// Outside click is suppressed while a drag is active, then closes once drag ends.
		first.setOpen(true)
		setSceneControlDragging(true)
		document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }))
		expect(first.isOpen()).toBe(true)

		setSceneControlDragging(false)
		document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }))
		expect(first.isOpen()).toBe(false)

		first.dispose()
		second.dispose()
	})

	test("satisfies MapLibre IControl assignability, defaultPosition, and StrictMode onAdd -> onRemove -> onAdd reuse", () => {
		const store = new SceneLookStore()
		const mock = createMockMap()

		const controls: ReadonlyArray<{
			onAdd(map: SceneControlMap): HTMLElement
			onRemove(): void
			getDefaultPosition(): "top-left" | "top-right" | "bottom-left" | "bottom-right"
		}> = [
			new TemporalControl({ store, defaultPosition: "top-left" }),
			new AtmosphereControl({ store, lookDev: true }),
			new BuildingsControl({ store }),
			new FoliageControl({
				store,
				archetypes: [{ id: 0, slug: "oak", naturalAspect: 0.8 }],
				defaultPaletteHex: ["#2d5a27"],
				swatchLabels: ["Oak"],
				onDropGLB: async () => ({ triangleCount: 10, vertexCount: 12, naturalAspect: 0.8 }),
				onResetArchetype: () => {},
				onLineupToggle: () => {},
				getLineupEnabled: () => true,
			}),
			new TransitionsControl({ store }),
		]

		expect(controls).toHaveLength(5)

		const temporal = new TemporalControl({ store, defaultPosition: "bottom-left" })
		expect(temporal.getDefaultPosition()).toBe("bottom-left")
		expect(temporal.getStore()).toBe(store)
		expect(temporal.getContainer()).toBeNull()

		let openCount = 0

		temporal.on("open", () => {
			openCount += 1
		})

		// First mount.
		const el1 = temporal.onAdd(mock.map)
		document.body.append(el1)
		expect(temporal.getContainer()).toBe(el1)
		temporal.open()
		expect(temporal.isOpen()).toBe(true)
		expect(openCount).toBe(1)

		// Teardown clears map listeners and DOM.
		temporal.onRemove()
		expect(temporal.getContainer()).toBeNull()
		expect(mock.listenerCount("move")).toBe(0)
		expect(mock.listenerCount("style.load")).toBe(0)

		// Second mount on the same instance (React StrictMode useControl pattern).
		const el2 = temporal.onAdd(mock.map)
		document.body.append(el2)
		expect(temporal.getContainer()).toBe(el2)
		temporal.toggle()
		expect(temporal.isOpen()).toBe(true)
		expect(openCount).toBe(2)

		temporal.onRemove()
		expect(mock.listenerCount("move")).toBe(0)
	})

	test("headless panel builders tolerate null map, pair labels with inputs, and clean up active drag listeners", () => {
		const store = new SceneLookStore()

		const handles = [
			mountTemporalPanel({ store, lookDev: true }),
			mountAtmospherePanel({ store, map: null, lookDev: true }),
			mountBuildingsPanel({ store }),
			mountFoliagePanel({
				store,
				map: null,
				archetypes: [{ id: 0, slug: "oak", naturalAspect: 0.8 }],
				defaultPaletteHex: ["#2d5a27"],
				swatchLabels: ["Oak"],
				onDropGLB: async () => ({ triangleCount: 10, vertexCount: 12, naturalAspect: 0.8 }),
				onResetArchetype: () => {},
				onLineupToggle: () => {},
				getLineupEnabled: () => true,
			}),
			mountTransitionsPanel({ store, map: null }),
		]

		for (const handle of handles) {
			document.body.append(handle.element)
		}

		// Every slider has a paired <label htmlFor> and non-empty aria-valuetext.
		const ranges = document.querySelectorAll<HTMLInputElement>('input[type="range"]')
		expect(ranges.length).toBeGreaterThan(10)

		for (const range of ranges) {
			expect(range.id).not.toBe("")
			expect(document.querySelector(`label[for="${range.id}"]`)).not.toBeNull()
			expect(range.getAttribute("aria-valuetext")).toBeTruthy()
		}

		// Foliage dropzone is a keyboard-operable button and lineup reflects getLineupEnabled().
		const dropzone = document.querySelector("button.mw-scene-ctrl__dropzone")
		expect(dropzone).not.toBeNull()

		const lineupBtn = [...document.querySelectorAll("button")].find((b) => b.textContent === "24-Tree Lineup")
		expect(lineupBtn?.getAttribute("aria-pressed")).toBe("true")

		// Transitions drag registers listeners and cleans them up on dispose().
		const transitionsHandle = handles[4]!
		const startHandle = transitionsHandle.element.querySelector<HTMLElement>(".mw-scene-ctrl__handle")
		expect(startHandle).not.toBeNull()
		startHandle!.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }))

		for (const handle of handles) {
			handle.dispose()
		}

		// A pointermove after dispose must not throw or leave drag state active.
		globalThis.dispatchEvent(new Event("pointermove"))
		expect(document.body.children).toHaveLength(0)
	})
})
