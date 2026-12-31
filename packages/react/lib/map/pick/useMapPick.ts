// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Every click on the map as what it landed on: a place label, a rendered feature with
 *   a name such as a lake or a park, or bare ground, each with a coordinate.
 *
 *   A label is hit within a padded box around the pointer, because a label's glyphs are a small target.
 *   The hook resolves the layer list once per style and throttles the hover
 *   query to one per animation frame.
 */

import { pointInMultiPolygon, pointInPolygon, type PolygonRings } from "@mailwoman/spatial/geometries/polygon"
import { useEffect, useEffectEvent } from "react"
import type { MapGeoJSONFeature, MapInstance, MapLayerMouseEvent } from "react-map-gl/maplibre"

import type { LngLat } from "#map/overlays/place-render"

/**
 * Decorative symbol layers (arrows, route shields, and ferry dashes) that aren't clickable.
 */
const NON_PICK_SYMBOL_LAYER = /oneway|roads_shields|ferry-dashes/

/**
 * Properties that may contain a label's text, in trust order.
 *
 * `displayName` comes from the undersea label layer.
 * English keys precede `name` to match the English basemap style.
 */
const NAME_KEYS = ["displayName", "name:en", "name_en", "name", "route_name"] as const

const TRAIL_PADDING_PX = 6

const SAC_SCALE_LABELS: Record<string, string> = {
	hiking: "Hiking (T1)",
	mountain_hiking: "Mountain hiking (T2)",
	demanding_mountain_hiking: "Demanding mountain (T3)",
	alpine_hiking: "Alpine (T4)",
	demanding_alpine_hiking: "Demanding alpine (T5)",
	difficult_alpine_hiking: "Difficult alpine (T6)",
}

/**
 * Structured metadata extracted from a clicked feature (trail route, difficulty, or elevation).
 */
export interface MapPickDetail {
	readonly label: string
	readonly value: string
}

/**
 * Properties that say what kind of feature this is, in trust order: Protomaps writes `kind_detail`
 * for the finer kind (`lake` under `water`) and `kind`, and older tiles `pmap:kind`.
 */
const KIND_KEYS = ["kind_detail", "kind", "pmap:kind"] as const

/**
 * The land polygon's kind: it is under every click on land, so it identifies no place.
 */
const EARTH_KIND = "earth"

/**
 * How far from the pointer, in CSS pixels, a label still counts as clicked.
 *
 * Twelve pixels bridges inter-letter spacing on wide-tracked and line-placed labels.
 */
const LABEL_PADDING_PX = 12

/**
 * Delay before a map click drops a marker, in milliseconds.
 *
 * This delay lets a drag, pan, or double-click cancel the click before a marker appears.
 */
const PICK_DELAY_MS = 180

/**
 * Pointer travel between press and click, in CSS pixels, that counts as a drag rather than a click.
 */
const DRAG_THRESHOLD_PX = 5

/**
 * What a click landed on.
 */
export interface MapPick {
	/**
	 * `label` for a place label, `feature` for another rendered feature with a name, `ground` for the rest.
	 */
	kind: "label" | "feature" | "ground"
	/**
	 * The feature's name, or `null` for bare ground.
	 */
	name: string | null
	/**
	 * The feature's kind as the tiles record it, such as `locality` or `lake`, or `null`.
	 */
	placetype: string | null
	/**
	 * The feature's own point for a point feature, else the clicked coordinate, as `[lon, lat]`.
	 */
	lngLat: LngLat
	/**
	 * Wikidata QID recorded on the tile feature (such as `"Q4628"`), or `null`.
	 */
	wikidataID?: string | null
	/**
	 * Who's On First or Overture numeric id when the tile layer stores one, or `null`.
	 */
	wofID?: number | null
	/**
	 * GEBCO undersea feature id when the click landed on an undersea label, or `null`.
	 */
	underseaID?: string | null
	/**
	 * Feature bounding box `[minLon, minLat, maxLon, maxLat]` when the tile stores one, or `null`.
	 */
	bbox?: readonly [number, number, number, number] | null
	/**
	 * Structured trail, route, or topographic metadata stored on the tile feature.
	 */
	details?: readonly MapPickDetail[]
}

/**
 * The style's label layer ids.
 *
 * An empty result must stay unqueried, since an empty `layers` option isn't the
 * same as an absent one in `queryRenderedFeatures`.
 */
function labelLayerIDs(map: MapInstance): string[] {
	const layers = map.getStyle()?.layers ?? []

	return layers
		.filter((layer) => (layer.type === "symbol" && !NON_PICK_SYMBOL_LAYER.test(layer.id)) || layer.id === "pois_dots")
		.map((layer) => layer.id)
}

function nameOf(feature: MapGeoJSONFeature): string | null {
	for (const key of NAME_KEYS) {
		const value = feature.properties?.[key]

		if (typeof value === "string" && value.trim()) return value
	}

	return null
}

function kindOf(feature: MapGeoJSONFeature): string | null {
	for (const key of KIND_KEYS) {
		const value = feature.properties?.[key]

		if (typeof value === "string" && value) return value
	}

	return null
}

/**
 * The feature's own point when it is one, else the clicked coordinate.
 */
function pointOf(feature: MapGeoJSONFeature, fallback: LngLat): LngLat {
	if (feature.geometry.type === "Point") {
		const [lon, lat] = feature.geometry.coordinates

		if (typeof lon === "number" && typeof lat === "number") return [lon, lat]
	}

	return fallback
}

/**
 * The topmost label with a name within the padded box around `point`, or `null`.
 *
 * `queryRenderedFeatures` answers topmost-first, so the first feature with a
 * name is the one the click landed on.
 */
function labelAt(map: MapInstance, point: MapLayerMouseEvent["point"], layers: string[]): MapGeoJSONFeature | null {
	if (!layers.length) return null

	// An exact hit directly under the pointer wins before expanding to the padded box.
	const direct = map.queryRenderedFeatures(point, { layers }).find((feature) => nameOf(feature) !== null)

	if (direct) return direct

	const box: [[number, number], [number, number]] = [
		[point.x - LABEL_PADDING_PX, point.y - LABEL_PADDING_PX],
		[point.x + LABEL_PADDING_PX, point.y + LABEL_PADDING_PX],
	]

	return map.queryRenderedFeatures(box, { layers }).find((feature) => nameOf(feature) !== null) ?? null
}

/**
 * Whether `lngLat` falls inside a rendered polygon feature.
 *
 * A rendered polygon is the piece inside its tile, so a point in another tile reads as outside.
 */
function polygonContains(feature: MapGeoJSONFeature, [lon, lat]: LngLat): boolean {
	const { geometry } = feature

	if (geometry.type === "Polygon") return pointInPolygon(lon, lat, geometry.coordinates as PolygonRings)

	if (geometry.type === "MultiPolygon") {
		return pointInMultiPolygon(lon, lat, geometry.coordinates as PolygonRings[])
	}

	return false
}

/**
 * The name of an unnamed polygon, read from a rendered label point of the polygon's own label layers
 * that falls inside it: the tiles name a lake on its label point and not on its water polygon.
 *
 * The label layers of a feature layer share its id as a prefix, `water_label_lakes` for `water`.
 * A label in another tile than the clicked piece isn't found, and the polygon then stays unnamed.
 */
function nameFromLabelInside(map: MapInstance, polygon: MapGeoJSONFeature, layers: string[]): string | null {
	const ownLabels = layers.filter((id) => id.startsWith(`${polygon.layer.id}_label`))

	if (!ownLabels.length) return null

	for (const label of map.queryRenderedFeatures(undefined, { layers: ownLabels })) {
		if (label.geometry.type !== "Point") continue

		const name = nameOf(label)
		const [lon, lat] = label.geometry.coordinates

		if (name && typeof lon === "number" && typeof lat === "number" && polygonContains(polygon, [lon, lat])) {
			return name
		}
	}

	return null
}

/**
 * The topmost feature under `point` on any layer but the land polygon, with its name, or `null`.
 *
 * A feature with a name answers first.
 * An unnamed polygon answers with the name of its own label when that label is inside
 * the rendered piece, and else with its kind and no name.
 */
function featureAt(
	map: MapInstance,
	point: MapLayerMouseEvent["point"],
	layers: string[]
): { feature: MapGeoJSONFeature; name: string | null } | null {
	const features = map.queryRenderedFeatures(point).filter((feature) => kindOf(feature) !== EARTH_KIND)
	const named = features.find((feature) => nameOf(feature) !== null)

	if (named) return { feature: named, name: nameOf(named) }

	// Backcountry trail lines are 1–3 px wide.
	// Expand the hit test slightly so hikers can click them easily.
	const trailBox: [[number, number], [number, number]] = [
		[point.x - TRAIL_PADDING_PX, point.y - TRAIL_PADDING_PX],
		[point.x + TRAIL_PADDING_PX, point.y + TRAIL_PADDING_PX],
	]

	const nearbyTrail = map
		.queryRenderedFeatures(trailBox)
		.find(
			(feature) =>
				feature.layer.id === "roads_trails" &&
				(nameOf(feature) !== null ||
					feature.properties?.route_ref != null ||
					feature.properties?.sac_scale != null ||
					feature.properties?.surface != null)
		)

	if (nearbyTrail) return { feature: nearbyTrail, name: nameOf(nearbyTrail) }

	const polygon = features.find((feature) => feature.geometry.type.endsWith("Polygon"))

	if (!polygon) return null

	return { feature: polygon, name: nameFromLabelInside(map, polygon, layers) }
}

const WIKIDATA_QID = /^Q\d+$/u

function wikidataIDOf(feature: MapGeoJSONFeature): string | null {
	const value = feature.properties?.wikidata ?? feature.properties?.["wd:id"]

	if (typeof value !== "string") return null

	const trimmed = value.trim()

	return WIKIDATA_QID.test(trimmed) ? trimmed : null
}

function wofIDOf(feature: MapGeoJSONFeature): number | null {
	for (const key of ["wof:id", "wof_id", "spr_id"] as const) {
		const raw = feature.properties?.[key]
		const numeric = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/u.test(raw) ? Number(raw) : null

		if (numeric != null && Number.isSafeInteger(numeric) && numeric > 0) return numeric
	}

	return null
}

function underseaIDOf(feature: MapGeoJSONFeature): string | null {
	const value = feature.properties?.featureID

	if (typeof value === "string" && value.trim()) return value.trim()

	if (typeof value === "number" && Number.isFinite(value)) return String(value)

	return null
}

const BBOX_TUPLE_LENGTH = 4

function bboxOf(feature: MapGeoJSONFeature): readonly [number, number, number, number] | null {
	const raw = feature.properties?.bbox

	if (
		Array.isArray(raw) &&
		raw.length === BBOX_TUPLE_LENGTH &&
		raw.every((n) => typeof n === "number" && Number.isFinite(n))
	) {
		return [raw[0]!, raw[1]!, raw[2]!, raw[3]!]
	}

	return null
}

function readNonEmptyString(properties: Record<string, unknown> | undefined, key: string): string | null {
	const value = properties?.[key]

	return typeof value === "string" && value.trim() ? value.trim() : null
}

function formatTagWord(raw: string): string {
	return raw.replaceAll("_", " ")
}

function detailsOf(feature: MapGeoJSONFeature, primaryName: string | null): readonly MapPickDetail[] | undefined {
	const props = feature.properties

	if (!props) return undefined

	const details: MapPickDetail[] = []

	const elevation =
		typeof props.elevation === "number"
			? props.elevation
			: typeof props.elevation === "string" && Number.isFinite(Number(props.elevation))
				? Number(props.elevation)
				: null

	if (elevation != null && Number.isFinite(elevation)) {
		details.push({ label: "Elevation", value: `${Math.round(elevation).toLocaleString("en")} m` })
	}

	const routeName = readNonEmptyString(props, "route_name")
	const routeRef = readNonEmptyString(props, "route_ref")

	if (routeName && routeName !== primaryName) {
		details.push({ label: "Route", value: routeRef ? `${routeName} (#${routeRef})` : routeName })
	} else if (routeRef) {
		details.push({ label: "Route", value: `#${routeRef}` })
	}

	const sacScale = readNonEmptyString(props, "sac_scale")

	if (sacScale) {
		details.push({ label: "Difficulty", value: SAC_SCALE_LABELS[sacScale] ?? formatTagWord(sacScale) })
	}

	const pisteDifficulty = readNonEmptyString(props, "piste_difficulty")

	if (pisteDifficulty) {
		details.push({ label: "Difficulty", value: formatTagWord(pisteDifficulty) })
	}

	const surface = readNonEmptyString(props, "surface")

	if (surface) {
		details.push({ label: "Surface", value: formatTagWord(surface) })
	}

	const visibility = readNonEmptyString(props, "trail_visibility")

	if (visibility) {
		details.push({ label: "Visibility", value: formatTagWord(visibility) })
	}

	return details.length ? details : undefined
}

function identityOf(
	feature: MapGeoJSONFeature,
	primaryName: string | null
): Pick<MapPick, "wikidataID" | "wofID" | "underseaID" | "bbox" | "details"> {
	const wikidataID = wikidataIDOf(feature)
	const wofID = wofIDOf(feature)
	const underseaID = underseaIDOf(feature)
	const bbox = bboxOf(feature)
	const details = detailsOf(feature, primaryName)

	return {
		...(wikidataID ? { wikidataID } : {}),
		...(wofID ? { wofID } : {}),
		...(underseaID ? { underseaID } : {}),
		...(bbox ? { bbox } : {}),
		...(details ? { details } : {}),
	}
}

/**
 * What a click at `event` landed on.
 */
function pickAt(map: MapInstance, event: MapLayerMouseEvent, layers: string[]): MapPick {
	const clicked: LngLat = [event.lngLat.lng, event.lngLat.lat]
	const label = labelAt(map, event.point, layers)

	if (label) {
		const labelName = nameOf(label)

		return {
			kind: "label",
			name: labelName,
			placetype: kindOf(label),
			lngLat: pointOf(label, clicked),
			...identityOf(label, labelName),
		}
	}

	const found = featureAt(map, event.point, layers)

	if (found) {
		return {
			kind: "feature",
			name: found.name,
			placetype: kindOf(found.feature),
			lngLat: clicked,
			...identityOf(found.feature, found.name),
		}
	}

	return { kind: "ground", name: null, placetype: null, lngLat: clicked }
}

/**
 * Routes deliberate map clicks to `onPick` with what they landed on, and shows a pointer over a label.
 *
 * A brief delay lets a drag, pan, or double-click cancel marker placement before `onPick` runs.
 */
export function useMapPick(map: MapInstance | null, onPick: (pick: MapPick) => void): void {
	// The subscription depends only on the map.
	// `onPick` changes on every render.
	// `useEffectEvent` reads the latest callback without adding it as a reactive dependency.
	const pick = useEffectEvent((picked: MapPick) => onPick(picked))

	useEffect(() => {
		if (!map) return

		// Recomputed when the style swaps.
		// Pointer moves read the cached list.
		let layers = labelLayerIDs(map)

		const readLayers = () => {
			layers = labelLayerIDs(map)
		}

		let pickTimer: ReturnType<typeof setTimeout> | null = null
		let downPoint: { x: number; y: number } | null = null
		let dragged = false

		const cancelPendingPick = () => {
			if (pickTimer !== null) {
				clearTimeout(pickTimer)
				pickTimer = null
			}
		}

		const markDragged = () => {
			dragged = true
			downPoint = null
			cancelPendingPick()
		}

		const onPointerPress = (event: { point?: { x: number; y: number } }) => {
			cancelPendingPick()
			dragged = false
			downPoint = event.point ? { x: event.point.x, y: event.point.y } : null
		}

		const onClick = (event: MapLayerMouseEvent) => {
			cancelPendingPick()

			const movedTooFar =
				downPoint !== null && Math.hypot(event.point.x - downPoint.x, event.point.y - downPoint.y) > DRAG_THRESHOLD_PX

			downPoint = null

			if (dragged || movedTooFar) {
				dragged = false

				return
			}

			const picked = pickAt(map, event, layers)

			pickTimer = setTimeout(() => {
				pickTimer = null
				pick(picked)
			}, PICK_DELAY_MS)
		}

		let frame = 0

		const onMove = (event: MapLayerMouseEvent) => {
			if (
				downPoint !== null &&
				Math.hypot(event.point.x - downPoint.x, event.point.y - downPoint.y) > DRAG_THRESHOLD_PX
			) {
				dragged = true
				cancelPendingPick()
			}

			if (frame) return

			frame = requestAnimationFrame(() => {
				frame = 0

				const canvas = map.getCanvas()

				// The drag cursor belongs to the pan gesture.
				// An override mid-drag would fight the map for the pointer.
				if (canvas.style.cursor === "grabbing") return

				canvas.style.cursor = labelAt(map, event.point, layers) ? "pointer" : ""
			})
		}

		map.on("styledata", readLayers)
		map.on("mousedown", onPointerPress)
		map.on("touchstart", onPointerPress)
		map.on("dragstart", markDragged)
		map.on("movestart", markDragged)
		map.on("zoomstart", markDragged)
		map.on("rotatestart", markDragged)
		map.on("pitchstart", markDragged)
		map.on("dblclick", markDragged)
		map.on("click", onClick)
		map.on("mousemove", onMove)

		return () => {
			cancelPendingPick()

			if (frame) {
				cancelAnimationFrame(frame)
			}

			map.off("styledata", readLayers)
			map.off("mousedown", onPointerPress)
			map.off("touchstart", onPointerPress)
			map.off("dragstart", markDragged)
			map.off("movestart", markDragged)
			map.off("zoomstart", markDragged)
			map.off("rotatestart", markDragged)
			map.off("pitchstart", markDragged)
			map.off("dblclick", markDragged)
			map.off("click", onClick)
			map.off("mousemove", onMove)
			map.getCanvas().style.cursor = ""
		}
	}, [map])
}
