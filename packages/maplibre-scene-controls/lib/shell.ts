// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared collapsible MapLibre `IControl` DOM shell, accessible form row builders,
 * and inline `currentColor` SVG icons for zero-React scene controls.
 */

import type { SceneLookStore } from "@mailwoman/cartographer/look"

const SVG_NS = "http://www.w3.org/2000/svg"

type ControlCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right"

const DEFAULT_CONTROL_POSITION: ControlCorner = "top-right"

/**
 * Lifecycle events emitted by standalone scene `IControl` instances.
 *
 * @public
 */
export type SceneControlEvent = "open" | "close"

/**
 * Disposable DOM handle returned by headless `mount*Panel` builders.
 *
 * @public
 */
export interface ScenePanelHandle {
	readonly element: HTMLElement
	dispose(): void
}

/**
 * Common options shared by standalone MapLibre `IControl` wrappers.
 *
 * @public
 */
export interface SceneControlBaseOptions {
	/**
	 * Opens the popover panel immediately when added to a map.
	 */
	readonly initialOpen?: boolean
	/**
	 * Default corner reported by `getDefaultPosition()`.
	 */
	readonly defaultPosition?: ControlCorner
	/**
	 * Additional CSS class names applied to the outer `.mw-scene-ctrl` container.
	 */
	readonly className?: string
	/**
	 * Closes the standalone popover on clicks outside the control container.
	 *
	 * @defaultValue `true`
	 */
	readonly closeOnOutsideClick?: boolean
}

/**
 * Supported icon glyphs for standalone 29x29 MapLibre toggle buttons.
 *
 * @public
 */
export type SceneControlIcon = "sun" | "sky" | "buildings" | "trees" | "roads"

/**
 * DOM handles returned by {@link createControlShell}.
 *
 * @public
 */
export interface ControlShell {
	readonly root: HTMLDivElement
	readonly toggleButton: HTMLButtonElement
	readonly panel: HTMLDivElement
	readonly body: HTMLDivElement
	readonly readout: HTMLSpanElement
	isOpen(): boolean
	setOpen(open: boolean, options?: { readonly restoreFocus?: boolean }): void
	on(event: SceneControlEvent, listener: () => void): void
	off(event: SceneControlEvent, listener: () => void): void
	dispose(): void
}

let controlIDCounter = 0

/**
 * Generates a unique DOM `id` for associating `<label htmlFor>` and `aria-controls`.
 *
 * @public
 */
export function nextControlID(prefix: string): string {
	controlIDCounter += 1

	return `mw-scene-${prefix}-${controlIDCounter}`
}

const openShellClosers = new Set<() => void>()
let activeDragCount = 0

/**
 * Marks whether a pointer drag (such as a timeline handle) is active so outside-click
 * dismissal doesn't close a standalone popover mid-drag.
 *
 * @public
 */
export function setSceneControlDragging(dragging: boolean): void {
	activeDragCount = dragging ? activeDragCount + 1 : Math.max(0, activeDragCount - 1)
}

function createSVGIcon(icon: SceneControlIcon): SVGSVGElement {
	const svg = document.createElementNS(SVG_NS, "svg")
	svg.setAttribute("viewBox", "0 0 20 20")
	svg.setAttribute("width", "16")
	svg.setAttribute("height", "16")
	svg.setAttribute("aria-hidden", "true")
	svg.setAttribute("focusable", "false")
	svg.setAttribute("fill", "none")
	svg.setAttribute("stroke", "currentColor")
	svg.setAttribute("stroke-width", "1.6")
	svg.setAttribute("stroke-linecap", "round")
	svg.setAttribute("stroke-linejoin", "round")

	const addPath = (d: string) => {
		const path = document.createElementNS(SVG_NS, "path")
		path.setAttribute("d", d)
		svg.append(path)
	}

	const addCircle = (cx: number, cy: number, r: number) => {
		const circle = document.createElementNS(SVG_NS, "circle")
		circle.setAttribute("cx", String(cx))
		circle.setAttribute("cy", String(cy))
		circle.setAttribute("r", String(r))
		svg.append(circle)
	}

	if (icon === "sun") {
		addCircle(10, 10, 3.4)

		addPath(
			"M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4"
		)
	} else if (icon === "sky") {
		addPath("M5.5 14.5h9a3 3 0 0 0 .4-5.97 4.5 4.5 0 0 0-8.65-1.18A3.25 3.25 0 0 0 5.5 14.5Z")
	} else if (icon === "buildings") {
		addPath("M3.5 17V6.5l5-2.5V17M8.5 9.5h5.5V17M2.5 17h15M6 8.5v.5M6 11.5v.5M11 12v.5M11 14.5v.5")
	} else if (icon === "trees") {
		addPath("M10 2.5 5.5 9h2.2L4.5 14h11l-3.2-5h2.2L10 2.5ZM10 14v3.5")
	} else {
		addPath("M6.5 3 4 17M13.5 3 16 17M10 4.5v2.5M10 9.5v2.5M10 14.5v2")
	}

	return svg
}

function isNativePopupTarget(target: EventTarget | null): boolean {
	if (!target || typeof target !== "object" || !("tagName" in target)) return false

	const tag = String((target as { tagName?: unknown }).tagName).toUpperCase()

	if (tag === "SELECT") return true

	if (tag === "INPUT") {
		const type = String((target as { type?: unknown }).type ?? "").toLowerCase()

		return type === "date" || type === "color"
	}

	return false
}

/**
 * Returns the resolved default position for a standalone scene control.
 *
 * @public
 */
export function resolveDefaultPosition(position?: ControlCorner): ControlCorner {
	return position ?? DEFAULT_CONTROL_POSITION
}

/**
 * Shared MapLibre `IControl` lifecycle base with `getDefaultPosition()` and event APIs.
 *
 * Handles programmatic open/close, `getContainer()`, `getStore()`, and StrictMode reuse.
 *
 * @public
 */
export abstract class BaseSceneControl {
	readonly #store: SceneLookStore
	readonly #baseOptions: SceneControlBaseOptions
	readonly #listeners: Record<SceneControlEvent, Set<() => void>> = {
		open: new Set(),
		close: new Set(),
	}

	#shell: ControlShell | null = null
	#cleanup: (() => void) | null = null

	protected constructor(store: SceneLookStore, baseOptions: SceneControlBaseOptions) {
		this.#store = store
		this.#baseOptions = baseOptions
	}

	/**
	 * Reports the default MapLibre control corner for `map.addControl(control)`.
	 */
	getDefaultPosition(): ControlCorner {
		return resolveDefaultPosition(this.#baseOptions.defaultPosition)
	}

	/**
	 * Opens the standalone popover panel.
	 */
	open(): void {
		this.#shell?.setOpen(true)
	}

	/**
	 * Closes the standalone popover panel.
	 */
	close(): void {
		this.#shell?.setOpen(false)
	}

	/**
	 * Toggles the standalone popover panel open or closed.
	 */
	toggle(): void {
		if (!this.#shell) return
		this.#shell.setOpen(!this.#shell.isOpen())
	}

	/**
	 * Returns whether the standalone popover panel is open.
	 */
	isOpen(): boolean {
		return this.#shell?.isOpen() ?? false
	}

	/**
	 * Returns the mounted `.mw-scene-ctrl` container, or `null` when detached.
	 */
	getContainer(): HTMLElement | null {
		return this.#shell?.root ?? null
	}

	/**
	 * Returns the `SceneLookStore` backing this control.
	 */
	getStore(): SceneLookStore {
		return this.#store
	}

	/**
	 * Subscribes to `"open"` or `"close"` popover lifecycle events.
	 */
	on(event: SceneControlEvent, listener: () => void): void {
		this.#listeners[event].add(listener)
	}

	/**
	 * Unsubscribes a previously registered popover lifecycle listener.
	 */
	off(event: SceneControlEvent, listener: () => void): void {
		this.#listeners[event].delete(listener)
	}

	/**
	 * Detaches listeners, disposes panel and sync handles, and removes the DOM container.
	 */
	onRemove(): void {
		this.#cleanup?.()
		this.#cleanup = null
		this.#shell?.dispose()
		this.#shell = null
	}

	protected mountShell(
		config: { readonly icon: SceneControlIcon; readonly title: string; readonly testID: string },
		setup: (shell: ControlShell) => () => void
	): HTMLElement {
		this.onRemove()

		const shell = createControlShell({
			...config,
			initialOpen: this.#baseOptions.initialOpen,
			className: this.#baseOptions.className,
			closeOnOutsideClick: this.#baseOptions.closeOnOutsideClick,
		})

		shell.on("open", () => {
			for (const listener of this.#listeners.open) {
				listener()
			}
		})

		shell.on("close", () => {
			for (const listener of this.#listeners.close) {
				listener()
			}
		})

		this.#shell = shell
		this.#cleanup = setup(shell)

		return shell.root
	}
}

/**
 * Builds a MapLibre `maplibregl-ctrl` container with a 29x29 icon toggle and sibling popover.
 *
 * Places the popover outside `.maplibregl-ctrl-group` so MapLibre button rules don't clip it.
 *
 * @public
 */
export function createControlShell(options: {
	readonly icon: SceneControlIcon
	readonly title: string
	readonly testID: string
	readonly initialOpen?: boolean
	readonly className?: string
	readonly closeOnOutsideClick?: boolean
}): ControlShell {
	const root = document.createElement("div")

	root.className = options.className
		? `maplibregl-ctrl mw-scene-ctrl ${options.className}`
		: "maplibregl-ctrl mw-scene-ctrl"

	root.dataset.testid = options.testID

	const buttonGroup = document.createElement("div")
	buttonGroup.className = "maplibregl-ctrl-group"

	const panelID = nextControlID("panel")

	const toggleButton = document.createElement("button")
	toggleButton.type = "button"
	toggleButton.className = "mw-scene-ctrl__toggle"
	toggleButton.title = options.title
	toggleButton.setAttribute("aria-label", options.title)
	toggleButton.setAttribute("aria-controls", panelID)
	toggleButton.append(createSVGIcon(options.icon))
	buttonGroup.append(toggleButton)

	const panel = document.createElement("div")
	panel.id = panelID
	panel.className = "mw-scene-ctrl__panel"
	panel.setAttribute("role", "region")
	panel.setAttribute("aria-label", options.title)

	const header = document.createElement("div")
	header.className = "mw-scene-ctrl__header"

	const titleEl = document.createElement("h3")
	titleEl.className = "mw-scene-ctrl__title"
	titleEl.textContent = options.title

	const headerEnd = document.createElement("div")
	headerEnd.className = "mw-scene-ctrl__header-end"

	const readout = document.createElement("span")
	readout.className = "mw-scene-ctrl__readout"
	readout.setAttribute("aria-live", "polite")

	const closeButton = document.createElement("button")
	closeButton.type = "button"
	closeButton.className = "mw-scene-ctrl__close"
	closeButton.setAttribute("aria-label", `Close ${options.title}`)
	closeButton.title = `Close ${options.title}`
	closeButton.textContent = "×"

	headerEnd.append(readout, closeButton)
	header.append(titleEl, headerEnd)

	const body = document.createElement("div")
	body.className = "mw-scene-ctrl__body"
	panel.append(header, body)
	root.append(buttonGroup, panel)

	const listeners: Record<SceneControlEvent, Set<() => void>> = {
		open: new Set(),
		close: new Set(),
	}

	const emit = (event: SceneControlEvent) => {
		for (const listener of listeners[event]) {
			listener()
		}
	}

	let openState = false
	const closeOnOutsideClick = options.closeOnOutsideClick !== false

	const closeSelf = () => {
		setOpen(false)
	}

	const onDocumentKeyDown = (event: KeyboardEvent) => {
		if (!openState || event.key !== "Escape" || event.defaultPrevented) return

		if (isNativePopupTarget(event.target)) return

		event.preventDefault()
		setOpen(false, { restoreFocus: true })
	}

	const onDocumentPointerDown = (event: PointerEvent) => {
		if (!openState || !closeOnOutsideClick || activeDragCount > 0) return

		const target = event.target

		if (target instanceof Node && root.contains(target)) return

		setOpen(false)
	}

	const detachDocListeners = () => {
		document.removeEventListener("keydown", onDocumentKeyDown)
		document.removeEventListener("pointerdown", onDocumentPointerDown)
	}

	const setOpen = (next: boolean, opts?: { readonly restoreFocus?: boolean }) => {
		const changed = openState !== next
		openState = next
		panel.hidden = !next
		root.dataset.open = String(next)
		toggleButton.setAttribute("aria-expanded", String(next))

		if (next) {
			for (const closeOther of openShellClosers) {
				if (closeOther !== closeSelf) {
					closeOther()
				}
			}

			openShellClosers.add(closeSelf)
			document.addEventListener("keydown", onDocumentKeyDown)

			if (closeOnOutsideClick) {
				document.addEventListener("pointerdown", onDocumentPointerDown)
			}
		} else {
			openShellClosers.delete(closeSelf)
			detachDocListeners()

			if (opts?.restoreFocus) {
				toggleButton.focus()
			}
		}

		if (changed) {
			emit(next ? "open" : "close")
		}
	}

	setOpen(Boolean(options.initialOpen))
	toggleButton.addEventListener("click", () => setOpen(!openState))
	closeButton.addEventListener("click", () => setOpen(false, { restoreFocus: true }))

	return {
		root,
		toggleButton,
		panel,
		body,
		readout,
		isOpen: () => openState,
		setOpen,
		on(event, listener) {
			listeners[event].add(listener)
		},
		off(event, listener) {
			listeners[event].delete(listener)
		},
		dispose() {
			openState = false
			openShellClosers.delete(closeSelf)
			detachDocListeners()
			listeners.open.clear()
			listeners.close.clear()
			root.remove()
		},
	}
}

/**
 * Creates a standalone headless panel body container (with token scope and live readout bar)
 * suitable for mounting inside a host `<MapSheet>` or custom drawer.
 *
 * @public
 */
export function createPanelRoot(options: { readonly testID: string }): {
	readonly root: HTMLDivElement
	readonly readout: HTMLSpanElement
} {
	const root = document.createElement("div")
	root.className = "mw-scene-ctrl mw-scene-ctrl__panel-body"
	root.dataset.testid = options.testID

	const readoutRow = document.createElement("div")
	readoutRow.className = "mw-scene-ctrl__meta-bar"

	const readout = document.createElement("span")
	readout.className = "mw-scene-ctrl__readout"
	readout.setAttribute("aria-live", "polite")

	readoutRow.append(readout)
	root.append(readoutRow)

	return { root, readout }
}

/**
 * Creates a labeled range slider row with paired `<label htmlFor>`, `aria-valuetext`,
 * and live formatted readout.
 *
 * @public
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

	const inputID = nextControlID("slider")

	const labelEl = document.createElement("label")
	labelEl.htmlFor = inputID
	labelEl.textContent = options.label

	const input = document.createElement("input")
	input.id = inputID
	input.type = "range"
	input.min = String(options.min)
	input.max = String(options.max)
	input.step = String(options.step)
	input.value = String(options.value)

	const valEl = document.createElement("span")
	valEl.className = "mw-scene-ctrl__readout"
	const format = options.format ?? ((v: number) => v.toFixed(2))
	const initialText = format(options.value)
	valEl.textContent = initialText
	input.setAttribute("aria-valuetext", initialText)

	input.addEventListener("input", () => {
		const num = Number(input.value)
		const text = format(num)
		valEl.textContent = text
		input.setAttribute("aria-valuetext", text)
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
			const text = format(value)
			input.value = String(value)
			valEl.textContent = text
			input.setAttribute("aria-valuetext", text)
		},
	}
}

/**
 * Creates a labeled `#rrggbb` color swatch row with paired `<label htmlFor>`.
 *
 * @public
 */
export function createColorRow(options: {
	readonly label: string
	readonly value: string
	readonly onInput: (hex: string) => void
}): { readonly row: HTMLDivElement; readonly input: HTMLInputElement; readonly setValue: (hex: string) => void } {
	const row = document.createElement("div")
	row.className = "mw-scene-ctrl__row"

	const inputID = nextControlID("color")

	const labelEl = document.createElement("label")
	labelEl.htmlFor = inputID
	labelEl.textContent = options.label

	const input = document.createElement("input")
	input.id = inputID
	input.type = "color"
	input.value = options.value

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
