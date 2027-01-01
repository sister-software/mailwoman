// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { CarmenGeoJSONFeature, MapLibreGeocoderAPI } from "#api"
import { MailwomanGeocoderControl, type MapLibreMapLike, type MapLibreMarkerLike } from "#control"

/**
 * Minimal in-memory DOM element shim so `MailwomanGeocoderControl` tests run in Node Vitest
 * without a browser dependency, complementing full browser Playwright verification.
 */
class FakeElement {
	readonly tagName: string
	readonly ownerDocument: FakeDocument
	readonly children: FakeElement[] = []
	readonly attributes = new Map<string, string>()
	readonly listeners = new Map<string, Set<(event: unknown) => void>>()
	readonly classList: {
		toggle: (name: string, force?: boolean) => void
		contains: (name: string) => boolean
	}

	parentNode: FakeElement | null = null
	id = ""
	type = ""
	value = ""
	placeholder = ""
	autocomplete = ""
	spellcheck = false
	hidden = false
	textContent = ""
	#classes = new Set<string>()

	constructor(tagName: string, ownerDocument: FakeDocument) {
		this.tagName = tagName.toUpperCase()
		this.ownerDocument = ownerDocument

		this.classList = {
			toggle: (name: string, force?: boolean) => {
				const shouldAdd = force ?? !this.#classes.has(name)

				if (shouldAdd) {
					this.#classes.add(name)
				} else {
					this.#classes.delete(name)
				}
			},
			contains: (name: string) => this.#classes.has(name),
		}
	}

	get className(): string {
		return [...this.#classes].join(" ")
	}

	set className(value: string) {
		this.#classes = new Set(value.split(/\s+/u).filter((token) => token.length > 0))
	}

	setAttribute(name: string, value: string): void {
		this.attributes.set(name, value)

		if (name === "id") {
			this.id = value
		}

		if (name === "class") {
			this.className = value
		}
	}

	getAttribute(name: string): string | null {
		return this.attributes.get(name) ?? null
	}

	removeAttribute(name: string): void {
		this.attributes.delete(name)
	}

	append(...nodes: FakeElement[]): void {
		for (const node of nodes) {
			node.parentNode = this
			this.children.push(node)
		}
	}

	replaceChildren(...nodes: FakeElement[]): void {
		for (const child of this.children) {
			child.parentNode = null
		}

		this.children.length = 0
		this.append(...nodes)
	}

	remove(): void {
		if (!this.parentNode) return

		const idx = this.parentNode.children.indexOf(this)

		if (idx !== -1) {
			this.parentNode.children.splice(idx, 1)
		}

		this.parentNode = null
	}

	contains(node: FakeElement | null): boolean {
		let cur = node

		while (cur) {
			if (cur === this) return true
			cur = cur.parentNode
		}

		return false
	}

	addEventListener(type: string, listener: (event: unknown) => void): void {
		const set = this.listeners.get(type) ?? new Set()
		set.add(listener)
		this.listeners.set(type, set)
	}

	removeEventListener(type: string, listener: (event: unknown) => void): void {
		this.listeners.get(type)?.delete(listener)
	}

	dispatch(type: string, event: Record<string, unknown> = {}): void {
		const evt = {
			target: this,
			preventDefault: vi.fn(),
			...event,
		}

		for (const listener of this.listeners.get(type) ?? []) {
			listener(evt)
		}
	}

	focus(): void {
		this.dispatch("focus")
	}

	querySelectorAll(selector: string): FakeElement[] {
		const matches: FakeElement[] = []

		const walk = (node: FakeElement): void => {
			for (const child of node.children) {
				if (
					(selector === '[role="option"]' && child.getAttribute("role") === "option") ||
					(selector === '[role="combobox"]' && child.getAttribute("role") === "combobox") ||
					(selector === '[role="listbox"]' && child.getAttribute("role") === "listbox") ||
					(selector === "button" && child.tagName === "BUTTON")
				) {
					matches.push(child)
				}

				walk(child)
			}
		}

		walk(this)

		return matches
	}
}

class FakeDocument {
	readonly listeners = new Map<string, Set<(event: unknown) => void>>()
	readonly createdElements: FakeElement[] = []

	createElement(tag: string): FakeElement {
		const element = new FakeElement(tag, this)
		this.createdElements.push(element)

		return element
	}

	createElementNS(_ns: string, tag: string): FakeElement {
		return new FakeElement(tag, this)
	}

	addEventListener(type: string, listener: (event: unknown) => void): void {
		const set = this.listeners.get(type) ?? new Set()
		set.add(listener)
		this.listeners.set(type, set)
	}

	removeEventListener(type: string, listener: (event: unknown) => void): void {
		this.listeners.get(type)?.delete(listener)
	}
}

const EMPIRE_STATE: CarmenGeoJSONFeature = {
	id: "wof:85977539",
	type: "Feature",
	place_type: ["address_point"],
	text: "350 5th Ave",
	place_name: "350 5th Ave, New York, NY 10118, US",
	center: [-73.98566, 40.74844],
	geometry: { type: "Point", coordinates: [-73.98566, 40.74844] },
	properties: {
		country_code: "US",
		mailwoman: {
			resolution_tier: "address_point",
			epistemic_status: "designated",
			placement: "rooftop",
			coordinate_source: { source: "nyc:pad", release: "2026-08" },
		},
	},
}

const CENTRAL_PARK: CarmenGeoJSONFeature = {
	id: "wof:85977540",
	type: "Feature",
	place_type: ["venue"],
	text: "Central Park",
	place_name: "Central Park, New York, NY, US",
	center: [-73.96535, 40.78286],
	geometry: { type: "Point", coordinates: [-73.96535, 40.78286] },
	properties: {
		country_code: "US",
		mailwoman: {
			resolution_tier: "venue",
			epistemic_status: "observed",
		},
	},
}

describe("MailwomanGeocoderControl", () => {
	let fakeDoc: FakeDocument

	beforeEach(() => {
		vi.useFakeTimers()
		fakeDoc = new FakeDocument()
		vi.stubGlobal("document", fakeDoc)
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
	})

	it("mounts ARIA combobox markup, supports debounced suggestions, keyboard navigation, flyTo, marker, and clear", async () => {
		const flyTo = vi.fn()
		const markerRemove = vi.fn()
		const markerSetLngLat = vi.fn()

		const map: MapLibreMapLike = {
			getCenter: () => ({ lng: -73.99, lat: 40.75 }),
			flyTo,
		}

		const createMarker = vi.fn((_center: [number, number]): MapLibreMarkerLike => ({
			setLngLat(lngLat) {
				markerSetLngLat(lngLat)

				return this
			},
			addTo() {
				return this
			},
			remove: markerRemove,
		}))

		const api: MapLibreGeocoderAPI = {
			getSuggestions: vi.fn(async () => ({
				suggestions: [
					{
						text: "350 5th Ave, New York",
						placeId: "wof:85977539",
						subtitle: "New York, NY",
						placetype: "address_point",
						center: [-73.98566, 40.74844] as [number, number],
					},
					{
						text: "Central Park, New York",
						placeId: "wof:85977540",
						subtitle: "New York, NY",
						placetype: "venue",
						center: [-73.96535, 40.78286] as [number, number],
					},
				],
			})),
			forwardGeocode: vi.fn(async ({ query }) => ({
				type: "FeatureCollection" as const,
				features: String(query).includes("Central Park") ? [CENTRAL_PARK] : [EMPIRE_STATE],
			})),
		}

		const onResult = vi.fn()
		const onClear = vi.fn()
		const emittedResults: CarmenGeoJSONFeature[] = []

		const control = new MailwomanGeocoderControl({
			geocoderAPI: api,
			debounceMs: 100,
			createMarker,
			onResult,
			onClear,
		})

		control.on("result", ({ feature }) => emittedResults.push(feature))

		control.onAdd(map)
		const container = fakeDoc.createdElements[0]!
		const input = container.querySelectorAll('[role="combobox"]')[0]!
		const listbox = container.querySelectorAll('[role="listbox"]')[0]!
		const clearButton = container.querySelectorAll("button")[0]!

		expect(input.getAttribute("aria-expanded")).toBe("false")
		expect(input.getAttribute("aria-controls")).toBe(listbox.id)
		expect(listbox.hidden).toBe(true)
		expect(clearButton.hidden).toBe(true)

		// An input event schedules debounced suggestions.
		input.value = "New"
		input.dispatch("input")
		expect(clearButton.hidden).toBe(false)
		expect(api.getSuggestions).not.toHaveBeenCalled()

		await vi.advanceTimersByTimeAsync(100)
		expect(api.getSuggestions).toHaveBeenCalledTimes(1)

		expect(api.getSuggestions).toHaveBeenCalledWith(
			expect.objectContaining({ query: "New", proximity: [-73.99, 40.75] })
		)

		expect(listbox.hidden).toBe(false)
		expect(input.getAttribute("aria-expanded")).toBe("true")
		const options = container.querySelectorAll('[role="option"]')
		expect(options).toHaveLength(2)

		// ArrowDown twice selects the second option
		input.dispatch("keydown", { key: "ArrowDown" })
		expect(input.getAttribute("aria-activedescendant")).toBe(options[0]!.id)
		expect(options[0]!.getAttribute("aria-selected")).toBe("true")

		input.dispatch("keydown", { key: "ArrowDown" })
		expect(input.getAttribute("aria-activedescendant")).toBe(options[1]!.id)
		expect(options[1]!.getAttribute("aria-selected")).toBe("true")

		// Enter resolves and selects Central Park
		input.dispatch("keydown", { key: "Enter" })
		await vi.runAllTimersAsync()

		expect(onResult).toHaveBeenCalledTimes(1)
		expect(onResult.mock.calls[0]![0]).toEqual(CENTRAL_PARK)
		expect(emittedResults).toEqual([CENTRAL_PARK])
		expect(flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: CENTRAL_PARK.center, zoom: 16 }))
		expect(createMarker).toHaveBeenCalledWith(CENTRAL_PARK.center, CENTRAL_PARK, map)
		expect(listbox.hidden).toBe(true)

		// Escape clears the input once the dropdown is closed
		input.dispatch("keydown", { key: "Escape" })
		expect(input.value).toBe("")
		expect(markerRemove).toHaveBeenCalledTimes(1)
		expect(onClear).toHaveBeenCalledTimes(1)

		// Teardown detaches listeners and resets state
		control.onRemove()
		expect(control.getContainer()).toBeNull()
		expect(fakeDoc.listeners.get("click")?.size ?? 0).toBe(0)
	})

	it("submits direct forwardGeocode on Enter when no suggestions are open and handles errors", async () => {
		const onError = vi.fn()

		const api: MapLibreGeocoderAPI = {
			forwardGeocode: vi.fn(async () => {
				throw new Error("geocoder unreachable")
			}),
		}

		const control = new MailwomanGeocoderControl({
			geocoderAPI: api,
			onError,
		})

		control.onAdd({})
		const container = fakeDoc.createdElements[0]!
		const input = container.querySelectorAll('[role="combobox"]')[0]!

		input.value = "350 5th Ave"
		input.dispatch("keydown", { key: "Enter" })
		await vi.runAllTimersAsync()

		expect(onError).toHaveBeenCalledTimes(1)
		expect(onError.mock.calls[0]![0]?.message).toBe("geocoder unreachable")
		control.onRemove()
	})

	it("forwards Mapbox-compatible options, proximity objects, mapboxgl/maplibregl aliases, reverseGeocode, and result payload", async () => {
		const markerSetLngLat = vi.fn()
		const markerAddTo = vi.fn()
		const markerRemove = vi.fn()

		class FakeMarker implements MapLibreMarkerLike {
			setLngLat(lngLat: [number, number]): MapLibreMarkerLike {
				markerSetLngLat(lngLat)

				return this
			}

			addTo(): MapLibreMarkerLike {
				markerAddTo()

				return this
			}

			remove(): void {
				markerRemove()
			}
		}

		const forwardGeocode = vi.fn(async () => ({
			type: "FeatureCollection" as const,
			features: [EMPIRE_STATE],
		}))

		const reverseGeocode = vi.fn(async () => ({
			type: "FeatureCollection" as const,
			features: [CENTRAL_PARK],
		}))

		const emitted: Array<{ feature: CarmenGeoJSONFeature; result: CarmenGeoJSONFeature }> = []

		const control = new MailwomanGeocoderControl({
			geocoderAPI: { forwardGeocode, reverseGeocode },
			bbox: [-74.1, 40.6, -73.8, 40.9],
			types: "address,poi",
			language: "fr",
			countries: "us,ca",
			proximity: { longitude: -73.99, latitude: 40.75 },
			reverseGeocode: true,
			mapboxgl: { Marker: FakeMarker },
		})

		control.on("result", ({ feature, result }) => emitted.push({ feature, result }))
		control.onAdd({})

		await control.query("350 5th Ave")

		expect(forwardGeocode).toHaveBeenCalledWith(
			expect.objectContaining({
				query: "350 5th Ave",
				bbox: [-74.1, 40.6, -73.8, 40.9],
				types: "address,poi",
				language: "fr",
				countries: "us,ca",
				proximity: [-73.99, 40.75],
			})
		)

		expect(markerSetLngLat).toHaveBeenCalledWith(EMPIRE_STATE.center)
		expect(markerAddTo).toHaveBeenCalledTimes(1)
		expect(emitted[0]).toEqual({ feature: EMPIRE_STATE, result: EMPIRE_STATE })

		await control.query("40.78286, -73.96535")

		expect(reverseGeocode).toHaveBeenCalledWith(
			expect.objectContaining({
				query: [-73.96535, 40.78286],
				bbox: [-74.1, 40.6, -73.8, 40.9],
				types: "address,poi",
				language: "fr",
				countries: "us,ca",
				proximity: [-73.99, 40.75],
			})
		)

		expect(emitted[1]).toEqual({ feature: CENTRAL_PARK, result: CENTRAL_PARK })

		control.onRemove()
		expect(markerRemove).toHaveBeenCalledTimes(2)
	})
})
