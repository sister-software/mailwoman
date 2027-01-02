// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Arbitrated runtime MapLibre style coordinator for Earth.
 *
 * Centralizes:
 * - Layered imperative visibility leases (`user-toggle` combined with WebGL2 takeovers)
 *   so visibility toggles never invoke `global-state` source reloads or overwrite each other.
 * - Composable filter clauses (`baseFilter` combined with per-owner predicates)
 *   so `LayerToggleControl` and `landmarks/bridge-suppression.ts` compose without conflict.
 * - Fine-grained `(layerID, paintProperty)`, `(layerID, layoutProperty)`, and zoom-range claims
 *   so Look Dev style diffs never clobber runtime controllers while leaving unclaimed properties
 *   on the same layer free (such as `land_texture` brightness/contrast/saturation bindings).
 * - Slot-anchor lookup (`beforeSlot`) backed by `metadata["mailwoman:slot"]` and Mapbox Standard aliases.
 */

import {
	EARTH_SLOT_METADATA_KEY,
	EARTH_SLOTS,
	type EarthSlot,
	type EarthSlotKey,
	resolveEarthSlot,
} from "@mailwoman/cartographer/base/layers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, Map as MapLibreMap } from "maplibre-gl"

import { findFirstSymbolLayer } from "./mercator-world.ts"

/**
 * Owner key used by `LayerToggleControl` for user-driven layer visibility leases.
 */
export const USER_TOGGLE_VISIBILITY_OWNER = "user-toggle"

/**
 * Minimal MapLibre surface required by {@linkcode RuntimeStyleCoordinator}.
 */
export interface RuntimeStyleMap {
	getLayer(id: string): unknown
	getSource?(id: string): unknown
	getStyle?(): { layers?: readonly LayerSpecification[] } | undefined
	getLayoutProperty?(layerID: string, name: string): unknown
	setLayoutProperty?(layerID: string, name: string, value: unknown): unknown
	getPaintProperty?(layerID: string, name: string): unknown
	setPaintProperty?(layerID: string, name: string, value: unknown): unknown
	getFilter?(layerID: string): FilterSpecification | void | null | undefined
	setFilter?(layerID: string, filter?: FilterSpecification | null): unknown
	setLayerZoomRange?(layerID: string, minzoom: number, maxzoom: number): unknown
	on?(type: "style.load", listener: () => void): unknown
	off?(type: "style.load", listener: () => void): unknown
}

/**
 * Listener invoked when a layer's effective or user visibility changes.
 */
export type VisibilityChangeListener = (visible: boolean, layerID: string) => void

/**
 * Options for {@linkcode RuntimeStyleCoordinator.beforeSlot}.
 */
export interface BeforeSlotOptions {
	/**
	 * Layer IDs to insert ahead of before falling back to the target slot.
	 */
	readonly beforeExistingIDs?: ReadonlySet<string>
	/**
	 * Layer ID prefixes to insert ahead of before falling back to the target slot.
	 */
	readonly beforePrefixes?: readonly string[]
}

function propertyClaimKey(layerID: string, property: string): string {
	return `${layerID}\0${property}`
}

function composeFilterExpressions(
	baseFilter: FilterSpecification | undefined,
	clauses: readonly FilterSpecification[]
): FilterSpecification | undefined {
	if (!clauses.length) return baseFilter

	if (baseFilter) {
		return [
			"all",
			baseFilter as ExpressionSpecification,
			...(clauses as ExpressionSpecification[]),
		] as FilterSpecification
	}

	if (clauses.length === 1) return clauses[0]

	return ["all", ...(clauses as ExpressionSpecification[])] as FilterSpecification
}

/**
 * Per-map coordinator arbitrating visibility leases, composed filters, paint/layout/zoom
 * claims, and slot-anchor lookups across all Earth runtime controllers.
 */
export class RuntimeStyleCoordinator {
	readonly #map: RuntimeStyleMap
	readonly #baselineVisibility = new Map<string, boolean>()
	readonly #appliedVisibility = new Map<string, boolean>()
	readonly #visibilityLeases = new Map<string, Map<string, boolean>>()
	readonly #visibilityListeners = new Map<string, Set<VisibilityChangeListener>>()
	readonly #baseFilters = new Map<string, FilterSpecification | undefined>()
	readonly #filterClauses = new Map<string, Map<string, FilterSpecification>>()
	readonly #appliedFilters = new Map<string, string>()
	readonly #paintClaims = new Map<string, Set<string>>()
	readonly #layoutClaims = new Map<string, Set<string>>()
	readonly #zoomRangeClaims = new Map<string, Set<string>>()

	#styleLoadAttached = false

	constructor(map: RuntimeStyleMap) {
		this.#map = map
	}

	readonly #onStyleLoad = (): void => {
		this.resetForStyleReload()
	}

	#syncStyleLoadListener(): void {
		const hasState =
			this.#baselineVisibility.size > 0 ||
			this.#visibilityLeases.size > 0 ||
			this.#visibilityListeners.size > 0 ||
			this.#baseFilters.size > 0 ||
			this.#filterClauses.size > 0 ||
			this.#paintClaims.size > 0 ||
			this.#layoutClaims.size > 0 ||
			this.#zoomRangeClaims.size > 0

		if (hasState && !this.#styleLoadAttached) {
			this.#map.on?.("style.load", this.#onStyleLoad)
			this.#styleLoadAttached = true
		} else if (!hasState && this.#styleLoadAttached) {
			this.#map.off?.("style.load", this.#onStyleLoad)
			this.#styleLoadAttached = false
		}
	}

	/**
	 * Clears cached style baselines after MapLibre reloads a style from scratch.
	 */
	resetForStyleReload(): void {
		this.#baselineVisibility.clear()
		this.#appliedVisibility.clear()
		this.#baseFilters.clear()
		this.#appliedFilters.clear()
	}

	// #region Visibility Leases

	/**
	 * Records `owner`'s visibility lease on `layerID` and applies the arbitrated visibility imperatively.
	 *
	 * Any lease with `visible === false` hides the layer.
	 * When all leases are `true` or cleared, the layer returns to visible or its captured baseline.
	 */
	setVisibilityLease(owner: string, layerID: string, visible: boolean): void {
		let leases = this.#visibilityLeases.get(layerID)

		if (!leases) {
			leases = new Map()
			this.#visibilityLeases.set(layerID, leases)
		}

		if (!this.#baselineVisibility.has(layerID)) {
			this.#baselineVisibility.set(layerID, this.#readCurrentLayerVisibility(layerID))
		}

		const prevLease = leases.get(owner)
		leases.set(owner, visible)

		if (prevLease === visible && this.#appliedVisibility.has(layerID)) {
			return
		}

		this.#applyVisibility(layerID)
		this.#syncStyleLoadListener()
	}

	/**
	 * Convenience wrapper setting the `"user-toggle"` visibility lease for `LayerToggleControl`.
	 */
	setUserVisibility(layerID: string, visible: boolean): void {
		this.setVisibilityLease(USER_TOGGLE_VISIBILITY_OWNER, layerID, visible)
	}

	/**
	 * Returns the user's explicit visibility preference for `layerID`, if set.
	 */
	getUserVisibility(layerID: string): boolean | undefined {
		return this.#visibilityLeases.get(layerID)?.get(USER_TOGGLE_VISIBILITY_OWNER)
	}

	/**
	 * Releases `owner`'s visibility lease on `layerID` and reapplies the remaining leases or baseline.
	 */
	clearVisibilityLease(owner: string, layerID: string): void {
		const leases = this.#visibilityLeases.get(layerID)

		if (!leases?.delete(owner)) return

		if (!leases.size) {
			this.#visibilityLeases.delete(layerID)
		}

		this.#applyVisibility(layerID)
		this.#syncStyleLoadListener()
	}

	/**
	 * Releases every visibility lease held by `owner`.
	 */
	clearOwnerVisibilityLeases(owner: string): void {
		const affected: string[] = []

		for (const [layerID, leases] of this.#visibilityLeases) {
			if (leases.delete(owner)) {
				affected.push(layerID)

				if (!leases.size) {
					this.#visibilityLeases.delete(layerID)
				}
			}
		}

		for (const layerID of affected) {
			this.#applyVisibility(layerID)
		}

		this.#syncStyleLoadListener()
	}

	/**
	 * Computes the arbitrated visibility of `layerID` given all active leases and its baseline.
	 */
	getEffectiveVisibility(layerID: string): boolean {
		const leases = this.#visibilityLeases.get(layerID)

		if (!leases || !leases.size) {
			return this.#baselineVisibility.get(layerID) ?? this.#readCurrentLayerVisibility(layerID)
		}

		for (const visible of leases.values()) {
			if (!visible) return false
		}

		return true
	}

	/**
	 * Subscribes to arbitrated visibility changes for `layerID`.
	 */
	onVisibilityChange(layerID: string, listener: VisibilityChangeListener): () => void {
		let listeners = this.#visibilityListeners.get(layerID)

		if (!listeners) {
			listeners = new Set()
			this.#visibilityListeners.set(layerID, listeners)
		}

		listeners.add(listener)
		this.#syncStyleLoadListener()

		return () => {
			listeners?.delete(listener)

			if (listeners && !listeners.size) {
				this.#visibilityListeners.delete(layerID)
			}

			this.#syncStyleLoadListener()
		}
	}

	#readCurrentLayerVisibility(layerID: string): boolean {
		try {
			if (this.#map.getLayer(layerID) && this.#map.getLayoutProperty) {
				return this.#map.getLayoutProperty(layerID, "visibility") !== "none"
			}
		} catch {
			// Default to visible when layout lookup is unavailable.
		}

		return true
	}

	#applyVisibility(layerID: string): void {
		const effective = this.getEffectiveVisibility(layerID)
		const prevApplied = this.#appliedVisibility.get(layerID)
		const hasLayer = Boolean(this.#map.getLayer(layerID))

		if (hasLayer) {
			const needsWrite =
				prevApplied === undefined ? this.#readCurrentLayerVisibility(layerID) !== effective : prevApplied !== effective

			if (needsWrite && this.#map.setLayoutProperty) {
				try {
					this.#map.setLayoutProperty(layerID, "visibility", effective ? "visible" : "none")
				} catch {
					// Skip layout writes while MapLibre tears down or reloads a style.
					return
				}
			}

			this.#appliedVisibility.set(layerID, effective)
		}

		if (prevApplied === effective) return

		const listeners = this.#visibilityListeners.get(layerID)

		if (listeners) {
			for (const listener of listeners) {
				listener(effective, layerID)
			}
		}
	}

	// #endregion

	// #region Composable Filters

	/**
	 * Records (or updates) a layer's style baseline filter and reapplies any active owner clauses over it.
	 */
	setBaseFilter(layerID: string, baseFilter: FilterSpecification | undefined): void {
		this.#baseFilters.set(layerID, baseFilter)
		this.#applyFilter(layerID)
		this.#syncStyleLoadListener()
	}

	/**
	 * Sets or replaces `owner`'s filter predicate on `layerID` and applies the combined filter to the map.
	 */
	setFilterClause(owner: string, layerID: string, clause: FilterSpecification | undefined): void {
		if (!clause) {
			this.clearFilterClause(owner, layerID)

			return
		}

		this.#captureBaseFilterIfMissing(layerID)

		let clauses = this.#filterClauses.get(layerID)

		if (!clauses) {
			clauses = new Map()
			this.#filterClauses.set(layerID, clauses)
		}

		clauses.set(owner, clause)
		this.#applyFilter(layerID)
		this.#syncStyleLoadListener()
	}

	/**
	 * Clears `owner`'s filter predicate on `layerID` and reapplies the remaining clauses or baseline.
	 */
	clearFilterClause(owner: string, layerID: string): void {
		const clauses = this.#filterClauses.get(layerID)

		if (!clauses?.delete(owner)) return

		if (!clauses.size) {
			this.#filterClauses.delete(layerID)
		}

		this.#applyFilter(layerID)
		this.#syncStyleLoadListener()
	}

	/**
	 * Clears every filter predicate held by `owner` across all layers.
	 */
	clearOwnerFilters(owner: string): void {
		const affected: string[] = []

		for (const [layerID, clauses] of this.#filterClauses) {
			if (clauses.delete(owner)) {
				affected.push(layerID)

				if (!clauses.size) {
					this.#filterClauses.delete(layerID)
				}
			}
		}

		for (const layerID of affected) {
			this.#applyFilter(layerID)
		}

		this.#syncStyleLoadListener()
	}

	#captureBaseFilterIfMissing(layerID: string): void {
		if (this.#baseFilters.has(layerID)) return

		try {
			const existing = this.#map.getFilter?.(layerID)
			this.#baseFilters.set(layerID, existing ?? undefined)
		} catch {
			this.#baseFilters.set(layerID, undefined)
		}
	}

	#applyFilter(layerID: string): void {
		if (!this.#map.getLayer(layerID) || !this.#map.setFilter) return

		const baseFilter = this.#baseFilters.get(layerID)
		const clauses = this.#filterClauses.get(layerID)

		const orderedClauses = clauses
			? [...clauses.entries()].toSorted(([a], [b]) => a.localeCompare(b)).map(([, c]) => c)
			: []

		const composed = composeFilterExpressions(baseFilter, orderedClauses)
		const serialized = composed ? stringifyJSON(composed) : ""

		if (this.#appliedFilters.get(layerID) === serialized) return

		try {
			this.#map.setFilter(layerID, composed ?? null)
			this.#appliedFilters.set(layerID, serialized)
		} catch {
			// Skip filter writes while MapLibre tears down or reloads a style.
		}
	}

	// #endregion

	// #region Property & Zoom-Range Claims

	/**
	 * Claims ownership of `(layerID, property)` so style diffs leave this paint property untouched.
	 */
	claimPaintProperty(owner: string, layerID: string, property: string): void {
		const key = propertyClaimKey(layerID, property)
		let owners = this.#paintClaims.get(key)

		if (!owners) {
			owners = new Set()
			this.#paintClaims.set(key, owners)
		}

		owners.add(owner)
		this.#syncStyleLoadListener()
	}

	/**
	 * Releases `owner`'s paint-property claim on `(layerID, property)`.
	 */
	releasePaintProperty(owner: string, layerID: string, property: string): void {
		const key = propertyClaimKey(layerID, property)
		const owners = this.#paintClaims.get(key)

		if (!owners?.delete(owner)) return

		if (!owners.size) {
			this.#paintClaims.delete(key)
		}

		this.#syncStyleLoadListener()
	}

	/**
	 * Claims `(layerID, property)` (plus optional transition) and applies the paint value to the map.
	 */
	setClaimedPaintProperty(
		owner: string,
		layerID: string,
		property: string,
		value: unknown,
		transition?: { readonly duration: number; readonly delay?: number }
	): void {
		this.claimPaintProperty(owner, layerID, property)

		if (transition) {
			this.claimPaintProperty(owner, layerID, `${property}-transition`)
		}

		if (!this.#map.getLayer(layerID) || !this.#map.setPaintProperty) return

		try {
			if (transition) {
				this.#map.setPaintProperty(layerID, `${property}-transition`, {
					duration: transition.duration,
					delay: transition.delay ?? 0,
				})
			}

			this.#map.setPaintProperty(layerID, property, value)
		} catch {
			// Skip paint writes while MapLibre tears down or reloads a style.
		}
	}

	/**
	 * Reports whether any active owner (excluding `excludeOwner`) holds a claim on `(layerID, property)`.
	 */
	isPaintPropertyClaimed(layerID: string, property: string, excludeOwner?: string): boolean {
		const owners = this.#paintClaims.get(propertyClaimKey(layerID, property))

		if (!owners || !owners.size) return false

		if (!excludeOwner) return true

		for (const owner of owners) {
			if (owner !== excludeOwner) return true
		}

		return false
	}

	/**
	 * Claims ownership of `(layerID, property)` so style diffs leave this layout property untouched.
	 */
	claimLayoutProperty(owner: string, layerID: string, property: string): void {
		const key = propertyClaimKey(layerID, property)
		let owners = this.#layoutClaims.get(key)

		if (!owners) {
			owners = new Set()
			this.#layoutClaims.set(key, owners)
		}

		owners.add(owner)
	}

	/**
	 * Releases `owner`'s layout-property claim on `(layerID, property)`.
	 */
	releaseLayoutProperty(owner: string, layerID: string, property: string): void {
		const key = propertyClaimKey(layerID, property)
		const owners = this.#layoutClaims.get(key)

		if (!owners?.delete(owner)) return

		if (!owners.size) {
			this.#layoutClaims.delete(key)
		}
	}

	/**
	 * Claims `(layerID, property)` and applies the layout value to the map.
	 */
	setClaimedLayoutProperty(owner: string, layerID: string, property: string, value: unknown): void {
		this.claimLayoutProperty(owner, layerID, property)

		if (!this.#map.getLayer(layerID) || !this.#map.setLayoutProperty) return

		try {
			this.#map.setLayoutProperty(layerID, property, value)
		} catch {
			// Skip layout writes while MapLibre tears down or reloads a style.
		}
	}

	/**
	 * Reports whether any active owner holds a claim on `(layerID, property)`.
	 */
	isLayoutPropertyClaimed(layerID: string, property: string, excludeOwner?: string): boolean {
		const owners = this.#layoutClaims.get(propertyClaimKey(layerID, property))

		if (!owners || !owners.size) return false

		if (!excludeOwner) return true

		for (const owner of owners) {
			if (owner !== excludeOwner) return true
		}

		return false
	}

	/**
	 * Claims ownership of `layerID`'s zoom range so style diffs never overwrite runtime zoom clamping.
	 */
	claimZoomRange(owner: string, layerID: string): void {
		let owners = this.#zoomRangeClaims.get(layerID)

		if (!owners) {
			owners = new Set()
			this.#zoomRangeClaims.set(layerID, owners)
		}

		owners.add(owner)
	}

	/**
	 * Releases `owner`'s zoom-range claim on `layerID`.
	 */
	releaseZoomRange(owner: string, layerID: string): void {
		const owners = this.#zoomRangeClaims.get(layerID)

		if (!owners?.delete(owner)) return

		if (!owners.size) {
			this.#zoomRangeClaims.delete(layerID)
		}
	}

	/**
	 * Claims `layerID`'s zoom range and applies `[minzoom, maxzoom]` to the map.
	 */
	setClaimedZoomRange(owner: string, layerID: string, minzoom: number, maxzoom: number): void {
		this.claimZoomRange(owner, layerID)

		if (!this.#map.getLayer(layerID) || !this.#map.setLayerZoomRange) return

		try {
			this.#map.setLayerZoomRange(layerID, minzoom, maxzoom)
		} catch {
			// Skip zoom-range writes while MapLibre tears down or reloads a style.
		}
	}

	/**
	 * Reports whether any active owner holds a zoom-range claim on `layerID`.
	 */
	isZoomRangeClaimed(layerID: string, excludeOwner?: string): boolean {
		const owners = this.#zoomRangeClaims.get(layerID)

		if (!owners || !owners.size) return false

		if (!excludeOwner) return true

		for (const owner of owners) {
			if (owner !== excludeOwner) return true
		}

		return false
	}

	/**
	 * Releases all paint, layout, zoom-range, visibility, and filter claims registered under `owner`.
	 */
	releaseOwner(owner: string): void {
		for (const [key, owners] of this.#paintClaims) {
			if (owners.delete(owner) && !owners.size) {
				this.#paintClaims.delete(key)
			}
		}

		for (const [key, owners] of this.#layoutClaims) {
			if (owners.delete(owner) && !owners.size) {
				this.#layoutClaims.delete(key)
			}
		}

		for (const [layerID, owners] of this.#zoomRangeClaims) {
			if (owners.delete(owner) && !owners.size) {
				this.#zoomRangeClaims.delete(layerID)
			}
		}

		this.clearOwnerVisibilityLeases(owner)
		this.clearOwnerFilters(owner)
		this.#syncStyleLoadListener()
	}

	// #endregion

	// #region Slot-Anchor Lookup

	/**
	 * Returns the layer ID to pass as `beforeId` when inserting a custom layer immediately before `slot`.
	 *
	 * Accepts both canonical {@linkcode EARTH_SLOTS} and Mapbox Standard
	 * aliases (`"bottom" | "middle" | "top"`).
	 * Inspects `metadata["mailwoman:slot"]` on the active style, advancing to the
	 * next populated slot when the requested slot has no layers, and falls back to
	 * `findFirstSymbolLayer` for `"point-labels"` on styles lacking slot metadata.
	 */
	beforeSlot(slot: EarthSlotKey, options?: BeforeSlotOptions): string | undefined {
		const layers = this.#map.getStyle?.()?.layers

		if (!layers?.length) return undefined

		if (options?.beforeExistingIDs?.size || options?.beforePrefixes?.length) {
			for (const layer of layers) {
				if (options.beforeExistingIDs?.has(layer.id)) return layer.id

				if (options.beforePrefixes?.some((prefix) => layer.id.startsWith(prefix))) {
					return layer.id
				}
			}
		}

		const targetSlot: EarthSlot = resolveEarthSlot(slot)
		const startIndex = EARTH_SLOTS.indexOf(targetSlot)

		const firstLayerBySlot = new Map<string, string>()

		for (const layer of layers) {
			const metadata =
				"metadata" in layer && layer.metadata && typeof layer.metadata === "object"
					? (layer.metadata as Record<string, unknown>)
					: undefined

			const layerSlot = metadata?.[EARTH_SLOT_METADATA_KEY]

			if (typeof layerSlot === "string" && !firstLayerBySlot.has(layerSlot)) {
				firstLayerBySlot.set(layerSlot, layer.id)
			}
		}

		for (let i = startIndex; i < EARTH_SLOTS.length; i++) {
			const match = firstLayerBySlot.get(EARTH_SLOTS[i]!)

			if (match) return match
		}

		if (targetSlot === "point-labels") {
			return findFirstSymbolLayer(this.#map as MapLibreMap)
		}

		return undefined
	}

	// #endregion
}

const COORDINATORS = new WeakMap<object, RuntimeStyleCoordinator>()

/**
 * Returns the singleton {@linkcode RuntimeStyleCoordinator} bound to `map`.
 */
export function getRuntimeStyleCoordinator(map: RuntimeStyleMap): RuntimeStyleCoordinator {
	let coordinator = COORDINATORS.get(map)

	if (!coordinator) {
		coordinator = new RuntimeStyleCoordinator(map)
		COORDINATORS.set(map, coordinator)
	}

	return coordinator
}
