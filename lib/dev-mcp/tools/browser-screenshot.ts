// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `mwdev_browser_screenshot` opens one admitted URL in headless Chromium via Playwright,
 * optionally positions Mailwoman Earth's map camera and hides map chrome, and writes a PNG.
 *
 * URL validation reuses {@link admittedAddresses} from `#check-kit/http-get`.
 * Plaintext `http:` is restricted to loopback (`localhost`, `127.0.0.1`, `[::1]`).
 *
 * `https:` admits public hosts and loopback while refusing RFC 1918 private ranges,
 * link-local metadata (`169.254.0.0/16`), unique-local, multicast, and unspecified ranges.
 */

import { tempRootPathBuilder } from "@mailwoman/core/data-root"
import { writeLocalBuffer } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { resolvePath } from "path-ts"
import { z } from "zod"

import { admittedAddresses, type ResolveHost } from "#check-kit/http-get"
import type { DevTool, DevToolDeps } from "#dev-mcp/result/tool-kit"

const DEFAULT_WIDTH = 1280
const DEFAULT_HEIGHT = 800
const DEFAULT_SCALE = 2
const DEFAULT_SETTLE_MS = 1500
const MAX_DIMENSION = 4096
const MIN_DIMENSION = 100
const MAX_SCALE = 3
const MAX_SETTLE_MS = 60_000
const MAP_READY_TIMEOUT_MS = 30_000
const MAP_IDLE_TIMEOUT_MS = 15_000

const CAMERA_SCHEMA = z.object({
	lat: z.number().min(-90).max(90).describe("Target latitude in decimal degrees."),
	lon: z.number().min(-180).max(180).describe("Target longitude in decimal degrees."),
	zoom: z.number().min(-2).max(24).describe("Target MapLibre zoom level."),
	pitch: z.number().min(0).max(85).optional().describe("Optional camera pitch in degrees (0–85)."),
	bearing: z.number().min(-360).max(360).optional().describe("Optional camera bearing in degrees."),
})

const BROWSER_SCREENSHOT_INPUT_SCHEMA = z.object({
	url: z
		.string()
		.min(1)
		.describe("Target URL. Loopback `http://localhost` / `http://127.0.0.1` and public `https://` URLs are admitted."),
	output_path: z
		.string()
		.min(1)
		.optional()
		.describe("Destination PNG file path. Defaults to a timestamped PNG under the Mailwoman temp root."),
	width: z
		.number()
		.int()
		.min(MIN_DIMENSION)
		.max(MAX_DIMENSION)
		.default(DEFAULT_WIDTH)
		.describe(`Viewport width in CSS pixels (${MIN_DIMENSION}–${MAX_DIMENSION}). Default ${DEFAULT_WIDTH}.`),
	height: z
		.number()
		.int()
		.min(MIN_DIMENSION)
		.max(MAX_DIMENSION)
		.default(DEFAULT_HEIGHT)
		.describe(`Viewport height in CSS pixels (${MIN_DIMENSION}–${MAX_DIMENSION}). Default ${DEFAULT_HEIGHT}.`),
	scale: z
		.number()
		.min(1)
		.max(MAX_SCALE)
		.default(DEFAULT_SCALE)
		.describe(`Device scale factor (1–${MAX_SCALE}). Default ${DEFAULT_SCALE}.`),
	camera: CAMERA_SCHEMA.optional().describe(
		"Optional camera position applied to Mailwoman Earth's `__mailwomanMapCanvas` before capture."
	),
	hide_chrome: z
		.boolean()
		.default(false)
		.describe("Hide Mailwoman Earth floating panels, controls, cards, and footer before capturing."),
	settle_ms: z
		.number()
		.int()
		.min(0)
		.max(MAX_SETTLE_MS)
		.default(DEFAULT_SETTLE_MS)
		.describe(`Extra settle delay in milliseconds after page load or map idle. Default ${DEFAULT_SETTLE_MS}.`),
})

/**
 * Camera parameters passed into the browser capture step.
 */
interface ScreenshotCameraTarget {
	lat: number
	lon: number
	zoom: number
	pitch?: number | undefined
	bearing?: number | undefined
}

/**
 * Observed camera state reported back from Mailwoman Earth when `__mailwomanMapCanvas` is present.
 */
interface ObservedMapCamera {
	lat: number
	lon: number
	zoom: number
	pitch: number
	bearing: number
}

/**
 * Normalized request passed to the browser screenshot capture implementation.
 */
export interface BrowserScreenshotCaptureRequest {
	url: string
	width: number
	height: number
	scale: number
	camera?: ScreenshotCameraTarget | undefined
	hideChrome: boolean
	settleMs: number
}

/**
 * Raw PNG buffer and browser diagnostics returned by the capture implementation.
 */
export interface BrowserScreenshotCaptureOutput {
	png: Buffer
	finalURL: string
	cameraApplied: boolean
	cameraObserved: ObservedMapCamera | null
	consoleErrors: string[]
}

/**
 * Injectable services for unit-testing {@link browserScreenshotTool} without
 * launching Chromium or hitting DNS.
 */
export interface BrowserScreenshotServices {
	resolve?: ResolveHost
	capture?: (request: BrowserScreenshotCaptureRequest) => Promise<BrowserScreenshotCaptureOutput>
	writeBuffer?: (data: Buffer, destination: string) => Promise<void>
}

interface EarthMapHandle {
	jumpTo: (options: { center: [number, number]; zoom: number; pitch?: number; bearing?: number }) => void
	getCenter: () => { lat: number; lng: number }
	getZoom: () => number
	getPitch: () => number
	getBearing: () => number
	once: (event: "idle", listener: () => void) => void
	isStyleLoaded?: () => boolean
}

const HIDE_CHROME_CSS =
	".mw-map-panel, .mw-map-control-stack, .mw-map-footer, .mw-map-card, .mw-map-sheet, .mw-map-menu, .mw-map-progress { display: none !important; }"

/**
 * Validates that `rawURL` uses an admitted scheme and resolves to an admitted address.
 *
 * Plaintext `http:` is permitted for loopback addresses only (`localhost`, `127.0.0.1`, `[::1]`).
 * `https:` permits public hosts and loopback while refusing RFC 1918, link-local metadata,
 * unique-local, multicast, and unspecified ranges.
 */
export async function validateScreenshotURL(rawURL: string, resolve?: ResolveHost): Promise<URL> {
	let parsed: URL

	try {
		parsed = new URL(rawURL)
	} catch {
		throw new Error(`Invalid URL ${stringifyJSON(rawURL)}.`)
	}

	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error(
			`Browser screenshots admit http (loopback only) and https URLs only; ${parsed.href} uses ${parsed.protocol.slice(0, -1)}.`
		)
	}

	const loopbackOnly = parsed.protocol === "http:"

	await admittedAddresses(parsed, resolve, loopbackOnly)

	return parsed
}

async function captureWithPlaywright(
	request: BrowserScreenshotCaptureRequest
): Promise<BrowserScreenshotCaptureOutput> {
	const { chromium } = await import("@playwright/test")
	const browser = await chromium.launch({ headless: true })

	try {
		const page = await browser.newPage({
			viewport: { width: request.width, height: request.height },
			deviceScaleFactor: request.scale,
		})

		const consoleErrors: string[] = []

		page.on("console", (message) => {
			if (message.type() === "error") {
				consoleErrors.push(message.text())
			}
		})

		page.on("pageerror", (error) => {
			consoleErrors.push(error instanceof Error ? error.message : String(error))
		})

		await page.goto(request.url, { waitUntil: "load" })

		let cameraApplied = false

		if (request.camera) {
			await page.waitForFunction(() => Reflect.get(globalThis, "__mailwomanMapCanvas") != null, undefined, {
				timeout: MAP_READY_TIMEOUT_MS,
			})

			const target = request.camera
			const idleTimeoutMs = Math.max(request.settleMs, MAP_IDLE_TIMEOUT_MS)

			cameraApplied = await page.evaluate(
				async ({ camera, timeoutMs }) => {
					const map = Reflect.get(globalThis, "__mailwomanMapCanvas") as EarthMapHandle | undefined

					if (!map) return false

					const idlePromise = new Promise<void>((resolve) => {
						const timer = setTimeout(resolve, timeoutMs)

						map.once("idle", () => {
							clearTimeout(timer)
							resolve()
						})
					})

					map.jumpTo({
						center: [camera.lon, camera.lat],
						zoom: camera.zoom,
						...(camera.pitch != null ? { pitch: camera.pitch } : {}),
						...(camera.bearing != null ? { bearing: camera.bearing } : {}),
					})

					await idlePromise

					return true
				},
				{ camera: target, timeoutMs: idleTimeoutMs }
			)
		}

		if (request.hideChrome) {
			await page.addStyleTag({ content: HIDE_CHROME_CSS })
		}

		if (request.settleMs > 0) {
			await page.waitForTimeout(request.settleMs)
		}

		const cameraObserved = await page.evaluate((): ObservedMapCamera | null => {
			const map = Reflect.get(globalThis, "__mailwomanMapCanvas") as EarthMapHandle | undefined

			if (!map) return null

			const center = map.getCenter()

			return {
				lat: center.lat,
				lon: center.lng,
				zoom: map.getZoom(),
				pitch: map.getPitch(),
				bearing: map.getBearing(),
			}
		})

		const png = await page.screenshot({ type: "png" })

		return {
			png,
			finalURL: page.url(),
			cameraApplied,
			cameraObserved,
			consoleErrors,
		}
	} finally {
		await browser.close()
	}
}

function defaultOutputPath(): string {
	const stamp = new Date().toISOString().replaceAll(/[:.]/gu, "-")

	return resolvePath(tempRootPathBuilder("screenshots", `screenshot-${stamp}.png`))
}

/**
 * The `mwdev_browser_screenshot` tool.
 */
export const browserScreenshotTool = (_deps: DevToolDeps, services: BrowserScreenshotServices = {}): DevTool => ({
	name: "mwdev_browser_screenshot",
	description:
		"Capture a PNG screenshot of a loopback http URL (`localhost` / `127.0.0.1`) or public https URL in headless " +
		"Chromium via Playwright and write it to `output_path`. Optionally positions Mailwoman Earth's map camera " +
		"(`lat`, `lon`, `zoom`, `pitch`, `bearing`), hides Earth map chrome (`hide_chrome`), and returns pixel " +
		"dimensions, byte length, observed camera state, and any console errors. Refuses private RFC 1918, link-local, " +
		"cloud metadata, and non-HTTP schemes.",
	inputSchema: BROWSER_SCREENSHOT_INPUT_SCHEMA,
	handler: async (args) => {
		const startedAt = Date.now()
		const input = BROWSER_SCREENSHOT_INPUT_SCHEMA.parse(args)
		const parsedURL = await validateScreenshotURL(input.url, services.resolve)
		const destination = input.output_path != null ? resolvePath(input.output_path) : defaultOutputPath()

		const capture = services.capture ?? captureWithPlaywright
		const writeBuffer = services.writeBuffer ?? ((data: Buffer, target: string) => writeLocalBuffer(data, target))

		const captured = await capture({
			url: parsedURL.href,
			width: input.width,
			height: input.height,
			scale: input.scale,
			camera: input.camera,
			hideChrome: input.hide_chrome,
			settleMs: input.settle_ms,
		})

		await writeBuffer(captured.png, destination)

		return {
			url: parsedURL.href,
			final_url: captured.finalURL,
			output_path: destination,
			width: input.width,
			height: input.height,
			scale: input.scale,
			pixel_width: Math.round(input.width * input.scale),
			pixel_height: Math.round(input.height * input.scale),
			bytes: captured.png.byteLength,
			hide_chrome: input.hide_chrome,
			settle_ms: input.settle_ms,
			camera_applied: captured.cameraApplied,
			camera_observed: captured.cameraObserved,
			console_errors: captured.consoleErrors,
			elapsed_ms: Date.now() - startedAt,
		}
	},
})
