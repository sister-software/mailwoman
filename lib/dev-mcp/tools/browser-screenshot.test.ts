// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { resolvePath } from "path-ts"
import { describe, expect, it, vi } from "vitest"

import type { ResolveHost } from "#check-kit/http-get"
import type { DevToolDeps } from "#dev-mcp/result/tool-kit"
import { browserScreenshotTool } from "#dev-mcp/tools/browser-screenshot"

type ScreenshotServices = NonNullable<Parameters<typeof browserScreenshotTool>[1]>

type ScreenshotCapture = NonNullable<ScreenshotServices["capture"]>

type CaptureRequest = Parameters<ScreenshotCapture>[0]

type CaptureOutput = Awaited<ReturnType<ScreenshotCapture>>

function resolvesTo(address: string): ResolveHost {
	return async () => [{ address, family: address.includes(":") ? 6 : 4 }]
}

async function validateThroughTool(url: string, resolve?: ResolveHost): Promise<string> {
	let capturedURL = ""

	const tool = browserScreenshotTool({} as DevToolDeps, {
		resolve,
		capture: async (request) => {
			capturedURL = request.url

			return {
				png: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
				finalURL: request.url,
				cameraApplied: false,
				cameraObserved: null,
				consoleErrors: [],
			}
		},
		writeBuffer: async () => undefined,
	})

	await tool.handler({ url })

	return capturedURL
}

describe("URL validation in mwdev_browser_screenshot", () => {
	it("admits loopback http URLs and public https URLs", async () => {
		expect(await validateThroughTool("http://localhost:7771/", resolvesTo("127.0.0.1"))).toBe("http://localhost:7771/")
		expect(await validateThroughTool("http://127.0.0.1:7771/?runtime=fake")).toBe("http://127.0.0.1:7771/?runtime=fake")

		expect(await validateThroughTool("https://earth.mailwoman.post/", resolvesTo("93.184.216.34"))).toBe(
			"https://earth.mailwoman.post/"
		)
	})

	it("rejects plaintext http to non-loopback public hosts", async () => {
		await expect(validateThroughTool("http://earth.mailwoman.post/", resolvesTo("93.184.216.34"))).rejects.toThrow(
			/loopback only/
		)
	})

	it.each([
		"https://10.0.0.1/",
		"https://172.16.0.5/",
		"https://192.168.1.20/",
		"https://169.254.169.254/latest/meta-data/",
		"http://169.254.169.254/latest/meta-data/",
		"https://[fe80::1]/",
		"https://[fc00::1]/",
	])("rejects private, link-local, or metadata URL %s", async (blocked) => {
		await expect(validateThroughTool(blocked)).rejects.toThrow(/private, link-local|loopback only/)
	})

	it("rejects hostnames that resolve to private or metadata addresses", async () => {
		await expect(validateThroughTool("https://internal.example/", resolvesTo("10.20.30.40"))).rejects.toThrow(
			/private, link-local/
		)

		await expect(validateThroughTool("https://meta.example/", resolvesTo("169.254.169.254"))).rejects.toThrow(
			/private, link-local/
		)
	})

	it.each(["file:///etc/passwd", "data:text/html,<h1>x</h1>", "javascript:alert(1)", "ftp://example.com/a.png"])(
		"rejects non-HTTP scheme %s",
		async (url) => {
			await expect(validateThroughTool(url)).rejects.toThrow(/http \(loopback only\) and https URLs only/)
		}
	)
})

describe("mwdev_browser_screenshot", () => {
	it("captures via the injected implementation, writes the PNG file, and returns structured metadata", async () => {
		await using scratch = await temporaryDirectory("mwdev-browser-screenshot-")
		const outputPath = resolvePath(scratch.path("earth.png"))
		const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
		const seenRequests: CaptureRequest[] = []

		const capture = vi.fn(async (request: CaptureRequest): Promise<CaptureOutput> => {
			seenRequests.push(request)

			return {
				png: pngBytes,
				finalURL: request.url,
				cameraApplied: true,
				cameraObserved: { lat: 35.6762, lon: 139.6503, zoom: 14, pitch: 45, bearing: 10 },
				consoleErrors: [],
			}
		})

		const services: ScreenshotServices = {
			resolve: resolvesTo("127.0.0.1"),
			capture,
		}

		const tool = browserScreenshotTool({} as DevToolDeps, services)

		expect(tool.name).toBe("mwdev_browser_screenshot")

		const result = (await tool.handler({
			url: "http://localhost:7771/?runtime=fake",
			output_path: outputPath,
			width: 1280,
			height: 720,
			scale: 2,
			camera: { lat: 35.6762, lon: 139.6503, zoom: 14, pitch: 45, bearing: 10 },
			hide_chrome: true,
			settle_ms: 250,
		})) as Record<string, unknown>

		expect(capture).toHaveBeenCalledTimes(1)

		expect(seenRequests[0]).toEqual({
			url: "http://localhost:7771/?runtime=fake",
			width: 1280,
			height: 720,
			scale: 2,
			camera: { lat: 35.6762, lon: 139.6503, zoom: 14, pitch: 45, bearing: 10 },
			hideChrome: true,
			settleMs: 250,
		})

		expect(result).toMatchObject({
			url: "http://localhost:7771/?runtime=fake",
			final_url: "http://localhost:7771/?runtime=fake",
			output_path: outputPath,
			width: 1280,
			height: 720,
			scale: 2,
			pixel_width: 2560,
			pixel_height: 1440,
			bytes: pngBytes.byteLength,
			hide_chrome: true,
			settle_ms: 250,
			camera_applied: true,
			camera_observed: { lat: 35.6762, lon: 139.6503, zoom: 14, pitch: 45, bearing: 10 },
			console_errors: [],
		})

		const written = await readLocalBuffer(outputPath)

		expect(written.equals(pngBytes)).toBe(true)
	})

	it("refuses blocked URLs before invoking capture", async () => {
		const capture = vi.fn()
		const tool = browserScreenshotTool({} as DevToolDeps, { capture })

		await expect(tool.handler({ url: "http://169.254.169.254/latest/meta-data/" })).rejects.toThrow(/loopback only/)
		expect(capture).not.toHaveBeenCalled()
	})
})
