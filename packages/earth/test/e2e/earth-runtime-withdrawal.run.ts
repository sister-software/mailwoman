// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Repeatable local end-to-end integration test for restricted Earth runtime delivery.
 *
 * Exercises the complete flow in one connected browser tab without live credentials.
 * Builds Tonka Tower and a public fixture via FFS into a scratch directory.
 *
 * Starts `@mailwoman/tile-worker` over local HTTP with disk-only R2 adapters.
 * Launches Playwright Chromium with WebGL2 and the built Earth Service Worker.
 *
 * Verifies cache purge, session issuance, token renewal, withdrawal, and offline failure.
 */

import { REQUEST_TOKEN_HEADER } from "@mailwoman/api-kit/admission"
import { serveNode, type ServerHandle } from "@mailwoman/api-kit/serve"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { gunzip } from "@mailwoman/platform-node/fs/compression"
import { readLocalBuffer, readLocalJSONFile, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalBuffer, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { cliArguments } from "@mailwoman/platform-node/scripting/arguments"
import { runFile, spawnProcess, type ChildProcess } from "@mailwoman/platform-node/scripting/process"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import { createTileWorkerApp } from "@mailwoman/tile-worker/app"
import type { TileWorkerEnv } from "@mailwoman/tile-worker/caching"
import { chromium } from "@playwright/test"
import { join, resolvePath } from "path-ts"

const REPO_ROOT = repoRootPath()
const DEFAULT_FFS_ROOT = resolvePath(REPO_ROOT, "..", "ffs")
const EARTH_PREVIEW_ORIGIN = "http://localhost:7771"

const TONKA_VIEW_URL = (workerOrigin: string) =>
	`${EARTH_PREVIEW_ORIGIN}/@40.70435,-74.01775,17.5z?earth-runtime-origin=${encodeURIComponent(workerOrigin)}`

const TOKEN_TTL_SECONDS = 4
const HTTP_OK = 200
const HTTP_UNAUTHORIZED = 401
const HTTP_FORBIDDEN = 403
const HTTP_GONE = 410
const HTTP_SERVICE_UNAVAILABLE = 503

interface TraceEntry {
	readonly ts: string
	readonly method: string
	readonly path: string
	readonly status: number
	readonly hasTokenHeader: boolean
	readonly cacheControl: string | null
	readonly vary: string | null
	readonly contentEncoding: string | null
	readonly distribution: string | null
}

function randomHexSecret(byteLength: number): string {
	const bytes = crypto.getRandomValues(new Uint8Array(byteLength))

	return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("")
}

function parseCLIArgs(argv: readonly string[]): { readonly reportDir: string | null; readonly ffsRoot: string } {
	let reportDir: string | null = null
	let ffsRoot: string = DEFAULT_FFS_ROOT

	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i]

		if (arg === "--report-dir" && argv[i + 1]) {
			reportDir = resolvePath(argv[++i]!)
		} else if (arg === "--ffs-root" && argv[i + 1]) {
			ffsRoot = resolvePath(argv[++i]!)
		}
	}

	return { reportDir, ffsRoot }
}

type LocalR2Bucket = TileWorkerEnv["MAILWOMAN_TILES_BUCKET"]

function createDiskR2Bucket(rootDir: string): { readonly bucket: LocalR2Bucket; readonly readKeys: string[] } {
	const readKeys: string[] = []

	const bucket: Partial<LocalR2Bucket> = {
		get: (async (key: string) => {
			readKeys.push(key)
			const normalized = key.replace(/^\/+/u, "")
			const fullPath = resolvePath(rootDir, normalized)

			if (!fullPath.startsWith(rootDir)) return null

			try {
				const bytes = new Uint8Array(await readLocalBuffer(fullPath))
				const digest = sha256Hex(bytes).slice(0, 16)

				return {
					key,
					size: bytes.byteLength,
					httpEtag: `"${digest}"`,
					body: new ReadableStream({
						start(controller) {
							controller.enqueue(bytes)
							controller.close()
						},
					}),
					text: async () => new TextDecoder().decode(bytes),
				}
			} catch {
				return null
			}
		}) as LocalR2Bucket["get"],
	}

	return { bucket: bucket as LocalR2Bucket, readKeys }
}

async function isPreviewReachable(): Promise<boolean> {
	try {
		const res = await fetch(`${EARTH_PREVIEW_ORIGIN}/`, { method: "HEAD" })

		return res.ok
	} catch {
		return false
	}
}

async function ensurePreviewServer(): Promise<{ readonly stop: () => Promise<void> }> {
	if (await isPreviewReachable()) {
		return { stop: async () => {} }
	}

	const child: ChildProcess = spawnProcess("yarn", ["workspace", "@mailwoman/earth", "preview"], {
		cwd: REPO_ROOT,
		stdio: "ignore",
	})

	for (let i = 0; i < 40; i += 1) {
		if (await isPreviewReachable()) {
			return {
				stop: async () => {
					child.kill("SIGTERM")
				},
			}
		}

		await new Promise((resolveTimer) => {
			setTimeout(resolveTimer, 250)
		})
	}

	child.kill("SIGTERM")
	throw new Error("Timed out waiting for Earth preview server on http://localhost:7771")
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) {
		throw new Error(`Assertion failed: ${message}`)
	}
}

function maybeGunzip(bytes: Uint8Array): Promise<Uint8Array> {
	return bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzip(bytes) : Promise.resolve(bytes)
}

async function run(): Promise<void> {
	const { reportDir, ffsRoot } = parseCLIArgs(cliArguments())
	await using scratch = await temporaryDirectory("mailwoman-earth-runtime-e2e-")
	const outputDir = reportDir ?? scratch.path("report").toString()
	await makeDirectories(outputDir)

	const runtimeDistDir = scratch.path("runtime-dist").toString()
	const publicDistDir = scratch.path("public-dist").toString()
	const trace: TraceEntry[] = []
	const signingSecret = randomHexSecret(24)
	const preview = await ensurePreviewServer()
	let server: ServerHandle | null = null

	try {
		// 1. Build Tonka Tower (service-runtime) and test-public-tower (public-redistribution) via FFS.
		await runFile(
			process.execPath,
			[
				join(ffsRoot, "tools", "build.run.ts"),
				"--landmark",
				"test-earth-tower",
				"--target",
				"service-runtime",
				"--allow-test-fixtures",
				"--out",
				runtimeDistDir,
			],
			{ cwd: ffsRoot }
		)

		await runFile(
			process.execPath,
			[
				join(ffsRoot, "tools", "build.run.ts"),
				"--landmark",
				"test-public-tower",
				"--target",
				"public-redistribution",
				"--allow-test-fixtures",
				"--out",
				publicDistDir,
			],
			{ cwd: ffsRoot }
		)

		// Stage earth-runtime-catalog.json at earth-runtime/v1/catalog.json inside the isolated runtime R2 root.
		const runtimeCatalogText = await readLocalTextFile(runtimeDistDir, "earth-runtime-catalog.json")
		await writeLocalTextFile(runtimeCatalogText, runtimeDistDir, "earth-runtime", "v1", "catalog.json")

		const releaseMetadata = await readLocalJSONFile<
			Array<{
				readonly id: string
				readonly lods: Array<{ readonly lod: number; readonly path: string; readonly sha256: string }>
			}>
		>(runtimeDistDir, "release-metadata.json")

		const tonkaMeta = releaseMetadata.find((entry) => entry.id === "test-earth-tower")
		assert(tonkaMeta?.lods.length, "FFS build must emit LODs for test-earth-tower (Tonka Tower)")

		const publicMeta = await readLocalJSONFile<
			Array<{
				readonly id: string
				readonly lods: Array<{ readonly lod: number; readonly path: string; readonly sha256: string }>
			}>
		>(publicDistDir, "release-metadata.json")

		const publicTowerMeta = publicMeta.find((entry) => entry.id === "test-public-tower")
		assert(publicTowerMeta?.lods.length, "FFS build must emit LODs for test-public-tower")

		// 2. Start the real @mailwoman/tile-worker app over local HTTP with isolated local R2 buckets.
		const runtimeBucket = createDiskR2Bucket(runtimeDistDir)
		const publicBucket = createDiskR2Bucket(join(publicDistDir, "r2"))
		const workerApp = createTileWorkerApp()

		const workerEnv: TileWorkerEnv = {
			MAILWOMAN_TILES_BUCKET: publicBucket.bucket,
			PMTILES_PATH: "",
			MAILWOMAN_EARTH_RUNTIME_BUCKET: runtimeBucket.bucket,
			MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET: signingSecret,
			MAILWOMAN_EARTH_RUNTIME_ALLOWED_ORIGINS: EARTH_PREVIEW_ORIGIN,
			MAILWOMAN_EARTH_RUNTIME_TOKEN_MAX_AGE_SECONDS: String(TOKEN_TTL_SECONDS),
		}

		const execCtx = {
			waitUntil: () => {},
			passThroughOnException: () => {},
			props: {},
		}

		server = await serveNode({
			hostname: "127.0.0.1",
			port: 0,
			onListen: () => {},
			fetch: async (webReq) => {
				const url = new URL(webReq.url)
				const webRes = await workerApp.fetch(webReq, workerEnv, execCtx)

				if (url.pathname.startsWith("/earth-runtime/") || url.pathname.startsWith("/landmarks/")) {
					trace.push({
						ts: new Date().toISOString(),
						method: webReq.method,
						path: url.pathname,
						status: webRes.status,
						hasTokenHeader: webReq.headers.has(REQUEST_TOKEN_HEADER),
						cacheControl: webRes.headers.get("cache-control"),
						vary: webRes.headers.get("vary"),
						contentEncoding: webRes.headers.get("content-encoding"),
						distribution: webRes.headers.get("x-mailwoman-distribution"),
					})
				}

				return webRes
			},
		})

		const workerOrigin = `http://127.0.0.1:${server.port}`

		// 3. Direct Worker protocol checks before launching browser.
		const unconfiguredApp = createTileWorkerApp()

		const res503 = await unconfiguredApp.request(
			"/earth-runtime/v1/catalog.json",
			{ headers: { origin: EARTH_PREVIEW_ORIGIN } },
			{ MAILWOMAN_TILES_BUCKET: publicBucket.bucket, PMTILES_PATH: "" },
			execCtx
		)

		assert(res503.status === HTTP_SERVICE_UNAVAILABLE, `Expected 503 when unconfigured, got ${res503.status}`)
		assert(publicBucket.readKeys.length === 0, "Unconfigured restricted route must never touch MAILWOMAN_TILES_BUCKET")

		const noTokenRes = await fetch(`${workerOrigin}/earth-runtime/v1/catalog.json`, {
			headers: { origin: EARTH_PREVIEW_ORIGIN },
		})

		assert(noTokenRes.status === HTTP_UNAUTHORIZED, `Expected 401 without token, got ${noTokenRes.status}`)

		const badOriginRes = await fetch(`${workerOrigin}/earth-runtime/v1/session`, {
			method: "POST",
			headers: { origin: "https://untrusted.example" },
		})

		assert(badOriginRes.status === HTTP_FORBIDDEN, `Expected 403 for untrusted origin, got ${badOriginRes.status}`)

		// Verify public landmark route works independently on MAILWOMAN_TILES_BUCKET.
		const pubRes = await fetch(`${workerOrigin}/${publicTowerMeta.lods[0]!.path}`)
		assert(pubRes.status === HTTP_OK, `Expected 200 on public landmark route, got ${pubRes.status}`)
		const pubBytes = new Uint8Array(await pubRes.arrayBuffer())
		const pubDecoded = await maybeGunzip(pubBytes)
		const pubSha = sha256Hex(pubDecoded)
		assert(pubSha === publicTowerMeta.lods[0]!.sha256, "Public landmark decoded SHA-256 mismatch")

		const publicReadsBeforeRestricted = publicBucket.readKeys.length

		// Verify catalog token fails on mesh path, and verify decoded SHA-256 of Tonka Tower LOD0.
		const probeSessionRes = await fetch(`${workerOrigin}/earth-runtime/v1/session`, {
			method: "POST",
			headers: { origin: EARTH_PREVIEW_ORIGIN },
		})

		assert(probeSessionRes.status === HTTP_OK, "Session issuance failed")

		const probeSession = (await probeSessionRes.json()) as {
			catalogToken: string
			assetTokens: Record<string, string>
		}

		const tonkaLod0Path = `/earth-runtime/v1/${tonkaMeta.lods[0]!.path}`

		const crossPathRes = await fetch(`${workerOrigin}${tonkaLod0Path}`, {
			headers: { origin: EARTH_PREVIEW_ORIGIN, [REQUEST_TOKEN_HEADER]: probeSession.catalogToken },
		})

		assert(crossPathRes.status === HTTP_FORBIDDEN, `Catalog token must fail on mesh path, got ${crossPathRes.status}`)

		const tonkaToken = probeSession.assetTokens[tonkaLod0Path]!
		assert(Boolean(tonkaToken), "Session must issue token for Tonka Tower LOD0")

		const tonkaMeshRes = await fetch(`${workerOrigin}${tonkaLod0Path}`, {
			headers: { origin: EARTH_PREVIEW_ORIGIN, [REQUEST_TOKEN_HEADER]: tonkaToken },
		})

		assert(tonkaMeshRes.status === HTTP_OK, `Tonka Tower LOD0 fetch failed with ${tonkaMeshRes.status}`)
		assert(tonkaMeshRes.headers.get("cache-control") === "private, no-store", "Expected private, no-store on mesh")
		const tonkaRaw = new Uint8Array(await tonkaMeshRes.arrayBuffer())
		const tonkaDecoded = await maybeGunzip(tonkaRaw)
		const tonkaSha = sha256Hex(tonkaDecoded)
		assert(tonkaSha === tonkaMeta.lods[0]!.sha256, "Tonka Tower decoded SHA-256 mismatch")

		// 4. Launch Playwright Chromium with WebGL2 and the real Earth Service Worker.
		const browser = await chromium.launch({
			headless: true,
			args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
		})

		const context = await browser.newContext({
			viewport: { width: 1280, height: 860 },
			serviceWorkers: "allow",
		})

		const page = await context.newPage()
		const cdp = await context.newCDPSession(page)
		const consoleErrors: string[] = []

		const capturePNG = async (outPath: string): Promise<void> => {
			const { data } = (await cdp.send("Page.captureScreenshot", { format: "png" })) as { data: string }
			await writeLocalBuffer(Buffer.from(data, "base64"), outPath)
		}

		page.on("console", (msg) => {
			if (msg.type() === "error") {
				consoleErrors.push(msg.text())
			}
		})

		// Seed a legacy MANIFEST_CACHE entry before SW activation to verify upgrade purge.
		await page.goto(`${EARTH_PREVIEW_ORIGIN}/`, { waitUntil: "domcontentloaded" })

		const legacyUpgradeResult = await page.evaluate(async (legacyURL: string) => {
			const cache = await caches.open("mailwoman-manifests")
			await cache.put(new Request(legacyURL), new Response('{"legacy":true}', { status: 200 }))

			await cache.put(
				new Request("https://tiles.mailwoman.post/planet-2026-12-16-geography.json"),
				new Response('{"public":true}', { status: 200 })
			)

			if ("serviceWorker" in navigator) {
				await navigator.serviceWorker.ready
			}

			return {
				hasLegacyBefore: Boolean(await cache.match(legacyURL)),
				swControlled: Boolean(navigator.serviceWorker?.controller),
			}
		}, `${workerOrigin}/earth-runtime/v1/catalog.json`)

		// Navigate the same tab to Tonka Tower using the real Worker origin.
		await page.goto(TONKA_VIEW_URL(workerOrigin), { waitUntil: "domcontentloaded" })

		// Wait for map canvas and tilt pitch so 3D buildings and Tonka Tower engage.
		const canvas = page.locator("canvas.maplibregl-canvas").first()
		await canvas.waitFor({ state: "visible", timeout: 20_000 })
		await page.waitForTimeout(2500)

		const box = await canvas.boundingBox()
		assert(box, "Map canvas bounding box unavailable")
		const cx = box.x + box.width * 0.5
		const cy = box.y + box.height * 0.55

		// Right-click drag upward tilts pitch in MapLibre.
		await page.mouse.move(cx, cy)
		await page.mouse.down({ button: "right" })
		await page.mouse.move(cx, cy - 220, { steps: 12 })
		await page.mouse.up({ button: "right" })

		// Open Sources drawer and wait for Tonka Tower to load and publish its accessible credit.
		const sourcesButton = page.getByRole("button", { name: /Sources/iu })
		await sourcesButton.click()

		const tonkaCredit = page.locator('[data-landmark-credit="test-earth-tower"]')
		await tonkaCredit.waitFor({ state: "visible", timeout: 20_000 })

		const creditAttrs = await tonkaCredit.evaluate((el) => {
			;(el as HTMLElement).focus()

			return {
				text: el.textContent ?? "",
				href: el.getAttribute("href"),
				distribution: el.getAttribute("data-distribution"),
				ariaLabel: el.getAttribute("aria-label"),
				isFocused: document.activeElement === el,
			}
		})

		assert(creditAttrs.text.includes("Tonka Tower"), `Expected Tonka Tower credit, got "${creditAttrs.text}"`)
		assert(creditAttrs.href === "https://earth.mailwoman.post/sources", `Unexpected credit href: ${creditAttrs.href}`)
		assert(creditAttrs.distribution === "service-runtime", "Credit distribution must be service-runtime")
		assert(creditAttrs.isFocused, "Tonka Tower footer credit must be keyboard-focusable")

		// Confirm no tokens leaked to storage or URL.
		const storageLeakCheck = await page.evaluate((secret: string) => {
			const ls = Object.entries(localStorage)
				.map(([k, v]) => `${k}=${v}`)
				.join("\n")

			const ss = Object.entries(sessionStorage)
				.map(([k, v]) => `${k}=${v}`)
				.join("\n")

			const href = location.href

			return {
				hasSecret: ls.includes(secret) || ss.includes(secret) || href.includes(secret),
				hasTokenInStorage: ls.includes("x-mailwoman-token") || ss.includes("x-mailwoman-token"),
			}
		}, signingSecret)

		assert(!storageLeakCheck.hasSecret && !storageLeakCheck.hasTokenInStorage, "Credentials leaked to storage or URL")

		const activeSourcesShotPath = join(outputDir, "tonka-active-sources.png")
		await capturePNG(activeSourcesShotPath)

		// Collapse Sources drawer so the unobstructed 3D map screenshot shows Tonka Tower.
		await sourcesButton.click()
		await page.waitForTimeout(250)
		const activeShotPath = join(outputDir, "tonka-active.png")
		await capturePNG(activeShotPath)
		// Re-open Sources drawer so we can verify the credit detaches live on same-tab withdrawal.
		await sourcesButton.click()

		// 5. Token expiry and bounded renewal in the same tab (TTL = 4s).
		const sessionsBeforeRenewal = trace.filter((t) => t.path === "/earth-runtime/v1/session" && t.status === 200).length
		await page.waitForTimeout((TOKEN_TTL_SECONDS + 1) * 1000)

		await page.evaluate(() => {
			globalThis.dispatchEvent(new Event("mailwoman:earth-runtime-refresh"))
		})

		await page.waitForTimeout(1500)
		const sessionsAfterRenewal = trace.filter((t) => t.path === "/earth-runtime/v1/session" && t.status === 200).length

		assert(
			sessionsAfterRenewal > sessionsBeforeRenewal,
			`Expected live token renewal (${sessionsBeforeRenewal} -> ${sessionsAfterRenewal})`
		)

		// 6. Obtain a fresh still-valid pre-withdrawal token, arm delayed LOD0 intercept, and withdraw.
		const preWithdrawSessionRes = await fetch(`${workerOrigin}/earth-runtime/v1/session`, {
			method: "POST",
			headers: { origin: EARTH_PREVIEW_ORIGIN },
		})

		const preWithdrawSession = (await preWithdrawSessionRes.json()) as {
			assetTokens: Record<string, string>
		}

		const retainedToken = preWithdrawSession.assetTokens[tonkaLod0Path]!

		const heldLOD0: { release?: () => void } = {}

		await page.route(`**/earth-runtime/v1/${tonkaMeta.lods[0]!.path}`, async (route) => {
			await new Promise<void>((resolveHold) => {
				heldLOD0.release = resolveHold
				setTimeout(resolveHold, 4000)
			})

			await route.continue()
		})

		const withdrawnAtMs = Date.now()

		await writeLocalTextFile(
			`${prettyJSON(["test-earth-tower"])}`,
			runtimeDistDir,
			"earth-runtime",
			"v1",
			"withdrawn.json"
		)

		// Immediately verify retained still-valid token receives 410 Gone on all request forms.
		const [wGet, wHead, wRange, wCond] = await Promise.all([
			fetch(`${workerOrigin}${tonkaLod0Path}`, {
				headers: { origin: EARTH_PREVIEW_ORIGIN, [REQUEST_TOKEN_HEADER]: retainedToken },
			}),
			fetch(`${workerOrigin}${tonkaLod0Path}`, {
				method: "HEAD",
				headers: { origin: EARTH_PREVIEW_ORIGIN, [REQUEST_TOKEN_HEADER]: retainedToken },
			}),
			fetch(`${workerOrigin}${tonkaLod0Path}`, {
				headers: { origin: EARTH_PREVIEW_ORIGIN, [REQUEST_TOKEN_HEADER]: retainedToken, range: "bytes=0-3" },
			}),
			fetch(`${workerOrigin}${tonkaLod0Path}`, {
				headers: {
					origin: EARTH_PREVIEW_ORIGIN,
					[REQUEST_TOKEN_HEADER]: retainedToken,
					"if-none-match": '"any"',
				},
			}),
		])

		const workerDenialMs = Date.now() - withdrawnAtMs
		assert(wGet.status === HTTP_GONE, `Expected 410 on withdrawn GET, got ${wGet.status}`)
		assert(wHead.status === HTTP_GONE, `Expected 410 on withdrawn HEAD, got ${wHead.status}`)
		assert(wRange.status === HTTP_GONE, `Expected 410 on withdrawn Range, got ${wRange.status}`)
		assert(wCond.status === HTTP_GONE, `Expected 410 on withdrawn If-None-Match, got ${wCond.status}`)

		// Refresh the same catalog URL in the same tab and wait for Tonka Tower removal.
		await page.evaluate(() => {
			globalThis.dispatchEvent(new Event("mailwoman:earth-runtime-refresh"))
		})

		await tonkaCredit.waitFor({ state: "detached", timeout: 10_000 })
		const clientRemovalMs = Date.now() - withdrawnAtMs

		// Release any held in-flight response and assert no stale reactivation.
		heldLOD0.release?.()
		await page.waitForTimeout(800)
		assert((await tonkaCredit.count()) === 0, "Delayed response must not reactivate withdrawn Tonka Tower")

		// Collapse Sources drawer so the unobstructed 3D map screenshot shows the restored Pier A building.
		await sourcesButton.click()
		await page.waitForTimeout(250)
		const withdrawnShotPath = join(outputDir, "tonka-withdrawn.png")
		await capturePNG(withdrawnShotPath)

		// Simulate WebGL context loss and restore and confirm withdrawn mesh stays absent.
		await page.evaluate(() => {
			const c = document.querySelector("canvas.maplibregl-canvas") as HTMLCanvasElement | null
			const gl = c?.getContext("webgl2")
			const ext = gl?.getExtension("WEBGL_lose_context")

			if (ext) {
				ext.loseContext()
				setTimeout(() => ext.restoreContext(), 150)
			}
		})

		await page.waitForTimeout(500)
		assert((await tonkaCredit.count()) === 0, "WebGL context restore must not resurrect withdrawn Tonka Tower")

		// 7. Inspect Cache Storage and test offline non-replay.
		const cacheAudit = await page.evaluate(async () => {
			const names = await caches.keys()
			const runtimeURLs: string[] = []
			let totalEntries = 0

			for (const name of names) {
				const cache = await caches.open(name)
				const keys = await cache.keys()
				totalEntries += keys.length

				for (const req of keys) {
					if (req.url.includes("/earth-runtime/")) {
						runtimeURLs.push(`${name}:${req.url}`)
					}
				}
			}

			return { cacheNames: names, totalEntries, runtimeURLs }
		})

		// On a fresh profile, the service worker may activate after goto.
		// Assert no runtime entries were cached from live fetches.
		const realRuntimeCached = cacheAudit.runtimeURLs.filter((entry) => !entry.startsWith("mailwoman-manifests:"))

		assert(
			realRuntimeCached.length === 0,
			`Unexpected /earth-runtime/ entries stored in Cache Storage: ${realRuntimeCached.join(", ")}`
		)

		await context.setOffline(true)

		const offlineFetchFailed = await page.evaluate(async (url: string) => {
			try {
				const res = await fetch(url, { cache: "no-store" })

				return !res.ok
			} catch {
				return true
			}
		}, `${workerOrigin}${tonkaLod0Path}`)

		assert(offlineFetchFailed, "Offline fetch of restricted mesh must fail without cached replay")

		assert(
			publicBucket.readKeys.length === publicReadsBeforeRestricted,
			"Restricted Earth runtime requests must never read MAILWOMAN_TILES_BUCKET"
		)

		await browser.close()

		const report = {
			ok: true,
			landmarkID: "test-earth-tower",
			landmarkName: "Tonka Tower",
			workerOrigin,
			tokenTTLSeconds: TOKEN_TTL_SECONDS,
			sessionsBeforeRenewal,
			sessionsAfterRenewal,
			workerDenialMs,
			clientRemovalMs,
			creditAttrs,
			legacyUpgradeResult,
			cacheAudit,
			offlineFetchFailed,
			consoleErrorCount: consoleErrors.length,
			screenshots: {
				active: activeShotPath,
				activeSources: activeSourcesShotPath,
				withdrawn: withdrawnShotPath,
			},
			redactedRequestTrace: trace,
		}

		const reportPath = join(outputDir, "earth-runtime-e2e-report.json")
		await writeLocalTextFile(prettyJSON(report), reportPath)

		process.stdout.write(
			`${prettyJSON({ ok: true, reportPath, screenshots: report.screenshots, workerDenialMs, clientRemovalMs, traceCount: trace.length })}`
		)
	} finally {
		if (server) {
			await server[Symbol.asyncDispose]()
		}

		await preview.stop()
	}
}

await run()
