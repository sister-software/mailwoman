// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The page side of an app's service worker.
 *
 *   When a deploy's new worker takes control of an open page, the page keeps running the
 *   JavaScript the previous worker served unless it already booted the new build over the network.
 *   The takeover listener compares the activating worker's build commit against
 *   the page's own build commit so fresh navigations skip reloading while older
 *   tabs reload once before deleted lazy chunks fail.
 */

const WORKER_BUILD_MESSAGE_TYPE = "mailwoman-worker-build"
const BUILD_QUERY_TIMEOUT_MS = 1000
const STALE_MODULE_ACTIVATION_FALLBACK_MS = 1500

/**
 * Default cache prefixes cleared by {@linkcode resetAppShellAndReload}.
 *
 * Scoped strictly to Workbox precache and build-scoped app assets so gigabyte-scale
 * gazetteer, release, and tile caches survive recovery.
 */
const DEFAULT_APP_SHELL_CACHE_PREFIXES: readonly string[] = ["workbox-precache", "mailwoman-app-assets-"]

/**
 * Whether a service-worker message asks the worker to reply with its compiled build commit.
 */
export function isWorkerBuildMessage(data: unknown): boolean {
	return typeof data === "object" && data != null && (data as { type?: unknown }).type === WORKER_BUILD_MESSAGE_TYPE
}

function readControllerBuild(
	worker: Pick<ServiceWorker, "postMessage">,
	timeoutMs = BUILD_QUERY_TIMEOUT_MS
): Promise<string | null> {
	if (typeof MessageChannel !== "function") return Promise.resolve(null)

	return new Promise((resolve) => {
		const channel = new MessageChannel()
		let settled = false

		const finish = (build: string | null): void => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			channel.port1.onmessage = null
			channel.port1.close()
			resolve(build)
		}

		const timer = setTimeout(() => finish(null), timeoutMs)

		channel.port1.onmessage = (event: MessageEvent<unknown>) => {
			const reply = event.data as { build?: unknown } | null
			finish(typeof reply?.build === "string" ? reply.build : null)
		}

		try {
			worker.postMessage({ type: WORKER_BUILD_MESSAGE_TYPE }, [channel.port2])
		} catch {
			finish(null)
		}
	})
}

interface TakeoverReloadOptions {
	/**
	 * The page's own compiled build commit.
	 *
	 * When present, a takeover by a worker reporting the same build commit doesn't reload the page.
	 */
	readonly currentBuild?: string
}

/**
 * Reloads the page once when a newer service worker takes control of a page an earlier worker served.
 *
 * A first visit starts without a controller, so its first worker's claim flips `hadController`
 * to `true` without reloading and still reloads if a later deploy takes over that same tab.
 */
export function reloadOnServiceWorkerTakeover(options?: TakeoverReloadOptions): void {
	if (!("serviceWorker" in navigator)) return

	let hadController = Boolean(navigator.serviceWorker.controller)
	let reloading = false

	navigator.serviceWorker.addEventListener("controllerchange", () => {
		if (!hadController) {
			hadController = true

			return
		}

		if (reloading) return

		const currentBuild = options?.currentBuild
		const active = navigator.serviceWorker.controller

		if (currentBuild && active && typeof active.postMessage === "function") {
			void readControllerBuild(active).then((workerBuild) => {
				if (reloading || workerBuild === currentBuild) return

				reloading = true
				globalThis.location.reload()
			})

			return
		}

		reloading = true
		globalThis.location.reload()
	})
}

/**
 * How the page stood when {@linkcode serviceWorkerControl} resolved.
 *
 * - `controlled`: a service worker controls the page, so requests made from now on reach it.
 * - `unsupported`: the browser has no service workers, as in a private window of some browsers.
 * - `timed-out`: requests go directly to the network because no worker took control within the wait.
 */
export type ServiceWorkerControl = "controlled" | "unsupported" | "timed-out"

/**
 * Resolves once a service worker controls the page.
 *
 * A dedicated worker takes its controller from the page when it is created and keeps it,
 * so a worker created before the first visit's service worker claims the page sends
 * every request to the network for its whole life.
 * An app awaits this before it starts a worker whose requests the service worker must answer,
 * such as a range reader whose whole-file answers the service worker refuses.
 *
 * The app's worker calls `clients.claim()` on activate, so on a first visit the page
 * is controlled once the install finishes, without a reload.
 */
export function serviceWorkerControl(timeoutMs: number): Promise<ServiceWorkerControl> {
	if (!("serviceWorker" in navigator)) return Promise.resolve("unsupported")

	if (navigator.serviceWorker.controller) return Promise.resolve("controlled")

	return new Promise((resolve) => {
		const controlled = (): void => {
			clearTimeout(timer)
			resolve("controlled")
		}

		const timer = setTimeout(() => {
			navigator.serviceWorker.removeEventListener("controllerchange", controlled)
			resolve("timed-out")
		}, timeoutMs)

		navigator.serviceWorker.addEventListener("controllerchange", controlled, { once: true })
	})
}

/**
 * What the page should tell the reader about its code.
 *
 * - `none`: the page shows no notice.
 * - `update-ready`: a new worker is waiting, and {@linkcode ServiceWorkerUpdates.applyUpdate} lets it take over.
 * - `update-needs-connection`: a module of this page's build failed to load while offline.
 *   The page reloads when the connection returns.
 */
export type ServiceWorkerNotice = "none" | "update-ready" | "update-needs-connection"

/**
 * The page's update state, in the shape React's `useSyncExternalStore` reads.
 */
export interface ServiceWorkerUpdates {
	subscribe(listener: () => void): () => void
	getSnapshot(): ServiceWorkerNotice

	/**
	 * Asks the waiting worker to take over.
	 *
	 * Every page an earlier worker served, this one included, then reloads once.
	 */
	applyUpdate(): void
}

/**
 * The part of `vite-plugin-pwa`'s `registerSW` this module calls.
 *
 * The real function comes from the `virtual:pwa-register` module.
 * That module exists only inside a Vite build, so the app passes the function in.
 */
export type RegisterServiceWorker = (options: {
	immediate?: boolean
	onNeedRefresh?: () => void
	onNeedReload?: () => void
	onRegisterError?: (error: unknown) => void
}) => (reloadPage?: boolean) => Promise<void>

/**
 * The session-storage key holding the time of the last reload after a module failed to load.
 */
const STALE_MODULE_RELOAD_KEY = "mailwoman:stale-module-reload"

/**
 * The shortest interval between two reloads after a module failed to load.
 *
 * Treat a module that still fails to load right after a reload as missing from the deployment.
 * Stop reloading at that point to avoid a loop.
 */
const STALE_MODULE_RELOAD_INTERVAL_MS = 30_000

function reloadedForStaleModuleRecently(now: number): boolean {
	try {
		const last = Number(globalThis.sessionStorage.getItem(STALE_MODULE_RELOAD_KEY))

		return Number.isFinite(last) && now - last < STALE_MODULE_RELOAD_INTERVAL_MS
	} catch {
		return false
	}
}

function recordStaleModuleReload(now: number): void {
	try {
		globalThis.sessionStorage.setItem(STALE_MODULE_RELOAD_KEY, String(now))
	} catch {
		// Without session storage the interval check reads no earlier reload.
	}
}

function clearStaleModuleReload(): void {
	try {
		globalThis.sessionStorage.removeItem(STALE_MODULE_RELOAD_KEY)
	} catch {
		// Ignore storage restrictions.
	}
}

const DYNAMIC_IMPORT_ERROR_RE =
	/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|Loading chunk .* failed/i

/**
 * Whether an error or rejection reason indicates a missing lazy chunk or CSS preload from a prior deploy.
 */
export function isStaleModuleError(reason: unknown): boolean {
	if (reason instanceof Error) {
		return DYNAMIC_IMPORT_ERROR_RE.test(reason.message)
	}

	return typeof reason === "string" && DYNAMIC_IMPORT_ERROR_RE.test(reason)
}

function postSkipWaiting(worker: ServiceWorker): void {
	worker.postMessage({ type: "SKIP_WAITING" })
}

async function activateWaitingWorkerOrReload(reloadFallback: () => void): Promise<void> {
	const sw = navigator.serviceWorker

	if (!sw || typeof sw.getRegistration !== "function") {
		reloadFallback()

		return
	}

	try {
		const registration = await sw.getRegistration()

		if (!registration) {
			reloadFallback()

			return
		}

		if (registration.waiting) {
			postSkipWaiting(registration.waiting)
			// Fall back to a direct reload if controllerchange doesn't fire promptly.
			const timer = setTimeout(reloadFallback, STALE_MODULE_ACTIVATION_FALLBACK_MS)

			if (typeof sw.addEventListener === "function") {
				sw.addEventListener("controllerchange", () => clearTimeout(timer), { once: true })
			}

			return
		}

		// Trigger a background update check, then reload immediately: network-first navigations
		// fetch the new index.html directly instead of blocking on a full precache install.
		void registration.update().catch(() => {})
	} catch {
		// Fall through to a direct reload when service worker inspection fails.
	}

	reloadFallback()
}

/**
 * Attempts a single guarded recovery reload when a lazy chunk fails to load after a deploy.
 *
 * Returns `true` if recovery was initiated (online reload or offline reconnect listener),
 * or `false` when a reload already ran within {@link STALE_MODULE_RELOAD_INTERVAL_MS}.
 */
export function recoverFromStaleModule(onOffline?: () => void): boolean {
	if (reloadedForStaleModuleRecently(Date.now())) return false

	const triggerReload = (): void => {
		recordStaleModuleReload(Date.now())

		const sw = navigator.serviceWorker

		if (sw && typeof sw.getRegistration === "function") {
			void activateWaitingWorkerOrReload(() => globalThis.location.reload())

			return
		}

		globalThis.location.reload()
	}

	if (navigator.onLine) {
		triggerReload()

		return true
	}

	onOffline?.()
	globalThis.addEventListener("online", triggerReload, { once: true })

	return true
}

/**
 * Clears only Workbox precache and build-scoped app-asset caches, unregisters the active service
 * worker, and reloads the page to escape a wedged deploy without wiping data or tile caches.
 */
export async function resetAppShellAndReload(
	appCachePrefixes: readonly string[] = DEFAULT_APP_SHELL_CACHE_PREFIXES
): Promise<void> {
	clearStaleModuleReload()

	try {
		if ("caches" in globalThis) {
			const names = await globalThis.caches.keys()

			await Promise.all(
				names
					.filter((name) => appCachePrefixes.some((prefix) => name.startsWith(prefix)))
					.map((name) => globalThis.caches.delete(name))
			)
		}
	} catch {
		// Continue to unregister and reload even if CacheStorage inspection fails.
	}

	try {
		const sw = navigator.serviceWorker

		if (sw && typeof sw.getRegistration === "function") {
			const registration = await sw.getRegistration()
			await registration?.unregister()
		}
	} catch {
		// Fall through to reload.
	}

	globalThis.location.reload()
}

/**
 * Handles Vite's `vite:preloadError` and dynamic-import `unhandledrejection` failures raised
 * when the page imports a chunk that a newer deploy replaced on the static-asset host.
 */
export function reloadOnStaleModule(onOffline: () => void): void {
	globalThis.addEventListener("vite:preloadError", (event) => {
		if (recoverFromStaleModule(onOffline)) {
			event.preventDefault()
		}
	})

	globalThis.addEventListener("unhandledrejection", (event) => {
		const rejection = event as PromiseRejectionEvent

		if (isStaleModuleError(rejection.reason) && recoverFromStaleModule(onOffline)) {
			event.preventDefault()
		}
	})
}

/**
 * Registers the app's service worker immediately and returns the update state the page renders.
 *
 * Installs {@linkcode reloadOnServiceWorkerTakeover} and {@linkcode reloadOnStaleModule}.
 * When `currentBuild` is set, fresh network-first navigations skip the new
 * worker's takeover while older tabs reload once.
 */
export function registerServiceWorkerUpdates(
	register: RegisterServiceWorker,
	options?: TakeoverReloadOptions
): ServiceWorkerUpdates {
	const listeners = new Set<() => void>()
	let notice: ServiceWorkerNotice = "none"

	const show = (next: ServiceWorkerNotice): void => {
		if (notice === next) return

		notice = next

		for (const listener of listeners) {
			listener()
		}
	}

	reloadOnServiceWorkerTakeover(options)
	reloadOnStaleModule(() => show("update-needs-connection"))

	const updateServiceWorker = register({
		immediate: true,
		onNeedRefresh: () => show("update-ready"),
		// The takeover handler above reloads stale tabs once without reloading fresh v2 navigations.
		onNeedReload: () => {},
		onRegisterError: (error) => {
			console.warn("[service-worker] registration failed:", error)
		},
	})

	return {
		subscribe(listener) {
			listeners.add(listener)

			return () => listeners.delete(listener)
		},
		getSnapshot: () => notice,
		applyUpdate() {
			void updateServiceWorker(false)
		},
	}
}
