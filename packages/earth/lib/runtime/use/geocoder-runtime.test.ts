// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ServiceRegistry } from "async-init"
import { afterAll, afterEach, describe, expect, test, vi } from "vitest"

const { readBasemapSourcesMock, usePageScopeMock, useReleaseAssetLoaderMock, useReleaseRuntimeMock } = vi.hoisted(
	() => ({
		readBasemapSourcesMock: vi.fn(),
		usePageScopeMock: vi.fn((_base: string, shared?: () => ServiceRegistry) => shared ?? vi.fn()),
		useReleaseAssetLoaderMock: vi.fn(() => ({ loadAssets: vi.fn(), disposeAssets: vi.fn() })),
		useReleaseRuntimeMock: vi.fn(() => ({
			ready: true,
			assets: null,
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
	})
)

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

afterEach(() => {
	readBasemapSourcesMock.mockClear()
	usePageScopeMock.mockClear()
	useReleaseAssetLoaderMock.mockClear()
	useReleaseRuntimeMock.mockClear()
})

describe("useHeadlessGeocoderRuntime", () => {
	test("reuses the shared pageScope and never reads planet.v4.json basemap sources", () => {
		const sharedRegistry = new ServiceRegistry()
		const sharedPageScope = vi.fn(() => sharedRegistry)

		const runtime = useHeadlessGeocoderRuntime({ config: CONFIG, pageScope: sharedPageScope })

		expect(runtime.ready).toBe(true)
		expect(typeof runtime.runParse).toBe("function")
		expect(typeof runtime.runParseWithBias).toBe("function")
		expect(usePageScopeMock).toHaveBeenCalledWith("/sqlite", sharedPageScope)
		expect(useReleaseAssetLoaderMock).toHaveBeenCalledTimes(1)
		expect(readBasemapSourcesMock).not.toHaveBeenCalled()
	})
})
