// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ReactNode } from "react"
import type { MapGeoJSONFeature, MapInstance } from "react-map-gl/maplibre"
import { expect, test, vi } from "vitest"

import { type MapPick, useMapPick } from "#map/pick/useMapPick"
import { renderComponent } from "#test/render"

type Handler = (event: unknown) => void

interface FakeMapOptions {
	layers: Array<{ id: string; type: string }>
	query: (geometry: unknown, options?: { layers?: string[] }) => MapGeoJSONFeature[]
}

function asMapInstance(value: object): MapInstance {
	return value as MapInstance
}

function asGeoJSONFeature(value: object): MapGeoJSONFeature {
	return value as MapGeoJSONFeature
}

function makeFakeMap({ layers, query }: FakeMapOptions) {
	const listeners = new Map<string, Set<Handler>>()
	const canvas = document.createElement("canvas")

	const map = {
		getStyle: () => ({ layers }),
		getCanvas: () => canvas,
		queryRenderedFeatures: vi.fn((geometry: unknown, options?: { layers?: string[] }) => query(geometry, options)),
		on: (event: string, handler: Handler) => {
			let set = listeners.get(event)

			if (!set) {
				set = new Set()
				listeners.set(event, set)
			}

			set.add(handler)
		},
		off: (event: string, handler: Handler) => {
			listeners.get(event)?.delete(handler)
		},
		fire: (event: string, payload: unknown) => {
			for (const handler of listeners.get(event) ?? []) {
				handler(payload)
			}
		},
	}

	return { map: asMapInstance(map), spy: map.queryRenderedFeatures, fire: map.fire, canvas }
}

function fakeFeature(
	layerID: string,
	properties: Record<string, unknown>,
	coordinates: [number, number] = [-6.9, 62]
): MapGeoJSONFeature {
	return asGeoJSONFeature({
		type: "Feature",
		layer: { id: layerID, type: "symbol" },
		properties,
		geometry: { type: "Point", coordinates },
	})
}

function Harness({ map, onPick }: { map: MapInstance; onPick: (pick: MapPick) => void }): ReactNode {
	useMapPick(map, onPick)

	return null
}

test("picks English display names, extracts feature IDs, and includes POIs and undersea symbol layers", () => {
	const faroe = fakeFeature("places_country", {
		name: "Føroyar",
		"name:en": "Faroe Islands",
		kind: "country",
		wikidata: "Q4628",
	})

	const oman = fakeFeature(
		"undersea/undersea-point-labels",
		{
			name: "Oman",
			displayName: "Oman Abyssal Plain",
			kind: "abyssal plain",
			featureID: "gebco-42",
		},
		[61.5, 22]
	)

	const queriedLayerSets: string[][] = []

	const { map, fire } = makeFakeMap({
		layers: [
			{ id: "water", type: "fill" },
			{ id: "planet.v4/oneway-arrows", type: "symbol" },
			{ id: "roads_oneway", type: "symbol" },
			{ id: "roads_shields", type: "symbol" },
			{ id: "pois", type: "symbol" },
			{ id: "undersea/undersea-line-labels", type: "symbol" },
			{ id: "undersea/undersea-point-labels", type: "symbol" },
			{ id: "places_country", type: "symbol" },
		],
		query: (geometry, options) => {
			if (options?.layers) {
				queriedLayerSets.push(options.layers)
			}

			if (!Array.isArray(geometry)) {
				const point = geometry as { x: number; y: number }

				return point.x === 100 ? [faroe] : []
			}

			// The padded box catches the undersea label when the exact point missed between glyphs.
			return [oman]
		},
	})

	const picks: MapPick[] = []

	vi.useFakeTimers()

	try {
		renderComponent(<Harness map={map} onPick={(picked) => picks.push(picked)} />)

		fire("click", { point: { x: 100, y: 200 }, lngLat: { lng: -6.8, lat: 62.1 } })
		expect(picks).toHaveLength(0)

		vi.advanceTimersByTime(200)
		expect(picks).toHaveLength(1)

		fire("click", { point: { x: 300, y: 400 }, lngLat: { lng: 61.4, lat: 21.9 } })
		vi.advanceTimersByTime(200)
		expect(picks).toHaveLength(2)

		expect(picks[0]).toEqual({
			kind: "label",
			name: "Faroe Islands",
			placetype: "country",
			lngLat: [-6.9, 62],
			wikidataID: "Q4628",
		})

		expect(picks[1]).toEqual({
			kind: "label",
			name: "Oman Abyssal Plain",
			placetype: "abyssal plain",
			lngLat: [61.5, 22],
			underseaID: "gebco-42",
		})

		const layers = queriedLayerSets[0] ?? []

		expect(layers).toContain("pois")
		expect(layers).toContain("undersea/undersea-line-labels")
		expect(layers).toContain("undersea/undersea-point-labels")
		expect(layers).toContain("places_country")
		expect(layers).not.toContain("planet.v4/oneway-arrows")
		expect(layers).not.toContain("roads_oneway")
		expect(layers).not.toContain("roads_shields")
	} finally {
		vi.useRealTimers()
	}
})

test("cancels marker placement when a click turns into a drag or double-click", () => {
	const { map, fire } = makeFakeMap({
		layers: [],
		query: () => [],
	})

	const picks: MapPick[] = []

	vi.useFakeTimers()

	try {
		renderComponent(<Harness map={map} onPick={(picked) => picks.push(picked)} />)

		// Pointer travel beyond the drag threshold suppresses the click.
		fire("mousedown", { point: { x: 100, y: 100 }, lngLat: { lng: 0, lat: 0 } })
		fire("mousemove", { point: { x: 112, y: 100 }, lngLat: { lng: 0.1, lat: 0 } })
		fire("click", { point: { x: 112, y: 100 }, lngLat: { lng: 0.1, lat: 0 } })
		vi.advanceTimersByTime(300)
		expect(picks).toHaveLength(0)

		// A drag or double-click during the delay cancels the pending pick.
		fire("mousedown", { point: { x: 200, y: 200 }, lngLat: { lng: 1, lat: 1 } })
		fire("click", { point: { x: 200, y: 200 }, lngLat: { lng: 1, lat: 1 } })
		fire("dragstart", {})
		vi.advanceTimersByTime(300)
		expect(picks).toHaveLength(0)

		fire("mousedown", { point: { x: 220, y: 220 }, lngLat: { lng: 2, lat: 2 } })
		fire("click", { point: { x: 220, y: 220 }, lngLat: { lng: 2, lat: 2 } })
		fire("dblclick", {})
		vi.advanceTimersByTime(300)
		expect(picks).toHaveLength(0)
	} finally {
		vi.useRealTimers()
	}
})

test("extracts numeric wof:id from a clicked place label", () => {
	const london = fakeFeature(
		"places_locality",
		{ name: "London", kind: "locality", wikidata: "Q84", "wof:id": 101_750_367 },
		[-0.1276, 51.5072]
	)

	const { map, fire } = makeFakeMap({
		layers: [{ id: "places_locality", type: "symbol" }],
		query: () => [london],
	})

	const picks: MapPick[] = []

	vi.useFakeTimers()

	try {
		renderComponent(<Harness map={map} onPick={(picked) => picks.push(picked)} />)

		fire("click", { point: { x: 100, y: 200 }, lngLat: { lng: -0.1276, lat: 51.5072 } })
		vi.advanceTimersByTime(200)

		expect(picks).toEqual([
			{
				kind: "label",
				name: "London",
				placetype: "locality",
				lngLat: [-0.1276, 51.5072],
				wikidataID: "Q84",
				wofID: 101_750_367,
			},
		])
	} finally {
		vi.useRealTimers()
	}
})

test("extracts trail route, difficulty, surface, visibility, and volcano elevation metadata", () => {
	const trail = asGeoJSONFeature({
		type: "Feature",
		layer: { id: "roads_trails", type: "line" },
		properties: {
			name: "Ptarmigan Trail",
			kind: "path",
			kind_detail: "path",
			route_name: "Monitor Ridge Climbing Route",
			route_ref: "216H",
			sac_scale: "demanding_mountain_hiking",
			surface: "ground",
			trail_visibility: "good",
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[-122.19, 46.16],
				[-122.19, 46.19],
			],
		},
	})

	const volcano = fakeFeature(
		"pois_landmarks",
		{
			name: "Mount Saint Helens",
			kind: "volcano",
			elevation: 2549,
		},
		[-122.1944, 46.1912]
	)

	const { map, fire } = makeFakeMap({
		layers: [
			{ id: "roads_trails", type: "line" },
			{ id: "pois_landmarks", type: "symbol" },
		],
		query: (geometry, options) => {
			if (options?.layers?.includes("pois_landmarks")) {
				return !Array.isArray(geometry) && (geometry as { x: number }).x === 100 ? [volcano] : []
			}

			return [trail]
		},
	})

	const picks: MapPick[] = []

	vi.useFakeTimers()

	try {
		renderComponent(<Harness map={map} onPick={(picked) => picks.push(picked)} />)

		fire("click", { point: { x: 100, y: 100 }, lngLat: { lng: -122.1944, lat: 46.1912 } })
		vi.advanceTimersByTime(200)

		fire("click", { point: { x: 250, y: 250 }, lngLat: { lng: -122.19, lat: 46.17 } })
		vi.advanceTimersByTime(200)

		expect(picks[0]).toEqual({
			kind: "label",
			name: "Mount Saint Helens",
			placetype: "volcano",
			lngLat: [-122.1944, 46.1912],
			details: [{ label: "Elevation", value: "2,549 m" }],
		})

		expect(picks[1]).toEqual({
			kind: "feature",
			name: "Ptarmigan Trail",
			placetype: "path",
			lngLat: [-122.19, 46.17],
			details: [
				{ label: "Route", value: "Monitor Ridge Climbing Route (#216H)" },
				{ label: "Difficulty", value: "Demanding mountain (T3)" },
				{ label: "Surface", value: "ground" },
				{ label: "Visibility", value: "good" },
			],
		})
	} finally {
		vi.useRealTimers()
	}
})
