// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Captures the live MapLibre WebGL canvas and the globe starfield sky canvas into one cropped PNG.
 *
 * MapLibre leaves `preserveDrawingBuffer` disabled by default so normal frames avoid an extra buffer copy.
 * This helper subscribes to one `render` event and calls `triggerRepaint()` so it reads the WebGL
 * canvas synchronously while the freshly drawn frame is still resident in the drawing buffer.
 */

import type { CropRect, OutputDimensions } from "./presets.ts"

/**
 * Minimal canvas surface needed for compositing and PNG export.
 */
export interface CaptureCanvasLike {
	width: number
	height: number
	clientWidth: number
	clientHeight: number
}

/**
 * Arguments for the 9-argument `CanvasRenderingContext2D.drawImage` crop-and-scale call.
 */
export type DrawImageCropArgs<Canvas extends CaptureCanvasLike = HTMLCanvasElement> = [
	image: Canvas,
	sx: number,
	sy: number,
	sw: number,
	sh: number,
	dx: number,
	dy: number,
	dw: number,
	dh: number,
]

/**
 * Minimal 2D rendering context needed to composite the sky and map layers.
 */
export interface Capture2DContextLike<Canvas extends CaptureCanvasLike = HTMLCanvasElement> {
	drawImage: (...args: DrawImageCropArgs<Canvas>) => void
}

/**
 * Minimal output canvas surface used by {@link captureMapPNG}.
 */
export interface OutputCanvasLike<Canvas extends CaptureCanvasLike = HTMLCanvasElement> {
	width: number
	height: number
	getContext: (contextID: "2d") => Capture2DContextLike<Canvas> | null
	toBlob: (callback: (blob: Blob | null) => void, type?: string) => void
}

/**
 * Minimal container element surface used to locate the sibling starfield canvas.
 */
export interface CaptureContainerLike {
	parentElement: {
		querySelector: (selector: string) => unknown
	} | null
}

/**
 * Minimal MapLibre map surface required to capture a rendered frame.
 */
export interface CaptureMapHandle<Canvas extends CaptureCanvasLike = HTMLCanvasElement> {
	getCanvas: () => Canvas
	getContainer: () => CaptureContainerLike
	once: (event: "render", listener: () => void) => unknown
	triggerRepaint: () => void
}

/**
 * Options for {@link captureMapPNG}.
 */
export interface CaptureMapPNGOptions<Canvas extends CaptureCanvasLike = HTMLCanvasElement> {
	crop: CropRect
	output: OutputDimensions
	/**
	 * Optional sky canvas override.
	 *
	 * Defaults to querying `[data-mw-sky-canvas]` beside the map container.
	 */
	skyCanvas?: Canvas | null
	/**
	 * Optional offscreen canvas factory, injected by unit tests running under Node.
	 */
	createCanvas?: () => OutputCanvasLike<Canvas>
}

/**
 * Selector matching the procedural star sky canvas rendered behind the globe by `MapCanvas`.
 */
export const SKY_CANVAS_SELECTOR = "[data-mw-sky-canvas]"

function isCaptureCanvas(value: unknown): value is CaptureCanvasLike {
	if (value == null || typeof value !== "object") return false

	const candidate = value as Partial<CaptureCanvasLike>

	return (
		typeof candidate.width === "number" &&
		typeof candidate.height === "number" &&
		typeof candidate.clientWidth === "number" &&
		typeof candidate.clientHeight === "number"
	)
}

/**
 * Locates the starfield sky canvas rendered beside `map`'s container, or returns `null` when absent.
 */
export function findSkyCanvas<Canvas extends CaptureCanvasLike = HTMLCanvasElement>(
	map: CaptureMapHandle<Canvas>
): Canvas | null {
	const found = map.getContainer().parentElement?.querySelector(SKY_CANVAS_SELECTOR) ?? null

	return isCaptureCanvas(found) ? (found as Canvas) : null
}

function sourceRectFor(
	canvas: CaptureCanvasLike,
	crop: CropRect,
	fallbackCSSWidth: number,
	fallbackCSSHeight: number
): { sx: number; sy: number; sw: number; sh: number } {
	const cssWidth = canvas.clientWidth > 0 ? canvas.clientWidth : fallbackCSSWidth
	const cssHeight = canvas.clientHeight > 0 ? canvas.clientHeight : fallbackCSSHeight
	const scaleX = cssWidth > 0 ? canvas.width / cssWidth : 1
	const scaleY = cssHeight > 0 ? canvas.height / cssHeight : 1

	const sx = Math.max(0, Math.min(canvas.width, Math.round(crop.x * scaleX)))
	const sy = Math.max(0, Math.min(canvas.height, Math.round(crop.y * scaleY)))
	const maxW = Math.max(1, canvas.width - sx)
	const maxH = Math.max(1, canvas.height - sy)
	const sw = Math.max(1, Math.min(maxW, Math.round(crop.width * scaleX)))
	const sh = Math.max(1, Math.min(maxH, Math.round(crop.height * scaleY)))

	return { sx, sy, sw, sh }
}

function defaultCreateCanvas(): OutputCanvasLike<HTMLCanvasElement> {
	return document.createElement("canvas")
}

/**
 * Captures one cropped PNG frame by compositing the starfield sky canvas underneath MapLibre's WebGL canvas.
 */
export async function captureMapPNG(
	map: CaptureMapHandle<HTMLCanvasElement>,
	options: CaptureMapPNGOptions<HTMLCanvasElement>
): Promise<Blob>

export async function captureMapPNG<Canvas extends CaptureCanvasLike>(
	map: CaptureMapHandle<Canvas>,
	options: CaptureMapPNGOptions<Canvas> & { createCanvas: () => OutputCanvasLike<Canvas> }
): Promise<Blob>

export async function captureMapPNG(
	map: CaptureMapHandle<HTMLCanvasElement>,
	options: CaptureMapPNGOptions<HTMLCanvasElement>
): Promise<Blob> {
	const { crop, output } = options
	const createCanvas = options.createCanvas ?? defaultCreateCanvas

	if (crop.width <= 0 || crop.height <= 0 || output.width <= 0 || output.height <= 0) {
		throw new Error("Screenshot crop and output dimensions must be positive.")
	}

	const skyCanvas = "skyCanvas" in options ? (options.skyCanvas ?? null) : findSkyCanvas(map)

	return new Promise<Blob>((resolve, reject) => {
		map.once("render", () => {
			try {
				const glCanvas = map.getCanvas()

				if (glCanvas.width <= 0 || glCanvas.height <= 0) {
					reject(new Error("Map canvas has zero dimensions."))

					return
				}

				const target = createCanvas()

				target.width = output.width
				target.height = output.height

				const ctx = target.getContext("2d")

				if (!ctx) {
					reject(new Error("2D canvas context unavailable for screenshot export."))

					return
				}

				const fallbackCSSWidth = glCanvas.clientWidth > 0 ? glCanvas.clientWidth : glCanvas.width
				const fallbackCSSHeight = glCanvas.clientHeight > 0 ? glCanvas.clientHeight : glCanvas.height

				if (skyCanvas && skyCanvas.width > 0 && skyCanvas.height > 0) {
					const skyRect = sourceRectFor(skyCanvas, crop, fallbackCSSWidth, fallbackCSSHeight)

					ctx.drawImage(skyCanvas, skyRect.sx, skyRect.sy, skyRect.sw, skyRect.sh, 0, 0, output.width, output.height)
				}

				const mapRect = sourceRectFor(glCanvas, crop, fallbackCSSWidth, fallbackCSSHeight)

				ctx.drawImage(glCanvas, mapRect.sx, mapRect.sy, mapRect.sw, mapRect.sh, 0, 0, output.width, output.height)

				target.toBlob((blob) => {
					if (blob) {
						resolve(blob)
					} else {
						reject(new Error("Browser failed to encode the screenshot PNG."))
					}
				}, "image/png")
			} catch (error) {
				reject(error instanceof Error ? error : new Error(String(error)))
			}
		})

		map.triggerRepaint()
	})
}

/**
 * Downloads `blob` as `filename` through a transient object URL.
 */
export function downloadBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob)
	const link = document.createElement("a")

	link.href = url
	link.download = filename
	link.rel = "noopener"
	link.click()

	setTimeout(() => URL.revokeObjectURL(url), 1000)
}
