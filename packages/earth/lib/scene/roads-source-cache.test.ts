// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { MailwomanBaseTileSetID, MailwomanStreetsTileSetID } from "@mailwoman/cartographer/base/theme"
import type { MapGeoJSONFeature } from "maplibre-gl"
import { describe, expect, it, vi } from "vitest"

import {
	queryCachedCrossingFeatures,
	queryCachedLaneDividerFeatures,
	queryCachedRoadsFeatures,
	resolveRoadsSourceID,
	type RoadsQueryMap,
} from "#scene/roads-source-cache"

type RoadsFeature = Pick<MapGeoJSONFeature, "geometry" | "properties">

function createMockMap(features: RoadsFeature[]): {
	map: RoadsQueryMap
	emit: (event: string, payload?: unknown) => void
	setZoom: (zoom: number) => void
	querySpy: ReturnType<typeof vi.fn>
} {
	const listeners = new Map<string, Array<(payload: unknown) => void>>()
	let zoom = 17.5

	const querySpy = vi.fn(() => features)

	const map: RoadsQueryMap = {
		getSource: (id) => (id === MailwomanStreetsTileSetID ? {} : undefined),
		querySourceFeatures: querySpy,
		getCenter: () => ({ lng: -74.006, lat: 40.7128 }),
		getZoom: () => zoom,
		getPitch: () => 45,
		getBearing: () => 0,
		on: (type, listener) => {
			const list = listeners.get(type) ?? []
			list.push(listener as (payload: unknown) => void)
			listeners.set(type, list)
		},
	}

	return {
		map,
		emit: (event, payload) => {
			for (const listener of listeners.get(event) ?? []) {
				listener(payload)
			}
		},
		setZoom: (next) => {
			zoom = next
		},
		querySpy,
	}
}

describe("roads-source-cache", () => {
	it("prefers the dedicated streets tileset over the base tileset", () => {
		expect(resolveRoadsSourceID({ getSource: (id) => id === MailwomanStreetsTileSetID })).toBe(
			MailwomanStreetsTileSetID
		)

		expect(resolveRoadsSourceID({ getSource: (id) => id === MailwomanBaseTileSetID })).toBe(MailwomanBaseTileSetID)
		expect(resolveRoadsSourceID({ getSource: () => undefined })).toBeNull()
	})

	it("shares one querySourceFeatures call across roads, crossings, and lane-divider readers", () => {
		const sample: RoadsFeature[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[-74.01, 40.71],
						[-74, 40.71],
					],
				},
				properties: { kind: "major_road", lanes: 4 },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[-74.01, 40.71],
						[-74.009, 40.71],
					],
				},
				properties: { kind: "path", kind_detail: "crossing", crossing: "marked" },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[-74.01, 40.71],
						[-74.009, 40.71],
					],
				},
				properties: { kind: "path", kind_detail: "crossing", crossing: "unmarked" },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[-74.01, 40.71],
						[-74, 40.71],
					],
				},
				properties: { kind: "highway", lanes: 4, is_tunnel: true },
			},
		]

		const { map, emit, setZoom, querySpy } = createMockMap(sample)

		expect(queryCachedRoadsFeatures(map)).toHaveLength(4)
		expect(queryCachedCrossingFeatures(map)).toHaveLength(1)
		expect(queryCachedLaneDividerFeatures(map)).toHaveLength(1)
		expect(querySpy).toHaveBeenCalledTimes(1)

		// Irrelevant source data must not invalidate the cached snapshot.
		emit("sourcedata", { sourceId: "buildings", isSourceLoaded: true })
		expect(queryCachedRoadsFeatures(map)).toHaveLength(4)
		expect(querySpy).toHaveBeenCalledTimes(1)

		// Streets tile arrival invalidates and triggers a fresh query.
		emit("sourcedata", { sourceId: MailwomanStreetsTileSetID, tile: {} })
		expect(queryCachedRoadsFeatures(map)).toHaveLength(4)
		expect(querySpy).toHaveBeenCalledTimes(2)

		// Camera move invalidates even without a sourcedata event.
		setZoom(18)
		emit("move")
		expect(queryCachedLaneDividerFeatures(map)).toHaveLength(1)
		expect(querySpy).toHaveBeenCalledTimes(3)
	})
})
