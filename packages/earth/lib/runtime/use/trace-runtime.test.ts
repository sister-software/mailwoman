// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterAll, afterEach, describe, expect, test, vi } from "vitest"

const { loadReleaseMock, traceMock, releaseMock, terminateMock, openEarthRangeDatabaseMock, openRangeDatabaseMock } =
	vi.hoisted(() => ({
		loadReleaseMock: vi.fn(),
		traceMock: vi.fn(),
		releaseMock: vi.fn(),
		terminateMock: vi.fn(),
		openEarthRangeDatabaseMock: vi.fn(),
		openRangeDatabaseMock: vi.fn(),
	}))

let capturedLoadAssets: ((release: unknown, ctx: unknown) => Promise<unknown>) | null = null

vi.mock("react", () => ({
	useCallback: <T extends (...args: never[]) => unknown>(fn: T): T => fn,
	useEffect: () => {},
	useRef: <T>(initial: T) => ({ current: initial }),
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

vi.mock("#runtime/parser/factory", () => ({
	resolveORTWASMURL: () => "/assets/ort-wasm-simd-threaded.wasm",
	spawnParserWorker: () => ({
		loadRelease: loadReleaseMock,
		trace: traceMock,
		release: releaseMock,
		terminate: terminateMock,
	}),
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
	loadReleaseMock.mockReset()
	traceMock.mockReset()
	releaseMock.mockReset()
	terminateMock.mockReset()
	openEarthRangeDatabaseMock.mockReset()
	openRangeDatabaseMock.mockReset()
})

describe("useTraceRuntime", () => {
	test("loads the classifier in the Parser Web Worker and never opens candidate.db", async () => {
		loadReleaseMock.mockResolvedValue({
			modelBytes: 1024,
			backend: "wasm (1 MB int8)",
			fstActive: true,
			fstProvenance: null,
			supportsTrace: true,
			hasAnchorLookup: false,
			calibrationTable: null,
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

		expect(loadReleaseMock).toHaveBeenCalledTimes(1)
		expect(loadReleaseMock.mock.calls[0]?.[2]).toEqual({ ortWASMURL: "/assets/ort-wasm-simd-threaded.wasm" })
		expect(openEarthRangeDatabaseMock).not.toHaveBeenCalled()
		expect(openRangeDatabaseMock).not.toHaveBeenCalled()
	})
})
