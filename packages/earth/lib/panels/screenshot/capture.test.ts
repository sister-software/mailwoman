// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it, vi } from "vitest"

import { captureMapPNG } from "#panels/screenshot/capture"

interface FakeCanvas {
	width: number
	height: number
	clientWidth: number
	clientHeight: number
}

interface DrawCall {
	image: FakeCanvas
	sx: number
	sy: number
	sw: number
	sh: number
	dx: number
	dy: number
	dw: number
	dh: number
}

function makeFakeMap(options: { glCanvas: FakeCanvas; skyCanvas: FakeCanvas | null }) {
	let listener: (() => void) | null = null

	const triggerRepaint = vi.fn(() => {
		const active = listener

		listener = null
		active?.()
	})

	const map = {
		getCanvas: () => options.glCanvas,
		getContainer: () => ({
			parentElement: {
				querySelector: (selector: string) => (selector === "[data-mw-sky-canvas]" ? options.skyCanvas : null),
			},
		}),
		once: (_event: "render", cb: () => void) => {
			listener = cb
		},
		triggerRepaint,
	}

	return { map, triggerRepaint }
}

function makeOutputCanvas(blob: Blob | null) {
	const draws: DrawCall[] = []

	const canvas = {
		width: 0,
		height: 0,
		getContext: (_contextID: "2d") => ({
			drawImage: (
				...args: [
					image: FakeCanvas,
					sx: number,
					sy: number,
					sw: number,
					sh: number,
					dx: number,
					dy: number,
					dw: number,
					dh: number,
				]
			) => {
				const [image, sx, sy, sw, sh, dx, dy, dw, dh] = args

				draws.push({ image, sx, sy, sw, sh, dx, dy, dw, dh })
			},
		}),
		toBlob: (cb: (result: Blob | null) => void) => cb(blob),
	}

	return { canvas, draws }
}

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
