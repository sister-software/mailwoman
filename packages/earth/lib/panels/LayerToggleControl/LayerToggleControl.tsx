// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The sheet owns the disclosure.
 *
 *   The panel lists the groups and switches of `@mailwoman/cartographer/layer-toggles`.
 *   Each group is a `<details>` element: its summary switches the group,
 *   and its body lists each switch of the group by its label.
 *
 *   A switch owns every style layer the table places under it, so one switch shows
 *   a road's lines, casings and bridges together.
 *
 *   A switch turned on restores each of its layers to the visibility the style first
 *   gave it, so a casing the theme hides stays hidden.
 *   Only when the style hid every layer of the switch does turning it on show them all.
 */

import {
	NATURE_LANDCOVER_CROSSFADE_OPACITY,
	NATURE_LANDCOVER_DEFAULT_OPACITY,
	NATURE_LANDCOVER_Z11_CROSSFADE_OPACITY,
	NATURE_LANDCOVER_Z11_DEFAULT_OPACITY,
	NatureLandcoverLayer,
	NatureLandcoverZ11Layer,
} from "@mailwoman/cartographer/base/trees"
import {
	composeToggleLayerFilter,
	DATA_OVERLAY_GROUP,
	hasToggleFilterBinding,
	LAYER_TOGGLE_GROUPS,
	type LayerToggleDeclaration,
	resolveLayerToggle,
} from "@mailwoman/cartographer/layer-toggles"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { OverlaySpec } from "@mailwoman/react/map"
import type { FilterSpecification } from "maplibre-gl"
import { useCallback, useEffect, useRef, useState } from "react"
import type { MapInstance } from "react-map-gl/maplibre"

import styles from "./styles.module.css"

interface ToggleState extends LayerToggleDeclaration {
	layerIDs: string[]
	visible: boolean
	/**
	 * Unmounted deferred overlay `<Source>` IDs mapped to the layer IDs this switch owns in each overlay.
	 */
	deferredOverlays?: Map<string, string[]>
}

interface GroupState {
	key: string
	label: string
	toggles: ToggleState[]
}

/**
 * Each layer's visibility when the panel first read it, by layer ID.
 */
type DefaultVisibility = Map<string, boolean>

/**
 * Each filter-bound layer's style baseline filter before toggle-driven exclusions apply.
 */
type BaselineFilters = Map<string, FilterSpecification | undefined>

function layerShown(layer: { layout?: unknown }): boolean {
	const layout = layer.layout as { visibility?: string } | undefined

	// A layer states its visibility only when it opts out, so a missing value reads as visible.
	return layout?.visibility !== "none"
}

/**
 * The resolver's own transient `mailwoman-*` geometry is skipped, because a visitor
 * switching it off would lose the marker for their answer.
 */
function readGroups(
	map: MapInstance,
	defaults: DefaultVisibility,
	baseFilters: BaselineFilters,
	unplaced: Set<string>,
	deferredOverlays?: readonly OverlaySpec[]
): GroupState[] {
	const toggles = new Map<string, ToggleState>()
	const mountedLayerIDs = new Set<string>()

	for (const layer of map.getStyle()?.layers ?? []) {
		mountedLayerIDs.add(layer.id)

		if (layer.id.startsWith("mailwoman-")) continue

		if (hasToggleFilterBinding(layer.id) && !baseFilters.has(layer.id)) {
			baseFilters.set(layer.id, "filter" in layer ? (layer.filter as FilterSpecification | undefined) : undefined)
		}

		const toggle = resolveLayerToggle(layer)

		if (toggle === "canvas") continue

		if (toggle === null) {
			if (!unplaced.has(layer.id)) {
				unplaced.add(layer.id)

				console.warn(`[mailwoman earth] layer ${layer.id} has no switch in the layer table`)
			}

			continue
		}

		const shown = layerShown(layer)

		if (!defaults.has(layer.id)) {
			defaults.set(layer.id, shown)
		}

		const state = toggles.get(toggle.key) ?? { ...toggle, layerIDs: [], visible: false }

		state.layerIDs.push(layer.id)
		state.visible ||= shown
		toggles.set(toggle.key, state)
	}

	// MapLibre's `getStyle().layers` omits custom WebGL layers because `CustomStyleLayer.serialize()` throws.
	// Inspect `getLayersOrder()` so switches like Buildings, Trees, and Street detail control custom layers.
	const orderedLayerIDs = typeof map.getLayersOrder === "function" ? map.getLayersOrder() : []

	for (const layerID of orderedLayerIDs) {
		if (mountedLayerIDs.has(layerID) || layerID.startsWith("mailwoman-")) continue
		mountedLayerIDs.add(layerID)

		const toggle = resolveLayerToggle({ id: layerID })

		if (!toggle || toggle === "canvas") continue

		let shown = true

		try {
			shown = map.getLayoutProperty(layerID, "visibility") !== "none"
		} catch {
			// Default to visible when the custom layer has no layout property map yet.
		}

		if (!defaults.has(layerID)) {
			defaults.set(layerID, shown)
		}

		const state = toggles.get(toggle.key) ?? { ...toggle, layerIDs: [], visible: false }

		state.layerIDs.push(layerID)
		state.visible ||= shown
		toggles.set(toggle.key, state)
	}

	// Include switches for overlays whose `<Source>` isn't mounted yet so toggling one mounts it on demand.
	for (const overlay of deferredOverlays ?? []) {
		if (overlay.visible !== false) continue

		for (const layer of overlay.layers) {
			if (mountedLayerIDs.has(layer.id)) continue

			const toggle = resolveLayerToggle(layer)

			if (!toggle || toggle === "canvas") continue

			if (!defaults.has(layer.id)) {
				defaults.set(layer.id, false)
			}

			const state = toggles.get(toggle.key) ?? {
				...toggle,
				layerIDs: [],
				visible: false,
			}

			state.layerIDs.push(layer.id)
			state.deferredOverlays ??= new Map<string, string[]>()
			const owned = state.deferredOverlays.get(overlay.id) ?? []

			owned.push(layer.id)
			state.deferredOverlays.set(overlay.id, owned)
			toggles.set(toggle.key, state)
		}
	}

	return LAYER_TOGGLE_GROUPS.map((group) => {
		const declaredOrder = group.toggles.map((toggle) => toggle.key)

		const members = [...toggles.values()]
			.filter((toggle) => toggle.group === group.key)
			.toSorted((a, b) => rank(declaredOrder, a.key) - rank(declaredOrder, b.key))

		return { key: group.key, label: group.label, toggles: members }
	}).filter((group) => group.toggles.length > 0)
}

/**
 * A declared switch's position in its group, with every switch declared in
 * layer metadata after them in style order.
 */
function rank(order: readonly string[], key: string): number {
	const index = order.indexOf(key)

	return index === -1 ? order.length : index
}

/**
 * Sets the visibility of each layer.
 *
 * A layer can leave the style between the read and the click, so a failed write
 * skips that layer and the rest still switch.
 */
function setVisibility(map: MapInstance, layerIDs: readonly string[], visible: boolean): void {
	for (const layerID of layerIDs) {
		try {
			map.setLayoutProperty(layerID, "visibility", visible ? "visible" : "none")
		} catch {
			continue
		}
	}
}

function syncBiomeTextureCrossfade(map: MapInstance, biomeTextureVisible: boolean): void {
	try {
		if (map.getLayer(NatureLandcoverZ11Layer.id)) {
			map.setPaintProperty(
				NatureLandcoverZ11Layer.id,
				"fill-opacity",
				biomeTextureVisible ? NATURE_LANDCOVER_Z11_CROSSFADE_OPACITY : NATURE_LANDCOVER_Z11_DEFAULT_OPACITY
			)

			return
		}

		if (!map.getLayer(NatureLandcoverLayer.id)) return

		map.setPaintProperty(
			NatureLandcoverLayer.id,
			"fill-opacity",
			biomeTextureVisible ? NATURE_LANDCOVER_CROSSFADE_OPACITY : NATURE_LANDCOVER_DEFAULT_OPACITY
		)
	} catch {
		// Layer may be absent while style reloads.
	}
}

/**
 * Applies composed toggle-driven filters on shared symbol layers so disabling a feature
 * switch hides its associated labels without splitting symbol layers.
 */
function syncToggleFilters(
	map: MapInstance,
	groups: readonly GroupState[],
	baseFilters: BaselineFilters,
	appliedFilters: Map<string, string>
): void {
	const disabled = new Set<string>()

	for (const group of groups) {
		for (const toggle of group.toggles) {
			if (!toggle.visible) {
				disabled.add(toggle.key)
			}
		}
	}

	for (const [layerID, baseFilter] of baseFilters) {
		if (!map.getLayer(layerID)) continue

		const composed = composeToggleLayerFilter(baseFilter, layerID, disabled)
		const serialized = composed ? stringifyJSON(composed) : ""

		if (appliedFilters.get(layerID) === serialized) continue

		try {
			map.setFilter(layerID, composed ?? null)
			appliedFilters.set(layerID, serialized)
		} catch {
			// Skip filter updates while a style reload tears down layers.
		}
	}
}

/**
 * Shows or hides one switch, with the exclusive set and the replaced basemap layers that follow from it.
 */
function applyToggle(
	map: MapInstance,
	groups: readonly GroupState[],
	toggle: ToggleState,
	visible: boolean,
	defaults: DefaultVisibility,
	userSelection: Map<string, boolean>,
	onActivateOverlay?: (overlayID: string, visibleLayerIDs: readonly string[]) => void
): void {
	userSelection.set(toggle.key, visible)

	if (!visible) {
		setVisibility(map, toggle.layerIDs, false)

		const toRestore = (toggle.replaces ?? []).filter((layerID) => {
			const owner = resolveLayerToggle({ id: layerID })

			if (owner && owner !== "canvas" && userSelection.get(owner.key) === false) {
				return false
			}

			return defaults.get(layerID) !== false
		})

		setVisibility(map, toRestore, true)

		if (toggle.key === "biome-texture") {
			syncBiomeTextureCrossfade(map, false)
		}

		return
	}

	if (toggle.exclusive) {
		for (const other of groups.flatMap((group) => group.toggles)) {
			if (other.exclusive === toggle.exclusive && other.key !== toggle.key) {
				userSelection.set(other.key, false)
				setVisibility(map, other.layerIDs, false)
			}
		}
	}

	if (toggle.deferredOverlays?.size) {
		const deferredLayerSet = new Set<string>()

		for (const [overlayID, layerIDs] of toggle.deferredOverlays) {
			onActivateOverlay?.(overlayID, layerIDs)

			for (const id of layerIDs) {
				deferredLayerSet.add(id)
			}
		}

		const mountedLayerIDs = toggle.layerIDs.filter((id) => !deferredLayerSet.has(id))

		if (mountedLayerIDs.length) {
			setVisibility(map, mountedLayerIDs, true)
		}

		setVisibility(map, toggle.replaces ?? [], false)

		return
	}

	const shownByDefault = toggle.layerIDs.filter((layerID) => defaults.get(layerID) === true)

	setVisibility(map, toggle.layerIDs, false)
	setVisibility(map, shownByDefault.length ? shownByDefault : toggle.layerIDs, true)
	setVisibility(map, toggle.replaces ?? [], false)

	if (toggle.key === "biome-texture") {
		syncBiomeTextureCrossfade(map, true)
	}
}

interface GroupCheckboxProps {
	group: GroupState
	onToggle: (group: GroupState) => void
}

/**
 * The group's own switch: checked when every switch the group shows by default is on,
 * and indeterminate when some other combination is.
 */
function GroupCheckbox({ group, onToggle }: GroupCheckboxProps) {
	const ref = useRef<HTMLInputElement>(null)
	const shown = group.toggles.filter((toggle) => toggle.visible)
	const defaults = group.toggles.filter((toggle) => toggle.groupDefault !== false)
	const checked = shown.length > 0 && defaults.every((toggle) => toggle.visible)
	const partial = shown.length > 0 && !checked

	useEffect(() => {
		if (ref.current) {
			ref.current.indeterminate = partial
		}
	}, [partial])

	return (
		<input
			ref={ref}
			type="checkbox"
			aria-label={`Show ${group.label}`}
			checked={checked}
			// The checkbox sits in the `<summary>`, so a click must switch the group without opening the disclosure.
			onClick={(event) => event.stopPropagation()}
			onChange={() => onToggle(group)}
		/>
	)
}

export interface LayerToggleControlProps {
	/**
	 * The live map.
	 *
	 * `null` until react-map-gl instantiates the map.
	 * The control renders no content during that time.
	 */
	map: MapInstance | null
	/**
	 * Deferred overlays whose `<Source>` isn't mounted until enabled.
	 */
	deferredOverlays?: readonly OverlaySpec[]
	/**
	 * Mounts a deferred overlay with the chosen layer IDs initially visible.
	 */
	onActivateOverlay?: (overlayID: string, visibleLayerIDs: readonly string[]) => void
}

function groupsFingerprint(groups: readonly GroupState[]): string {
	return groups
		.map(
			(group) =>
				`${group.key}:${group.toggles.map((t) => `${t.key}=${t.visible ? 1 : 0}[${t.layerIDs.join(",")}]`).join(";")}`
		)
		.join("|")
}

export function LayerToggleControl({ map, deferredOverlays, onActivateOverlay }: LayerToggleControlProps) {
	const [groups, setGroups] = useState<GroupState[]>([])
	const defaults = useRef<DefaultVisibility>(new Map())
	const baseFilters = useRef<BaselineFilters>(new Map())
	const appliedFilters = useRef(new Map<string, string>())
	const userSelection = useRef(new Map<string, boolean>())
	const unplaced = useRef(new Set<string>())
	const lastFingerprint = useRef("")

	const read = useCallback(() => {
		if (!map) return

		const next = readGroups(map, defaults.current, baseFilters.current, unplaced.current, deferredOverlays)

		if (next.length) {
			syncToggleFilters(map, next, baseFilters.current, appliedFilters.current)
			const fingerprint = groupsFingerprint(next)

			if (fingerprint !== lastFingerprint.current) {
				lastFingerprint.current = fingerprint
				setGroups(next)
			}
		}
	}, [map, deferredOverlays])

	// An event can arrive before the style's layers exist.
	// After the panel's own write, `isStyleLoaded()` is false while the shown layers fetch tiles,
	// yet `getStyle()` already holds the new visibility, so a write reads directly.
	const refresh = useCallback(() => {
		if (map?.isStyleLoaded()) {
			read()
		}
	}, [map, read])

	useEffect(() => {
		if (!map) return

		let frame = 0

		const scheduleRefresh = () => {
			if (frame) return

			frame = requestAnimationFrame(() => {
				frame = 0
				refresh()
			})
		}

		const onStyleLoad = () => {
			baseFilters.current.clear()
			appliedFilters.current.clear()
			scheduleRefresh()
		}

		// Subscribe to style mutations instead of every `idle` so panning never re-serializes the style.
		// One initial `idle` seeds the panel if `style.load` already fired before mount.
		map.on("style.load", onStyleLoad)
		map.on("styledata", scheduleRefresh)
		map.once("idle", scheduleRefresh)
		scheduleRefresh()

		return () => {
			if (frame) {
				cancelAnimationFrame(frame)
			}

			map.off("style.load", onStyleLoad)
			map.off("styledata", scheduleRefresh)
			map.off("idle", scheduleRefresh)
		}
	}, [map, refresh])

	const toggleOne = useCallback(
		(toggle: ToggleState) => {
			if (!map) return

			applyToggle(map, groups, toggle, !toggle.visible, defaults.current, userSelection.current, onActivateOverlay)
			read()
		},
		[map, groups, onActivateOverlay, read]
	)

	// A group that shows any switch hides every switch.
	// A group showing none shows its default switches, or its first switch when it has none,
	// as the data overlays do before any is chosen.
	const toggleGroup = useCallback(
		(group: GroupState) => {
			if (!map) return

			if (group.toggles.some((toggle) => toggle.visible)) {
				for (const toggle of group.toggles) {
					applyToggle(map, groups, toggle, false, defaults.current, userSelection.current, onActivateOverlay)
				}
			} else {
				const chosen = group.toggles.filter((toggle) => toggle.groupDefault !== false)

				for (const toggle of chosen.length ? chosen : group.toggles.slice(0, 1)) {
					applyToggle(map, groups, toggle, true, defaults.current, userSelection.current, onActivateOverlay)
				}
			}

			read()
		},
		[map, groups, onActivateOverlay, read]
	)

	if (!map) return null

	return (
		<div className={styles.layerTogglePanel}>
			<p className="mw-map-sheet__hint">
				A group's switch shows or hides the group; open it to switch one kind of feature. Disabling a feature hides its
				labels too. A Who's On First overlay draws its names in place of the basemap's, so each name shows once.
			</p>

			{groups.map((group) => (
				<details
					key={group.key}
					className={
						group.key === DATA_OVERLAY_GROUP ? `${styles.layerGroup} ${styles.layerGroupOverlay}` : styles.layerGroup
					}
				>
					<summary className={styles.layerToggleRow}>
						<GroupCheckbox group={group} onToggle={toggleGroup} />
						<span className={styles.layerToggleLabel}>{group.label}</span>
						<span className={styles.layerToggleCount}>
							{group.toggles.filter((toggle) => toggle.visible).length}/{group.toggles.length}
						</span>
					</summary>

					<div className={styles.layerList}>
						{group.toggles.map((toggle) => (
							<label key={toggle.key} className={styles.layerToggleRow}>
								<input
									type={toggle.exclusive ? "radio" : "checkbox"}
									name={toggle.exclusive}
									checked={toggle.visible}
									// A radio button sends no change when clicked while checked, so a click reads the click.
									onClick={toggle.exclusive ? () => toggleOne(toggle) : undefined}
									onChange={toggle.exclusive ? () => undefined : () => toggleOne(toggle)}
								/>
								<span className={styles.layerToggleLabel}>{toggle.label}</span>
							</label>
						))}
					</div>
				</details>
			))}
		</div>
	)
}
