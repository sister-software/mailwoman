// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Framework-agnostic MapLibre GL JS geocoder control (`IControl`) with WAI-ARIA 1.2
 * combobox semantics, keyboard navigation, debounced suggestions, map camera flight,
 * marker management, and CSS custom property theming.
 */

import {
	type CarmenFeatureCollection,
	type CarmenGeoJSONFeature,
	createMailwomanGeocoderAPI,
	type MailwomanGeocoderAPIOptions,
	type MapLibreGeocoderAPI,
	type MapLibreGeocoderAPIConfig,
	type MapLibreGeocoderSuggestion,
} from "#api"
import { BBOX_2D_LENGTH } from "#backends"
import { type MapLibreGeocoderMessages, resolveGeocoderMessages } from "#i18n"

/**
 * MapLibre GL JS control corner positions.
 */
export type MapLibreControlPosition = "top-left" | "top-right" | "bottom-left" | "bottom-right"

/**
 * Minimal structural subset of a MapLibre GL JS `Marker` instance.
 */
export interface MapLibreMarkerLike {
	setLngLat(lngLat: [number, number]): MapLibreMarkerLike
	addTo(map: MapLibreMapLike): MapLibreMarkerLike
	remove(): void
}

/**
 * Minimal structural subset of the `maplibre-gl` module namespace needed to construct default markers.
 */
export interface MapLibreNamespaceLike {
	Marker: new (options?: { color?: string }) => MapLibreMarkerLike
}

/**
 * Minimal structural subset of a MapLibre GL JS `Map` instance used by {@link MailwomanGeocoderControl}.
 */
export interface MapLibreMapLike {
	getCenter?(): { lng: number; lat: number }
	flyTo?(options: { center: [number, number]; zoom?: number; duration?: number; essential?: boolean }): void
	jumpTo?(options: { center: [number, number]; zoom?: number }): void
	fitBounds?(
		bounds: [[number, number], [number, number]],
		options?: { padding?: number; maxZoom?: number; duration?: number }
	): void
}

/**
 * Camera flight options applied when a result is selected.
 */
export interface MailwomanFlyToOptions {
	zoom?: number
	duration?: number
	maxZoom?: number
	padding?: number
	essential?: boolean
}

/**
 * Marker appearance options applied when a result is selected.
 */
export interface MailwomanMarkerOptions {
	color?: string
}

/**
 * Event payload map emitted by {@link MailwomanGeocoderControl.on}.
 */
export interface MailwomanGeocoderEventMap {
	result: { feature: CarmenGeoJSONFeature; collection?: CarmenFeatureCollection }
	results: CarmenFeatureCollection
	clear: undefined
	error: Error
	loading: { query: string }
}

/**
 * Configuration for {@link MailwomanGeocoderControl}.
 */
export interface MailwomanGeocoderControlOptions extends MailwomanGeocoderAPIOptions {
	/**
	 * Pre-built {@link MapLibreGeocoderAPI} instance.
	 *
	 * When omitted, the control builds one via {@link createMailwomanGeocoderAPI} from inline backend options.
	 */
	geocoderAPI?: MapLibreGeocoderAPI
	placeholder?: string
	ariaLabel?: string
	locale?: string
	messages?: Partial<MapLibreGeocoderMessages>
	debounceMs?: number
	minLength?: number
	proximity?: "map-center" | [number, number] | false
	flyTo?: boolean | MailwomanFlyToOptions
	marker?: boolean | MailwomanMarkerOptions
	maplibre?: MapLibreNamespaceLike
	createMarker?: (center: [number, number], feature: CarmenGeoJSONFeature, map: MapLibreMapLike) => MapLibreMarkerLike
	showTierBadge?: boolean
	clearOnEscape?: boolean
	defaultPosition?: MapLibreControlPosition
	className?: string
	onResult?: (feature: CarmenGeoJSONFeature, collection?: CarmenFeatureCollection) => void
	onResults?: (collection: CarmenFeatureCollection) => void
	onClear?: () => void
	onError?: (error: Error) => void
	onLoading?: (query: string) => void
}

interface DropdownOption {
	id: string
	primary: string
	subtitle: string | null
	badge: string | null
	suggestion?: MapLibreGeocoderSuggestion
	feature?: CarmenGeoJSONFeature
}

const DEFAULT_DEBOUNCE_MS = 200
const DEFAULT_MIN_LENGTH = 2
const DEFAULT_LIMIT = 5
const DEFAULT_FLY_DURATION_MS = 750
const DEFAULT_FIT_PADDING = 48

let nextControlInstanceID = 1

function isAbortError(error: unknown): boolean {
	return error instanceof Error && error.name === "AbortError"
}

function defaultZoomForFeature(feature: CarmenGeoJSONFeature): number {
	const tier = feature.properties.mailwoman.resolution_tier ?? feature.place_type[0] ?? ""

	if (tier === "address_point" || tier === "interpolated" || tier === "venue") return 16

	if (tier === "street" || tier === "intersection" || tier === "postcode") return 14

	if (tier === "country") return 5

	if (tier === "region" || tier === "macroregion") return 7

	return 11
}

function formatBadge(raw: string | null | undefined): string | null {
	if (!raw) return null

	return raw.replaceAll("_", " ")
}

function isReducedMotionPreferred(): boolean {
	return (
		typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches
	)
}

function suggestionToFallbackFeature(suggestion: MapLibreGeocoderSuggestion): CarmenGeoJSONFeature | null {
	if (!suggestion.center) return null

	const [lon, lat] = suggestion.center
	const placeName = suggestion.subtitle ? `${suggestion.text}, ${suggestion.subtitle}` : suggestion.text

	return {
		id: suggestion.placeId ?? `mailwoman:suggestion:${lon},${lat}`,
		type: "Feature",
		place_type: [suggestion.placetype ?? "place"],
		text: suggestion.text,
		place_name: placeName,
		center: [lon, lat],
		geometry: {
			type: "Point",
			coordinates: [lon, lat],
		},
		properties: {
			country_code: suggestion.countryCode ?? null,
			placetype: suggestion.placetype ?? null,
			subtitle: suggestion.subtitle ?? null,
			mailwoman: {
				resolution_tier: null,
				epistemic_status: null,
				coordinate_source: null,
				placement: null,
				place_id: suggestion.placeId ?? null,
			},
		},
	}
}

function createSearchIcon(doc: Document): SVGSVGElement {
	const svgNS = "http://www.w3.org/2000/svg"
	const svg = doc.createElementNS(svgNS, "svg")
	svg.setAttribute("viewBox", "0 0 20 20")
	svg.setAttribute("width", "16")
	svg.setAttribute("height", "16")
	svg.setAttribute("fill", "none")
	svg.setAttribute("stroke", "currentColor")
	svg.setAttribute("stroke-width", "1.75")
	svg.setAttribute("stroke-linecap", "round")
	svg.setAttribute("stroke-linejoin", "round")
	svg.setAttribute("aria-hidden", "true")
	svg.setAttribute("class", "mw-geocoder-icon")

	const circle = doc.createElementNS(svgNS, "circle")
	circle.setAttribute("cx", "9")
	circle.setAttribute("cy", "9")
	circle.setAttribute("r", "5.75")

	const path = doc.createElementNS(svgNS, "path")
	path.setAttribute("d", "M13.5 13.5L17 17")

	svg.append(circle, path)

	return svg
}

function createClearIcon(doc: Document): SVGSVGElement {
	const svgNS = "http://www.w3.org/2000/svg"
	const svg = doc.createElementNS(svgNS, "svg")
	svg.setAttribute("viewBox", "0 0 20 20")
	svg.setAttribute("width", "14")
	svg.setAttribute("height", "14")
	svg.setAttribute("fill", "none")
	svg.setAttribute("stroke", "currentColor")
	svg.setAttribute("stroke-width", "2")
	svg.setAttribute("stroke-linecap", "round")
	svg.setAttribute("aria-hidden", "true")

	const path = doc.createElementNS(svgNS, "path")
	path.setAttribute("d", "M5.5 5.5L14.5 14.5M14.5 5.5L5.5 14.5")
	svg.append(path)

	return svg
}

/**
 * Framework-agnostic MapLibre GL JS `IControl` for address search and place autocomplete.
 */
export class MailwomanGeocoderControl {
	readonly #api: MapLibreGeocoderAPI
	readonly #options: MailwomanGeocoderControlOptions
	readonly #instanceID: number
	readonly #listboxID: string
	readonly #listeners: {
		[K in keyof MailwomanGeocoderEventMap]: Set<(payload: MailwomanGeocoderEventMap[K]) => void>
	} = {
		result: new Set(),
		results: new Set(),
		clear: new Set(),
		error: new Set(),
		loading: new Set(),
	}

	#map: MapLibreMapLike | null = null
	#container: HTMLElement | null = null
	#input: HTMLInputElement | null = null
	#clearButton: HTMLButtonElement | null = null
	#spinner: HTMLSpanElement | null = null
	#listbox: HTMLUListElement | null = null
	#statusRegion: HTMLDivElement | null = null
	#marker: MapLibreMarkerLike | null = null

	#optionsList: DropdownOption[] = []
	#activeIndex = -1
	#isOpen = false
	#debounceTimer: ReturnType<typeof setTimeout> | null = null
	#abortController: AbortController | null = null
	#documentClickHandler: ((event: MouseEvent) => void) | null = null

	constructor(options: MailwomanGeocoderControlOptions) {
		this.#options = options
		this.#api = options.geocoderAPI ?? createMailwomanGeocoderAPI(options)
		this.#instanceID = nextControlInstanceID++
		this.#listboxID = `mw-geocoder-listbox-${this.#instanceID}`
	}

	/**
	 * Default corner position used when `map.addControl(control)` omits a position argument.
	 */
	getDefaultPosition(): MapLibreControlPosition {
		return this.#options.defaultPosition ?? "top-left"
	}

	/**
	 * Register a listener for a geocoder lifecycle event.
	 */
	on<K extends keyof MailwomanGeocoderEventMap>(
		event: K,
		listener: (payload: MailwomanGeocoderEventMap[K]) => void
	): this {
		this.#listeners[event].add(listener)

		return this
	}

	/**
	 * Remove a previously registered listener.
	 */
	off<K extends keyof MailwomanGeocoderEventMap>(
		event: K,
		listener: (payload: MailwomanGeocoderEventMap[K]) => void
	): this {
		this.#listeners[event].delete(listener)

		return this
	}

	/**
	 * Mount the control onto a MapLibre map and return its unattached DOM container.
	 */
	onAdd(map: MapLibreMapLike): HTMLElement {
		this.#map = map
		const doc = globalThis.document

		const container = doc.createElement("div")

		container.className = ["maplibregl-ctrl", "mw-geocoder", this.#options.className]
			.filter((name): name is string => typeof name === "string" && name.length > 0)
			.join(" ")

		const inputRow = doc.createElement("div")
		inputRow.className = "mw-geocoder-input-wrap"

		const icon = createSearchIcon(doc)

		const localized = resolveGeocoderMessages(this.#options.locale, this.#options.messages)
		const input = doc.createElement("input")
		input.type = "text"
		input.className = "mw-geocoder-input"
		input.placeholder = this.#options.placeholder ?? localized.placeholder
		input.autocomplete = "off"
		input.spellcheck = false
		input.setAttribute("role", "combobox")
		input.setAttribute("aria-autocomplete", "list")
		input.setAttribute("aria-expanded", "false")
		input.setAttribute("aria-controls", this.#listboxID)
		input.setAttribute("aria-label", this.#options.ariaLabel ?? localized.ariaLabel)

		const spinner = doc.createElement("span")
		spinner.className = "mw-geocoder-spinner"
		spinner.setAttribute("aria-hidden", "true")
		spinner.hidden = true

		const clearButton = doc.createElement("button")
		clearButton.type = "button"
		clearButton.className = "mw-geocoder-clear"
		clearButton.setAttribute("aria-label", localized.clearLabel)
		clearButton.hidden = true
		clearButton.append(createClearIcon(doc))

		inputRow.append(icon, input, spinner, clearButton)

		const listbox = doc.createElement("ul")
		listbox.id = this.#listboxID
		listbox.className = "mw-geocoder-listbox"
		listbox.setAttribute("role", "listbox")
		listbox.setAttribute("aria-label", localized.resultsLabel)
		listbox.hidden = true

		const statusRegion = doc.createElement("div")
		statusRegion.className = "mw-geocoder-sr-only"
		statusRegion.setAttribute("role", "status")
		statusRegion.setAttribute("aria-live", "polite")
		statusRegion.setAttribute("aria-atomic", "true")

		container.append(inputRow, listbox, statusRegion)

		input.addEventListener("input", () => this.#handleInput())
		input.addEventListener("keydown", (event) => this.#handleKeyDown(event))

		input.addEventListener("focus", () => {
			if (this.#optionsList.length) {
				this.#openDropdown()
			}
		})

		clearButton.addEventListener("click", () => {
			this.clear()
			input.focus()
		})

		this.#documentClickHandler = (event: MouseEvent) => {
			if (!container.contains(event.target as Node | null)) {
				this.#closeDropdown()
			}
		}

		doc.addEventListener("click", this.#documentClickHandler)

		this.#container = container
		this.#input = input
		this.#clearButton = clearButton
		this.#spinner = spinner
		this.#listbox = listbox
		this.#statusRegion = statusRegion

		return container
	}

	/**
	 * Detach the control from the map, cancel pending requests, remove listeners, and clear any marker.
	 */
	onRemove(): void {
		this.#cancelPending()

		if (this.#documentClickHandler && globalThis.document !== undefined) {
			globalThis.document.removeEventListener("click", this.#documentClickHandler)
		}

		this.#documentClickHandler = null
		this.#removeMarker()
		this.#container?.remove()
		this.#container = null
		this.#input = null
		this.#clearButton = null
		this.#spinner = null
		this.#listbox = null
		this.#statusRegion = null
		this.#map = null
		this.#optionsList = []
		this.#activeIndex = -1
		this.#isOpen = false
	}

	/**
	 * Return the mounted container element, or `null` before `onAdd` / after `onRemove`.
	 */
	getContainer(): HTMLElement | null {
		return this.#container
	}

	/**
	 * Move keyboard focus to the combobox input.
	 */
	focus(): void {
		this.#input?.focus()
	}

	/**
	 * Update the input value without submitting a geocode request.
	 */
	setInput(value: string): void {
		if (this.#input) {
			this.#input.value = value
		}

		this.#syncClearButton()
	}

	/**
	 * Clear the input, dropdown, pending requests, and map marker, then emit `clear`.
	 */
	clear(): void {
		this.#cancelPending()

		if (this.#input) {
			this.#input.value = ""
		}

		this.#optionsList = []
		this.#activeIndex = -1
		this.#closeDropdown()
		this.#renderOptions()
		this.#removeMarker()
		this.#syncClearButton()
		this.#announce("")
		this.#emit("clear", undefined)
		this.#options.onClear?.()
	}

	/**
	 * Execute a forward geocode for `input`, selecting the top result when found.
	 */
	async query(input: string): Promise<CarmenFeatureCollection> {
		const trimmed = input.trim()
		this.setInput(input)

		if (!trimmed) {
			return { type: "FeatureCollection", features: [] }
		}

		return this.#submitForwardGeocode(trimmed)
	}

	#emit<K extends keyof MailwomanGeocoderEventMap>(event: K, payload: MailwomanGeocoderEventMap[K]): void {
		for (const listener of this.#listeners[event]) {
			listener(payload)
		}
	}

	#syncClearButton(): void {
		if (!this.#clearButton || !this.#input) return
		this.#clearButton.hidden = this.#input.value.length === 0
	}

	#setLoading(loading: boolean): void {
		if (this.#spinner) {
			this.#spinner.hidden = !loading
		}

		if (this.#container) {
			this.#container.classList.toggle("mw-geocoder-loading", loading)
		}
	}

	#announce(message: string): void {
		if (this.#statusRegion) {
			this.#statusRegion.textContent = message
		}
	}

	#cancelPending(): void {
		if (this.#debounceTimer != null) {
			clearTimeout(this.#debounceTimer)
			this.#debounceTimer = null
		}

		if (this.#abortController) {
			this.#abortController.abort()
			this.#abortController = null
		}

		this.#setLoading(false)
	}

	#buildRequestConfig(query: string, signal: AbortSignal): MapLibreGeocoderAPIConfig {
		const proximityOption = this.#options.proximity ?? "map-center"
		let proximity: [number, number] | undefined

		if (proximityOption === "map-center") {
			const center = this.#map?.getCenter?.()

			if (center && Number.isFinite(center.lng) && Number.isFinite(center.lat)) {
				proximity = [center.lng, center.lat]
			}
		} else if (Array.isArray(proximityOption)) {
			proximity = proximityOption
		}

		return {
			query,
			limit: this.#options.limit ?? DEFAULT_LIMIT,
			...(proximity ? { proximity } : {}),
			...(this.#options.countries?.length ? { countries: this.#options.countries } : {}),
			signal,
		}
	}

	#handleInput(): void {
		this.#syncClearButton()
		const raw = this.#input?.value ?? ""
		const trimmed = raw.trim()

		if (this.#debounceTimer != null) {
			clearTimeout(this.#debounceTimer)
			this.#debounceTimer = null
		}

		if (!trimmed) {
			this.#cancelPending()
			this.#optionsList = []
			this.#activeIndex = -1
			this.#closeDropdown()
			this.#renderOptions()

			return
		}

		const minLength = this.#options.minLength ?? DEFAULT_MIN_LENGTH

		if (trimmed.length < minLength) {
			this.#optionsList = []
			this.#activeIndex = -1
			this.#closeDropdown()
			this.#renderOptions()

			return
		}

		const debounceMs = this.#options.debounceMs ?? DEFAULT_DEBOUNCE_MS

		this.#debounceTimer = setTimeout(() => {
			this.#debounceTimer = null
			void this.#fetchSuggestions(trimmed)
		}, debounceMs)
	}

	async #fetchSuggestions(query: string): Promise<void> {
		if (!this.#api.getSuggestions) return

		this.#abortController?.abort()
		const controller = new AbortController()
		this.#abortController = controller
		this.#setLoading(true)
		this.#emit("loading", { query })
		this.#options.onLoading?.(query)

		try {
			const response = await this.#api.getSuggestions(this.#buildRequestConfig(query, controller.signal))

			if (controller.signal.aborted) return

			this.#optionsList = response.suggestions.map((suggestion, index) => ({
				id: `${this.#listboxID}-option-${index}`,
				primary: suggestion.text,
				subtitle: suggestion.subtitle ?? null,
				badge: formatBadge(suggestion.placetype),
				suggestion,
			}))

			this.#activeIndex = -1
			this.#renderOptions()

			if (this.#optionsList.length) {
				this.#openDropdown()
				this.#announce(`${this.#optionsList.length} suggestions available.`)
			} else {
				this.#closeDropdown()
			}
		} catch (error) {
			if (isAbortError(error) || controller.signal.aborted) return
			const err = error instanceof Error ? error : new Error(String(error))
			this.#emit("error", err)
			this.#options.onError?.(err)
			this.#announce("Search suggestions failed.")
		} finally {
			if (this.#abortController === controller) {
				this.#abortController = null
				this.#setLoading(false)
			}
		}
	}

	async #submitForwardGeocode(query: string): Promise<CarmenFeatureCollection> {
		this.#cancelPending()
		const controller = new AbortController()
		this.#abortController = controller
		this.#setLoading(true)
		this.#emit("loading", { query })
		this.#options.onLoading?.(query)

		try {
			const collection = await this.#api.forwardGeocode(this.#buildRequestConfig(query, controller.signal))

			if (controller.signal.aborted) {
				return { type: "FeatureCollection", features: [] }
			}

			this.#emit("results", collection)
			this.#options.onResults?.(collection)

			if (collection.features.length) {
				this.#selectFeature(collection.features[0]!, collection)
			} else {
				this.#optionsList = []
				this.#activeIndex = -1
				this.#renderEmptyState("No matching address or place found.")
				this.#openDropdown()
				this.#announce("No matching address or place found.")
			}

			return collection
		} catch (error) {
			if (isAbortError(error) || controller.signal.aborted) {
				return { type: "FeatureCollection", features: [] }
			}

			const err = error instanceof Error ? error : new Error(String(error))
			this.#emit("error", err)
			this.#options.onError?.(err)
			this.#renderEmptyState(err.message)
			this.#openDropdown()
			this.#announce(`Search error: ${err.message}`)

			return { type: "FeatureCollection", features: [] }
		} finally {
			if (this.#abortController === controller) {
				this.#abortController = null
				this.#setLoading(false)
			}
		}
	}

	async #chooseOption(option: DropdownOption): Promise<void> {
		if (option.feature) {
			this.#selectFeature(option.feature)

			return
		}

		const suggestion = option.suggestion

		if (!suggestion) return

		this.setInput(suggestion.text)
		this.#closeDropdown()
		this.#cancelPending()

		const controller = new AbortController()
		this.#abortController = controller
		this.#setLoading(true)

		try {
			const collection = await this.#api.forwardGeocode(this.#buildRequestConfig(suggestion.text, controller.signal))

			if (controller.signal.aborted) return

			this.#emit("results", collection)
			this.#options.onResults?.(collection)

			const top = collection.features[0] ?? suggestionToFallbackFeature(suggestion)

			if (top) {
				this.#selectFeature(top, collection.features.length ? collection : undefined)
			} else {
				this.#announce("No coordinates found for the selected suggestion.")
			}
		} catch (error) {
			if (isAbortError(error) || controller.signal.aborted) return

			const fallback = suggestionToFallbackFeature(suggestion)

			if (fallback) {
				this.#selectFeature(fallback)
			} else {
				const err = error instanceof Error ? error : new Error(String(error))
				this.#emit("error", err)
				this.#options.onError?.(err)
			}
		} finally {
			if (this.#abortController === controller) {
				this.#abortController = null
				this.#setLoading(false)
			}
		}
	}

	#selectFeature(feature: CarmenGeoJSONFeature, collection?: CarmenFeatureCollection): void {
		this.setInput(feature.place_name)
		this.#optionsList = []
		this.#activeIndex = -1
		this.#closeDropdown()
		this.#renderOptions()
		this.#flyToFeature(feature)
		this.#placeMarker(feature)
		this.#announce(`Selected ${feature.place_name}.`)
		this.#emit("result", { feature, ...(collection ? { collection } : {}) })
		this.#options.onResult?.(feature, collection)
	}

	#flyToFeature(feature: CarmenGeoJSONFeature): void {
		const map = this.#map
		const flyOption = this.#options.flyTo ?? true

		if (!map || flyOption === false) return

		const config: MailwomanFlyToOptions = typeof flyOption === "object" ? flyOption : {}
		const reduced = isReducedMotionPreferred()

		if (feature.bbox?.length === BBOX_2D_LENGTH && map.fitBounds) {
			map.fitBounds(
				[
					[feature.bbox[0], feature.bbox[1]],
					[feature.bbox[2], feature.bbox[3]],
				],
				{
					padding: config.padding ?? DEFAULT_FIT_PADDING,
					maxZoom: config.maxZoom ?? config.zoom ?? defaultZoomForFeature(feature),
					duration: reduced ? 0 : (config.duration ?? DEFAULT_FLY_DURATION_MS),
				}
			)

			return
		}

		const targetZoom = config.zoom ?? defaultZoomForFeature(feature)

		if (reduced && map.jumpTo) {
			map.jumpTo({ center: feature.center, zoom: targetZoom })
		} else if (map.flyTo) {
			map.flyTo({
				center: feature.center,
				zoom: targetZoom,
				duration: config.duration ?? DEFAULT_FLY_DURATION_MS,
				...(config.essential != null ? { essential: config.essential } : {}),
			})
		}
	}

	#placeMarker(feature: CarmenGeoJSONFeature): void {
		const map = this.#map
		const markerOption = this.#options.marker ?? true

		this.#removeMarker()

		if (!map || markerOption === false) return

		if (this.#options.createMarker) {
			this.#marker = this.#options.createMarker(feature.center, feature, map)

			return
		}

		const MarkerCtor = this.#options.maplibre?.Marker

		if (!MarkerCtor) return

		const markerConfig: MailwomanMarkerOptions = typeof markerOption === "object" ? markerOption : {}

		this.#marker = new MarkerCtor(markerConfig.color ? { color: markerConfig.color } : undefined)
			.setLngLat(feature.center)
			.addTo(map)
	}

	#removeMarker(): void {
		this.#marker?.remove()
		this.#marker = null
	}

	#handleKeyDown(event: KeyboardEvent): void {
		switch (event.key) {
			case "ArrowDown": {
				if (!this.#optionsList.length) return
				event.preventDefault()

				if (!this.#isOpen) {
					this.#openDropdown()
				}

				const next = this.#activeIndex < this.#optionsList.length - 1 ? this.#activeIndex + 1 : 0
				this.#setActiveIndex(next)

				return
			}

			case "ArrowUp": {
				if (!this.#optionsList.length) return
				event.preventDefault()

				if (!this.#isOpen) {
					this.#openDropdown()
				}

				const prev = this.#activeIndex > 0 ? this.#activeIndex - 1 : this.#optionsList.length - 1
				this.#setActiveIndex(prev)

				return
			}

			case "Enter": {
				event.preventDefault()

				if (this.#isOpen && this.#activeIndex >= 0 && this.#optionsList[this.#activeIndex]) {
					void this.#chooseOption(this.#optionsList[this.#activeIndex]!)

					return
				}

				const value = this.#input?.value.trim() ?? ""

				if (value) {
					void this.#submitForwardGeocode(value)
				}

				return
			}

			case "Escape": {
				if (this.#isOpen) {
					event.preventDefault()
					this.#closeDropdown()

					return
				}

				if (this.#options.clearOnEscape !== false && this.#input?.value) {
					event.preventDefault()
					this.clear()
				}

				break
			}

			default:
				break
		}
	}

	#setActiveIndex(index: number): void {
		this.#activeIndex = index

		if (!this.#listbox || !this.#input) return

		const items = this.#listbox.querySelectorAll<HTMLLIElement>('[role="option"]')

		items.forEach((item, idx) => {
			const active = idx === index
			item.setAttribute("aria-selected", active ? "true" : "false")
			item.classList.toggle("mw-geocoder-option-active", active)

			if (active && typeof item.scrollIntoView === "function") {
				item.scrollIntoView({ block: "nearest" })
			}
		})

		const activeOption = index >= 0 ? this.#optionsList[index] : undefined

		if (activeOption) {
			this.#input.setAttribute("aria-activedescendant", activeOption.id)
		} else {
			this.#input.removeAttribute("aria-activedescendant")
		}
	}

	#openDropdown(): void {
		if (!this.#listbox || !this.#input) return
		this.#isOpen = true
		this.#listbox.hidden = false
		this.#input.setAttribute("aria-expanded", "true")
	}

	#closeDropdown(): void {
		if (!this.#listbox || !this.#input) return
		this.#isOpen = false
		this.#activeIndex = -1
		this.#listbox.hidden = true
		this.#input.setAttribute("aria-expanded", "false")
		this.#input.removeAttribute("aria-activedescendant")
	}

	#renderEmptyState(message: string): void {
		if (!this.#listbox) return
		const doc = this.#listbox.ownerDocument
		this.#listbox.replaceChildren()

		const li = doc.createElement("li")
		li.className = "mw-geocoder-empty"
		li.textContent = message
		this.#listbox.append(li)
	}

	#renderOptions(): void {
		if (!this.#listbox) return
		const doc = this.#listbox.ownerDocument
		this.#listbox.replaceChildren()

		const showBadge = this.#options.showTierBadge !== false

		for (const [index, option] of this.#optionsList.entries()) {
			const li = doc.createElement("li")
			li.id = option.id
			li.className = "mw-geocoder-option"
			li.setAttribute("role", "option")
			li.setAttribute("aria-selected", index === this.#activeIndex ? "true" : "false")

			const textCol = doc.createElement("span")
			textCol.className = "mw-geocoder-option-text"

			const primary = doc.createElement("span")
			primary.className = "mw-geocoder-option-primary"
			primary.textContent = option.primary
			textCol.append(primary)

			if (option.subtitle) {
				const subtitle = doc.createElement("span")
				subtitle.className = "mw-geocoder-option-subtitle"
				subtitle.textContent = option.subtitle
				textCol.append(subtitle)
			}

			li.append(textCol)

			if (showBadge && option.badge) {
				const badge = doc.createElement("span")
				badge.className = "mw-geocoder-option-badge"
				badge.textContent = option.badge
				li.append(badge)
			}

			li.addEventListener("mouseenter", () => this.#setActiveIndex(index))

			li.addEventListener("mousedown", (event) => {
				event.preventDefault()
			})

			li.addEventListener("click", () => {
				void this.#chooseOption(option)
			})

			this.#listbox.append(li)
		}
	}
}
