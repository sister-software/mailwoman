// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import type { PlaceGeometry } from "@mailwoman/react/map/overlays/geometry"
import { rectanglePolygon } from "@mailwoman/spatial/geometries/shapes"
import { afterAll, afterEach, describe, expect, test, vi } from "vitest"

const {
	geometryGetMock,
	autocompleteSuggestMock,
	loadUnderseaIndexMock,
	useEarthMapStyleMock,
	useEarthOverlaysMock,
	stateStore,
	refStore,
} = vi.hoisted(() => ({
	geometryGetMock: vi.fn(),
	autocompleteSuggestMock: vi.fn(),
	loadUnderseaIndexMock: vi.fn(),
	useEarthMapStyleMock: vi.fn(() => null),
	useEarthOverlaysMock: vi.fn(() => ({ overlays: [], activateOverlay: vi.fn() })),
	stateStore: { index: 0, values: [] as unknown[] },
	refStore: { index: 0, values: [] as Array<{ current: unknown }> },
}))

function resetHookState() {
	stateStore.index = 0
	stateStore.values = []
	refStore.index = 0
	refStore.values = []
}

function beginRender() {
	stateStore.index = 0
	refStore.index = 0
}

vi.mock("react", () => ({
	useCallback: <T extends (...args: never[]) => unknown>(fn: T): T => fn,
	useEffect: () => {},
	useMemo: <T>(fn: () => T): T => fn(),
	useRef: <T>(initial: T) => {
		const slot = refStore.index++

		if (!(slot in refStore.values)) {
			refStore.values[slot] = { current: initial }
		}

		return refStore.values[slot] as { current: T }
	},
	useState: <T>(initial: T | (() => T)) => {
		const slot = stateStore.index++

		if (!(slot in stateStore.values)) {
			stateStore.values[slot] = typeof initial === "function" ? (initial as () => T)() : initial
		}

		const setState = (next: T | ((prev: T) => T)) => {
			const prev = stateStore.values[slot] as T

			stateStore.values[slot] = typeof next === "function" ? (next as (p: T) => T)(prev) : next
		}

		return [stateStore.values[slot] as T, setState] as const
	},
}))

vi.mock("@mailwoman/react", () => ({
	useReleaseRuntime: vi.fn(),
}))

vi.mock("@mailwoman/react/network/ReachabilityProvider", () => ({
	useConnectivity: () => ({
		reading: { online: true, reachable: true },
		read: () => ({ online: true, reachable: true }),
		recheck: vi.fn(),
	}),
}))

vi.mock("@mailwoman/resolver-wof-wasm/remote/geometry", () => ({
	RemotePlaceGeometryLookup: class {
		get(sprID: number) {
			return geometryGetMock(sprID)
		}
	},
}))

vi.mock("@mailwoman/maplibre-geocoder/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@mailwoman/maplibre-geocoder/api")>()

	return {
		...actual,
		createMailwomanAPIClient: (options: { apiURL: URL | string; autocompleteURL?: URL | string | null }) => ({
			...actual.createMailwomanAPIClient(options),
			suggest: (query: string, suggestOptions?: unknown) => autocompleteSuggestMock(query, suggestOptions),
		}),
	}
})

vi.mock("#runtime/undersea", () => ({
	EMPTY_UNDERSEA_ASSET: { type: "FeatureCollection", features: [] },
	loadUnderseaIndex: loadUnderseaIndexMock,
	underseaPlaceView: vi.fn(),
}))

vi.mock("#runtime/use/geo-bias", () => ({
	useGeoBias: () => ({ active: false, error: null, toggle: vi.fn(), locationRef: { current: null } }),
}))

vi.mock("#runtime/use/gazetteer-reload", () => ({
	usePageScope: () => () => ({ resolve: vi.fn() }),
	useReleaseAssetLoader: () => ({ loadAssets: vi.fn(), disposeAssets: vi.fn() }),
	useStackReloads: () => ({ reloadGazetteer: null, reloadModel: null }),
}))

vi.mock("#runtime/use/map-surface", () => ({
	useEarthMapStyle: useEarthMapStyleMock,
	useEarthOverlays: useEarthOverlaysMock,
}))

vi.resetModules()
afterAll(() => vi.resetModules())

const { useRemoteGeocoderRuntime } = await import("#runtime/use/remote-geocoder-runtime")

const CONFIG = {
	dataOriginURL: new URL("https://public.mailwoman.post/"),
	tileWorkerURL: new URL("https://tiles.mailwoman.post/"),
	basemapTileJSONURL: new URL("https://tiles.mailwoman.post/planet.v4.json"),
	sqliteRuntimeBaseURL: "/sqlite",
	geocoderAPIURL: new URL("https://api.mailwoman.post/"),
	landmarkAPIURL: new URL("https://places.mailwoman.post/"),
	underseaFeaturesURL: new URL("https://public.mailwoman.post/undersea/test.geojson"),
}

const PARIS_GEOMETRY: PlaceGeometry = rectanglePolygon(2.25, 48.81, 2.42, 48.9)

const PARIS: ResolvedPlaceView = {
	id: 101_751_119,
	name: "Paris",
	placetype: "locality",
	lat: 48.8566,
	lon: 2.3522,
	score: 1,
	bbox: null,
	tier: null,
	uncertaintyM: null,
}

afterEach(() => {
	resetHookState()
	geometryGetMock.mockReset()
	autocompleteSuggestMock.mockReset()
	loadUnderseaIndexMock.mockReset()
	useEarthMapStyleMock.mockClear()
	useEarthOverlaysMock.mockClear()
})

const EMPTY_RESULT = {} as ParseResult

describe("useRemoteGeocoderRuntime", () => {
	test("fetches admin polygon geometry through RemotePlaceGeometryLookup and caches it across renders", async () => {
		geometryGetMock.mockResolvedValue(PARIS_GEOMETRY)

		beginRender()
		const first = useRemoteGeocoderRuntime(CONFIG.geocoderAPIURL, { config: CONFIG, initialCenter: [0, 0] })
		const initialPlace = first.runtime.resolveMapPlace!(PARIS, EMPTY_RESULT)

		expect(initialPlace?.geometry).toBeUndefined()
		expect(geometryGetMock).toHaveBeenCalledTimes(1)
		expect(geometryGetMock).toHaveBeenCalledWith(101_751_119)

		// A second call while the first fetch is in flight doesn't start a duplicate request.
		first.runtime.resolveMapPlace!(PARIS, EMPTY_RESULT)
		expect(geometryGetMock).toHaveBeenCalledTimes(1)

		// Flush microtasks so the geometry promise populates React state.
		await Promise.resolve()
		await Promise.resolve()

		beginRender()
		const second = useRemoteGeocoderRuntime(CONFIG.geocoderAPIURL, { config: CONFIG, initialCenter: [0, 0] })
		const enriched = second.runtime.resolveMapPlace!(PARIS, EMPTY_RESULT)

		expect(enriched?.geometry).toEqual(PARIS_GEOMETRY)
		expect(geometryGetMock).toHaveBeenCalledTimes(1)
	})

	test("skips remote polygon fetches for id 0 and street-tier candidates", () => {
		beginRender()
		const handle = useRemoteGeocoderRuntime(CONFIG.geocoderAPIURL, { config: CONFIG, initialCenter: [0, 0] })

		handle.runtime.resolveMapPlace!({ ...PARIS, id: 0 }, EMPTY_RESULT)
		handle.runtime.resolveMapPlace!({ ...PARIS, tier: "address_point" }, EMPTY_RESULT)

		expect(geometryGetMock).not.toHaveBeenCalled()
	})

	test("merges @mailwoman/maplibre-geocoder/api suggestions ahead of UnderseaIndex without duplicating values", async () => {
		autocompleteSuggestMock.mockResolvedValue([
			{
				id: 101_751_119,
				value: "Paris",
				label: "Paris, FR",
				placetype: "locality",
				country: "FR",
				lat: 48.85,
				lon: 2.35,
			},
			{
				id: 85_988_385,
				value: "Paris",
				label: "Paris, US",
				placetype: "locality",
				country: "US",
				lat: 33.66,
				lon: -95.55,
			},
		])

		loadUnderseaIndexMock.mockResolvedValue({
			suggest: () => [
				{ displayName: "Paris", genericTerm: "Seamount" },
				{ displayName: "Paris Guyot", genericTerm: "Guyot" },
			],
		})

		beginRender()
		const handle = useRemoteGeocoderRuntime(CONFIG.geocoderAPIURL, { config: CONFIG, initialCenter: [0, 0] })
		const controller = new AbortController()

		const suggestions = await handle.runtime.autocomplete!("Par", {
			near: { lat: 48.85, lon: 2.35 },
			zoom: 11,
			signal: controller.signal,
		})

		expect(autocompleteSuggestMock).toHaveBeenCalledWith("Par", {
			limit: 6,
			near: { lat: 48.85, lon: 2.35 },
			zoom: 11,
			signal: controller.signal,
		})

		expect(suggestions).toEqual([
			{
				id: 101_751_119,
				value: "Paris",
				label: "Paris, FR",
				placetype: "locality",
				lat: 48.85,
				lon: 2.35,
				countryCode: "FR",
			},
			{
				id: 85_988_385,
				value: "Paris",
				label: "Paris, US",
				placetype: "locality",
				lat: 33.66,
				lon: -95.55,
				countryCode: "US",
			},
			{ value: "Paris Guyot", placetype: "guyot" },
		])
	})

	test("falls back to UnderseaIndex suggestions when @mailwoman/maplibre-geocoder/api suggest rejects", async () => {
		autocompleteSuggestMock.mockRejectedValue(new Error("503"))

		loadUnderseaIndexMock.mockResolvedValue({
			suggest: () => [{ displayName: "Mariana Trench", genericTerm: "Trench" }],
		})

		beginRender()
		const handle = useRemoteGeocoderRuntime(CONFIG.geocoderAPIURL, { config: CONFIG, initialCenter: [0, 0] })

		await expect(handle.runtime.autocomplete!("Mariana")).resolves.toEqual([
			{ value: "Mariana Trench", placetype: "trench" },
		])
	})
})
