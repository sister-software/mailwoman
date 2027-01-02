// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { ServiceRegistry } from "async-init"
import { afterAll, afterEach, describe, expect, test, vi } from "vitest"

const {
	readBasemapSourcesMock,
	usePageScopeMock,
	useReleaseAssetLoaderMock,
	useReleaseRuntimeMock,
	loadPointReaderMock,
	loadUnderseaIndexMock,
} = vi.hoisted(() => ({
	readBasemapSourcesMock: vi.fn(),
	usePageScopeMock: vi.fn((_base: string, shared?: () => ServiceRegistry) => shared ?? vi.fn()),
	useReleaseAssetLoaderMock: vi.fn(() => ({ loadAssets: vi.fn(), disposeAssets: vi.fn() })),
	useReleaseRuntimeMock: vi.fn(() => ({
		ready: true,
		assets: null as unknown,
		manifest: null,
		manifestAbsent: false,
		selectedRelease: null,
		selectedVersion: null,
		loadingProgress: null,
		loadingStepLabels: [],
		loadingStepIndex: 0,
		loadingByteFraction: null,
		loadingLedger: null,
		errorMessage: null,
		retry: vi.fn(),
		selectVersion: vi.fn(),
		activeBackend: "wasm",
		updateAssets: vi.fn(),
	})),
	loadPointReaderMock: vi.fn(async () => () => null),
	loadUnderseaIndexMock: vi.fn(async () => null),
}))

vi.mock("react", () => ({
	useCallback: <T extends (...args: never[]) => unknown>(fn: T): T => fn,
	useEffect: (fn: () => void | (() => void)) => {
		fn()
	},
	useMemo: <T>(fn: () => T): T => fn(),
	useRef: <T>(initial: T) => ({ current: initial }),
	useState: <T>(initial: T | (() => T)) => [typeof initial === "function" ? (initial as () => T)() : initial, vi.fn()],
}))

vi.mock("@mailwoman/react", () => ({
	useReleaseRuntime: useReleaseRuntimeMock,
}))

vi.mock("#runtime/basemap/sources", () => ({
	BUILD_ONLY_SOURCE_LAYERS: new Set(),
	readBasemapSources: readBasemapSourcesMock,
}))

vi.mock("#runtime/point/point-reader", () => ({
	loadPointReader: loadPointReaderMock,
}))

vi.mock("#runtime/undersea", () => ({
	loadUnderseaIndex: loadUnderseaIndexMock,
	underseaPlaceView: vi.fn(),
}))

vi.mock("#runtime/use/geo-bias", () => ({
	useGeoBias: () => ({ active: false, error: null, toggle: vi.fn(), locationRef: { current: null } }),
}))

vi.mock("#runtime/use/gazetteer-reload", () => ({
	usePageScope: usePageScopeMock,
	useReleaseAssetLoader: useReleaseAssetLoaderMock,
	useStackReloads: () => ({ reloadGazetteer: null, reloadModel: null }),
}))

vi.resetModules()
afterAll(() => vi.resetModules())

const { PolygonDatabaseService } = await import("#runtime/page-services")
const { useHeadlessGeocoderRuntime } = await import("#runtime/use/geocoder-runtime")

const CONFIG = {
	dataOriginURL: new URL("https://public.mailwoman.post/"),
	tileWorkerURL: new URL("https://tiles.mailwoman.post/"),
	basemapTileJSONURL: new URL("https://tiles.mailwoman.post/planet.v4.json"),
	sqliteRuntimeBaseURL: "/sqlite",
	geocoderAPIURL: new URL("https://api.mailwoman.post/"),
	landmarkAPIURL: new URL("https://places.mailwoman.post/"),
	underseaFeaturesURL: new URL("https://public.mailwoman.post/undersea/test.geojson"),
}

function makeNode(tag: AddressNode["tag"], value: string, start: number, end: number): AddressNode {
	return { tag, value, start, end, confidence: 0.95, children: [] }
}

afterEach(() => {
	readBasemapSourcesMock.mockClear()
	usePageScopeMock.mockClear()
	useReleaseAssetLoaderMock.mockClear()
	useReleaseRuntimeMock.mockClear()
	vi.unstubAllGlobals()
})

describe("useHeadlessGeocoderRuntime", () => {
	test("reuses the shared pageScope and never reads planet.v4.json basemap sources", () => {
		const sharedRegistry = new ServiceRegistry()

		sharedRegistry.define(PolygonDatabaseService, { build: () => ({ get: async () => null, close: () => {} }) })
		const sharedPageScope = vi.fn(() => sharedRegistry)

		const runtime = useHeadlessGeocoderRuntime({ config: CONFIG, pageScope: sharedPageScope })

		expect(runtime.ready).toBe(true)
		expect(typeof runtime.runParse).toBe("function")
		expect(typeof runtime.runParseWithBias).toBe("function")
		expect(usePageScopeMock).toHaveBeenCalledWith("/sqlite", sharedPageScope)
		expect(useReleaseAssetLoaderMock).toHaveBeenCalledTimes(1)
		expect(readBasemapSourcesMock).not.toHaveBeenCalled()
	})

	test("extracts crossing pairs and dispatches RemoteStreetTable.findCrossings in browser-local mode", async () => {
		const roots: AddressNode[] = [
			makeNode("intersection_a", "Astor Ct", 0, 8),
			makeNode("intersection_b", "Dietz Ave", 11, 20),
			makeNode("locality", "Lake Grove", 22, 32),
			makeNode("region", "NY", 34, 36),
		]

		const tree: AddressTree = { raw: "Astor Ct & Dietz Ave, Lake Grove, NY", roots }

		const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
			const url = new URL(String(input))

			if (url.pathname === "/v1/crossings") {
				return Response.json({
					hits: [{ lat: 40.863897, lon: -73.119311, nodes: 1 }],
					source: "openstreetmap",
					sourceOrder: "registers-first",
					osmRelease: "2026-10-26",
					attribution: "© OpenStreetMap contributors",
					license: "ODbL-1.0",
				})
			}

			return Response.json({ hits: [] })
		})

		vi.stubGlobal("fetch", fetchMock)

		useReleaseRuntimeMock.mockReturnValueOnce({
			ready: true,
			assets: {
				client: {
					classify: vi.fn(async () => ({
						tree,
						nodes: roots.map(({ tag, value, confidence, start, end }) => ({ tag, value, confidence, start, end })),
						kindResult: null,
						knownFormats: [],
						timing: { shape: 1, classify: 2 },
						fstActive: false,
						fstProvenance: null,
					})),
					postcodeFallback: vi.fn(async () => null),
				},
				lookup: {
					findPlace: vi.fn(async (query: { text: string }) => {
						if (query.text.toLowerCase() === "lake grove") {
							return [
								{
									id: 85_978_479,
									name: "Lake Grove",
									placetype: "locality",
									country: "US",
									lat: 40.8618,
									lon: -73.1185,
									score: 1,
								},
							]
						}

						if (query.text.toLowerCase() === "ny" || query.text.toLowerCase() === "new york") {
							return [
								{
									id: 85_688_543,
									name: "New York",
									placetype: "region",
									country: "US",
									lat: 42.9,
									lon: -75.5,
									score: 1,
								},
							]
						}

						return []
					}),
				},
				hasAnchorLookup: false,
				fstActive: false,
				supportsTrace: false,
				calibrator: null,
				gazetteerError: null,
			},
			manifest: null,
			manifestAbsent: false,
			selectedRelease: null,
			selectedVersion: null,
			loadingProgress: null,
			loadingStepLabels: [],
			loadingStepIndex: 0,
			loadingByteFraction: null,
			loadingLedger: null,
			errorMessage: null,
			retry: vi.fn(),
			selectVersion: vi.fn(),
			activeBackend: "wasm",
			updateAssets: vi.fn(),
		})

		const sharedRegistry = new ServiceRegistry()

		sharedRegistry.define(PolygonDatabaseService, { build: () => ({ get: async () => null, close: () => {} }) })
		const sharedPageScope = vi.fn(() => sharedRegistry)
		const runtime = useHeadlessGeocoderRuntime({ config: CONFIG, pageScope: sharedPageScope })

		const result = await runtime.runParseWithBias!("Astor Ct & Dietz Ave, Lake Grove, NY", null, {
			onStage: vi.fn(),
		})

		const crossingCall = fetchMock.mock.calls.find(([url]) => new URL(String(url)).pathname === "/v1/crossings")

		expect(crossingCall).toBeDefined()

		const crossingURL = new URL(String(crossingCall![0]))

		expect(crossingURL.searchParams.get("first")).toBe("Astor Ct")
		expect(crossingURL.searchParams.get("second")).toBe("Dietz Ave")
		expect(crossingURL.searchParams.get("country")).toBe("US")
		expect(crossingURL.searchParams.getAll("place")).toEqual(["85978479"])
		expect(crossingURL.searchParams.get("near")).toBe("40.8618,-73.1185")
		expect(crossingURL.searchParams.get("radius")).toBe("15000")

		expect(result.resolved).toMatchObject({
			name: "Astor Ct & Dietz Ave",
			placetype: "intersection",
			lat: 40.863897,
			lon: -73.119311,
			uncertaintyM: 25,
		})

		expect(result.matches?.find((match) => match.tag === "intersection_a")).toMatchObject({
			matched: true,
			placetype: "intersection",
			name: "Astor Ct & Dietz Ave",
		})
	})

	test("resolves postcode-scoped intersections in browser-local mode when places is empty", async () => {
		const roots: AddressNode[] = [
			makeNode("intersection_a", "Astor Ct", 0, 8),
			makeNode("intersection_b", "Dietz Ave", 11, 20),
			makeNode("postcode", "11755", 22, 27),
		]

		const tree: AddressTree = { raw: "Astor Ct & Dietz Ave, 11755", roots }

		const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
			const url = new URL(String(input))

			if (url.pathname === "/v1/crossings") {
				return Response.json({
					hits: [{ lat: 40.863897, lon: -73.119311, nodes: 1 }],
					source: "openstreetmap",
					sourceOrder: "registers-first",
					osmRelease: "2026-10-26",
					attribution: "© OpenStreetMap contributors",
					license: "ODbL-1.0",
				})
			}

			return Response.json({ hits: [] })
		})

		vi.stubGlobal("fetch", fetchMock)

		useReleaseRuntimeMock.mockReturnValueOnce({
			ready: true,
			assets: {
				client: {
					classify: vi.fn(async () => ({
						tree,
						nodes: roots.map(({ tag, value, confidence, start, end }) => ({ tag, value, confidence, start, end })),
						kindResult: null,
						knownFormats: [],
						timing: { shape: 1, classify: 2 },
						fstActive: false,
						fstProvenance: null,
					})),
					postcodeFallback: vi.fn(async () => null),
				},
				lookup: {
					findPlace: vi.fn(async (query: { text: string }) => {
						if (query.text === "11755") {
							return [
								{
									id: 420_011_755,
									name: "11755",
									placetype: "postalcode",
									country: "US",
									lat: 40.8618,
									lon: -73.1185,
									score: 1,
								},
							]
						}

						return []
					}),
				},
				hasAnchorLookup: false,
				fstActive: false,
				supportsTrace: false,
				calibrator: null,
				gazetteerError: null,
			},
			manifest: null,
			manifestAbsent: false,
			selectedRelease: null,
			selectedVersion: null,
			loadingProgress: null,
			loadingStepLabels: [],
			loadingStepIndex: 0,
			loadingByteFraction: null,
			loadingLedger: null,
			errorMessage: null,
			retry: vi.fn(),
			selectVersion: vi.fn(),
			activeBackend: "wasm",
			updateAssets: vi.fn(),
		})

		const sharedRegistry = new ServiceRegistry()

		sharedRegistry.define(PolygonDatabaseService, { build: () => ({ get: async () => null, close: () => {} }) })
		const runtime = useHeadlessGeocoderRuntime({ config: CONFIG, pageScope: () => sharedRegistry })

		const result = await runtime.runParseWithBias!("Astor Ct & Dietz Ave, 11755", null, {
			onStage: vi.fn(),
		})

		const crossingCall = fetchMock.mock.calls.find(([url]) => new URL(String(url)).pathname === "/v1/crossings")

		expect(crossingCall).toBeDefined()

		const crossingURL = new URL(String(crossingCall![0]))

		expect(crossingURL.searchParams.get("country")).toBe("US")
		expect(crossingURL.searchParams.getAll("place")).toEqual([])
		expect(crossingURL.searchParams.get("near")).toBe("40.8618,-73.1185")

		expect(result.resolved).toMatchObject({
			name: "Astor Ct & Dietz Ave",
			placetype: "intersection",
			lat: 40.863897,
			lon: -73.119311,
		})
	})
})
