// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared collapsible MapLibre `IControl` DOM shell for zero-React scene controls.
 */

/**
 * Minimal MapLibre `Map` surface read and mutated by scene controls.
 *
 * Uses structural typing so controls work across MapLibre GL JS v4, v5,
 * and v6 without tight version coupling.
 */
export interface SceneControlMap {
	getCenter(): { lng: number; lat: number }
	getZoom(): number
	getPitch(): number
	getBearing(): number
	getStyle(): { layers?: ReadonlyArray<{ id: string; type: string; paint?: unknown }> } | undefined
	getLayer(id: string): unknown
	getPaintProperty?(layerID: string, name: string): unknown
	setPaintProperty(layerID: string, name: string, value: unknown): unknown
	setLayoutProperty?(layerID: string, name: string, value: unknown): unknown
	setLayerZoomRange?(layerID: string, minzoom: number, maxzoom: number): unknown
	setLight?(light: {
		anchor?: "map" | "viewport"
		color?: string
		intensity?: number
		position?: [number, number, number]
	}): unknown
	setVerticalFieldOfView?(fovDeg: number): unknown
	getVerticalFieldOfView?(): number
	jumpTo?(options: { zoom?: number; pitch?: number; bearing?: number; center?: [number, number] }): unknown
	triggerRepaint(): void
	on(event: "move" | "mousedown" | "touchstart" | "wheel", listener: () => void): unknown
	off(event: "move" | "mousedown" | "touchstart" | "wheel", listener: () => void): unknown
}

/**
 * DOM handles returned by {@link createControlShell}.
 */
export interface ControlShell {
	readonly root: HTMLDivElement
	readonly toggleButton: HTMLButtonElement
	readonly panel: HTMLDivElement
	readonly body: HTMLDivElement
	readonly readout: HTMLSpanElement
	setOpen(open: boolean): void
}

/**
 * Builds a MapLibre `maplibregl-ctrl` container with a toggle button and collapsible floating popover.
 */
export function createControlShell(options: {
	readonly buttonLabel: string
	readonly title: string
	readonly testID: string
	readonly initialOpen?: boolean
}): ControlShell {
	const root = document.createElement("div")
	root.className = "maplibregl-ctrl maplibregl-ctrl-group mw-scene-ctrl"
	root.dataset.testid = options.testID

	const toggleButton = document.createElement("button")
	toggleButton.type = "button"
	toggleButton.className = "mw-scene-ctrl__toggle"
	toggleButton.textContent = options.buttonLabel
	toggleButton.setAttribute("aria-label", options.title)

	const panel = document.createElement("div")
	panel.className = "mw-scene-ctrl__panel"
	panel.setAttribute("role", "region")
	panel.setAttribute("aria-label", options.title)

	const header = document.createElement("div")
	header.className = "mw-scene-ctrl__header"

	const titleEl = document.createElement("h3")
	titleEl.className = "mw-scene-ctrl__title"
	titleEl.textContent = options.title

	const readout = document.createElement("span")
	readout.className = "mw-scene-ctrl__readout"

	header.append(titleEl, readout)

	const body = document.createElement("div")
	panel.append(header, body)
	root.append(toggleButton, panel)

	let isOpen = Boolean(options.initialOpen)

	const setOpen = (next: boolean) => {
		isOpen = next
		panel.hidden = !next
		toggleButton.setAttribute("aria-expanded", String(next))
	}

	setOpen(isOpen)
	toggleButton.addEventListener("click", () => setOpen(!isOpen))

	return { root, toggleButton, panel, body, readout, setOpen }
}

/**
 * Creates a labeled range slider row with live numeric value readout.
 */
export function createSliderRow(options: {
	readonly label: string
	readonly min: number
	readonly max: number
	readonly step: number
	readonly value: number
	readonly format?: (value: number) => string
	readonly onInput: (value: number) => void
	readonly onChange?: (value: number) => void
}): { readonly row: HTMLDivElement; readonly input: HTMLInputElement; readonly setValue: (value: number) => void } {
	const row = document.createElement("div")
	row.className = "mw-scene-ctrl__row"

	const labelEl = document.createElement("label")
	labelEl.textContent = options.label

	const input = document.createElement("input")
	input.type = "range"
	input.min = String(options.min)
	input.max = String(options.max)
	input.step = String(options.step)
	input.value = String(options.value)
	input.setAttribute("aria-label", options.label)

	const valEl = document.createElement("span")
	valEl.className = "mw-scene-ctrl__readout"
	const format = options.format ?? ((v: number) => v.toFixed(2))
	valEl.textContent = format(options.value)

	input.addEventListener("input", () => {
		const num = Number(input.value)
		valEl.textContent = format(num)
		options.onInput(num)
	})

	if (options.onChange) {
		const handleChange = options.onChange
		input.addEventListener("change", () => handleChange(Number(input.value)))
	}

	row.append(labelEl, input, valEl)

	return {
		row,
		input,
		setValue(value: number) {
			input.value = String(value)
			valEl.textContent = format(value)
		},
	}
}

/**
 * Creates a labeled `#rrggbb` color swatch row.
 */
export function createColorRow(options: {
	readonly label: string
	readonly value: string
	readonly onInput: (hex: string) => void
}): { readonly row: HTMLDivElement; readonly input: HTMLInputElement; readonly setValue: (hex: string) => void } {
	const row = document.createElement("div")
	row.className = "mw-scene-ctrl__row"

	const labelEl = document.createElement("label")
	labelEl.textContent = options.label

	const input = document.createElement("input")
	input.type = "color"
	input.value = options.value
	input.setAttribute("aria-label", options.label)

	const hexEl = document.createElement("span")
	hexEl.className = "mw-scene-ctrl__readout"
	hexEl.textContent = options.value

	input.addEventListener("input", () => {
		hexEl.textContent = input.value
		options.onInput(input.value)
	})

	row.append(labelEl, input, hexEl)

	return {
		row,
		input,
		setValue(hex: string) {
			input.value = hex
			hexEl.textContent = hex
		},
	}
}
