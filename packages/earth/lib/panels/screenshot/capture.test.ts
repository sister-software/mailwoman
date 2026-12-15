// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it, vi } from "vitest"

import {
	captureMapPNG,
	findSkyCanvas,
	SKY_CANVAS_SELECTOR,
	type CaptureCanvasLike,
	type CaptureMapHandle,
	type OutputCanvasLike,
} from "#panels/screenshot/capture"

interface DrawCall {
	image: CaptureCanvasLike
	sx: number
	sy: number
	sw: number
	sh: number
	dx: number
	dy: number
	dw: number
	dh: number
}

function makeFakeMap(options: { glCanvas: CaptureCanvasLike; skyCanvas: CaptureCanvasLike | null }): {
	map: CaptureMapHandle<CaptureCanvasLike>
	triggerRepaint: ReturnType<typeof vi.fn>
} {
	let listener: (() => void) | null = null

	const triggerRepaint = vi.fn(() => {
		const active = listener

		listener = null
		active?.()
	})

	const map: CaptureMapHandle<CaptureCanvasLike> = {
		getCanvas: () => options.glCanvas,
		getContainer: () => ({
			parentElement: {
				querySelector: (selector: string) => (selector === SKY_CANVAS_SELECTOR ? options.skyCanvas : null),
			},
		}),
		once: (_event, cb) => {
			listener = cb
		},
		triggerRepaint,
	}

	return { map, triggerRepaint }
}

function makeOutputCanvas(blob: Blob | null): {
	canvas: OutputCanvasLike<CaptureCanvasLike>
	draws: DrawCall[]
} {
	const draws: DrawCall[] = []

	const canvas: OutputCanvasLike<CaptureCanvasLike> = {
		width: 0,
		height: 0,
		getContext: () => ({
			drawImage: (...args) => {
				const [image, sx, sy, sw, sh, dx, dy, dw, dh] = args

				draws.push({ image, sx, sy, sw, sh, dx, dy, dw, dh })
			},
		}),
		toBlob: (cb) => cb(blob),
	}

	return { canvas, draws }
}

describe("findSkyCanvas", () => {
	it("locates the [data-mw-sky-canvas] sibling beside the map container", () => {
		const skyCanvas = { width: 2000, height: 1200, clientWidth: 1000, clientHeight: 600 }
		const glCanvas = { width: 2000, height: 1200, clientWidth: 1000, clientHeight: 600 }
		const { map } = makeFakeMap({ glCanvas, skyCanvas })

		expect(findSkyCanvas(map)).toBe(skyCanvas)
	})
})

describe("captureMapPNG", () => {
	it("subscribes to render, triggers a repaint, and composites sky underneath the WebGL canvas with DPR scaling", async () => {
		const skyCanvas = { width: 2560, height: 1600, clientWidth: 1280, clientHeight: 800 }
		const glCanvas = { width: 2560, height: 1600, clientWidth: 1280, clientHeight: 800 }
		const { map, triggerRepaint } = makeFakeMap({ glCanvas, skyCanvas })
		const expectedBlob = new Blob(["png-bytes"], { type: "image/png" })
		const { canvas, draws } = makeOutputCanvas(expectedBlob)

		const blob = await captureMapPNG(map, {
			crop: { x: 100, y: 40, width: 1080, height: 720 },
			output: { width: 2160, height: 1440 },
			createCanvas: () => canvas,
		})

		expect(triggerRepaint).toHaveBeenCalledTimes(1)
		expect(blob).toBe(expectedBlob)
		expect(canvas.width).toBe(2160)
		expect(canvas.height).toBe(1440)
		expect(draws).toHaveLength(2)

		expect(draws[0]).toEqual({
			image: skyCanvas,
			sx: 200,
			sy: 80,
			sw: 2160,
			sh: 1440,
			dx: 0,
			dy: 0,
			dw: 2160,
			dh: 1440,
		})

		expect(draws[1]).toEqual({
			image: glCanvas,
			sx: 200,
			sy: 80,
			sw: 2160,
			sh: 1440,
			dx: 0,
			dy: 0,
			dw: 2160,
			dh: 1440,
		})
	})

	it("skips the sky draw when no sky canvas is present", async () => {
		const glCanvas = { width: 1280, height: 800, clientWidth: 1280, clientHeight: 800 }
		const { map } = makeFakeMap({ glCanvas, skyCanvas: null })
		const expectedBlob = new Blob(["png"], { type: "image/png" })
		const { canvas, draws } = makeOutputCanvas(expectedBlob)

		await captureMapPNG(map, {
			crop: { x: 0, y: 0, width: 1280, height: 800 },
			output: { width: 1280, height: 800 },
			createCanvas: () => canvas,
		})

		expect(draws).toHaveLength(1)
		expect(draws[0]?.image).toBe(glCanvas)
	})

	it("rejects when toBlob yields null", async () => {
		const glCanvas = { width: 800, height: 600, clientWidth: 800, clientHeight: 600 }
		const { map } = makeFakeMap({ glCanvas, skyCanvas: null })
		const { canvas } = makeOutputCanvas(null)

		await expect(
			captureMapPNG(map, {
				crop: { x: 0, y: 0, width: 800, height: 600 },
				output: { width: 800, height: 600 },
				createCanvas: () => canvas,
			})
		).rejects.toThrow(/failed to encode/i)
	})
})
