// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterAll, afterEach, describe, expect, test, vi } from "vitest"

const { loadReleaseAssetsMock, openEarthRangeDatabaseMock, openRangeDatabaseMock } = vi.hoisted(() => ({
	loadReleaseAssetsMock: vi.fn(),
	openEarthRangeDatabaseMock: vi.fn(),
	openRangeDatabaseMock: vi.fn(),
}))

let capturedLoadAssets: ((release: unknown, ctx: unknown) => Promise<unknown>) | null = null

vi.mock("react", () => ({
	useCallback: <T extends (...args: never[]) => unknown>(fn: T): T => fn,
	useEffect: () => {},
	useMemo: <T>(factory: () => T): T => factory(),
}))

vi.mock("@mailwoman/react", () => ({
	useReleaseRuntime: (options: { loadAssets: (release: unknown, ctx: unknown) => Promise<unknown> }) => {
		capturedLoadAssets = options.loadAssets

		return {
			assets: null,
			selectedRelease: null,
			selectedVersion: null,
			ready: false,
			manifestAbsent: false,
			loadingProgress: null,
			errorMessage: null,
		}
	},
}))

vi.mock("onnxruntime-web/ort-wasm-simd-threaded.wasm?url", () => ({
	default: "/assets/ort-wasm-simd-threaded.wasm",
}))

vi.mock("mailwoman/browser-runtime/load-assets", () => ({
	loadReleaseAssets: loadReleaseAssetsMock,
}))

vi.mock("#runtime/range-database", () => ({
	openEarthRangeDatabase: openEarthRangeDatabaseMock,
}))

vi.mock("@mailwoman/resolver-wof-wasm/httpvfs/database", () => ({
	openRangeDatabase: openRangeDatabaseMock,
}))

vi.mock("#memory/profile", () => ({
	guardHeavyPhase: async (_phase: unknown, run: () => Promise<unknown>) => run(),
}))

vi.mock("#memory/ledger", () => ({
	reportModelBytes: () => {},
}))

vi.mock("#runtime/use/geocoder-runtime", () => ({
	takeReleasesManifest: async () => null,
}))

vi.resetModules()
afterAll(() => vi.resetModules())

const { useTraceRuntime } = await import("#runtime/use/trace-runtime")

afterEach(() => {
	capturedLoadAssets = null
	loadReleaseAssetsMock.mockReset()
	openEarthRangeDatabaseMock.mockReset()
	openRangeDatabaseMock.mockReset()
})

describe("useTraceRuntime", () => {
	test("loads the classifier without gazetteer options and never opens candidate.db", async () => {
		loadReleaseAssetsMock.mockResolvedValue({
			classifier: { traceParse: async () => null },
			modelBytes: 1024,
			lookup: null,
			release: async () => {},
		})

		useTraceRuntime()
		expect(capturedLoadAssets).not.toBeNull()

		const release = { version: "v12.0.0", label: "v12.0.0", hasFST: true, hasWOFDB: true }

		const ctx = {
			signal: new AbortController().signal,
			setProgress: () => {},
			setStepLabels: () => {},
			setStepIndex: () => {},
			setBackend: () => {},
		}

		await capturedLoadAssets!(release, ctx)

		expect(loadReleaseAssetsMock).toHaveBeenCalledTimes(1)

		const options = loadReleaseAssetsMock.mock.calls[0]![2] as {
			gazetteer?: unknown
			ortWASMURL?: string
		}

		expect(options.ortWASMURL).toBe("/assets/ort-wasm-simd-threaded.wasm")
		expect(options.gazetteer).toBeUndefined()
		expect(openEarthRangeDatabaseMock).not.toHaveBeenCalled()
		expect(openRangeDatabaseMock).not.toHaveBeenCalled()
	})
})
