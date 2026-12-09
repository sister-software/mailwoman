// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The page side of an app's service worker.
 *
 *   When a deploy's new worker takes control of an open page, the page keeps running the
 *   JavaScript the previous worker served, while every fetch it makes from then on reaches
 *   current data, such as a releases manifest that points at a model the old code cannot load.
 *   A single reload on that takeover makes the page run the code the new worker serves.
 *
 *   A worker that calls `skipWaiting` on install takes control as soon as it installs.
 *   A worker that waits for a `SKIP_WAITING` message takes control when the page
 *   requests it. {@linkcode registerServiceWorkerUpdates} gives the page a notice
 *   and an action that sends the request.
 */

/**
 * Reloads the page once when a new service worker takes control of a page an earlier worker served.
 *
 * A first visit has no controlling worker, so its first worker's takeover doesn't reload the page.
 */
export function reloadOnServiceWorkerTakeover(): void {
	if (!("serviceWorker" in navigator)) return

	const servedByEarlierWorker = Boolean(navigator.serviceWorker.controller)
	let reloading = false

	navigator.serviceWorker.addEventListener("controllerchange", () => {
		if (!servedByEarlierWorker || reloading) return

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
	onNeedRefresh?: () => void
	onNeedReload?: () => void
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

/**
 * Maximum time to wait for a freshly fetched service worker to reach `installed`
 * before falling back to a direct page reload during stale-module recovery.
 */
const STALE_MODULE_UPDATE_WAIT_MS = 2500

const DYNAMIC_IMPORT_ERROR_RE =
	/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i

function isDynamicImportFailure(reason: unknown): boolean {
	if (reason instanceof Error) {
		return DYNAMIC_IMPORT_ERROR_RE.test(reason.message)
	}

	return typeof reason === "string" && DYNAMIC_IMPORT_ERROR_RE.test(reason)
}

function postSkipWaiting(worker: ServiceWorker): void {
	worker.postMessage({ type: "SKIP_WAITING" })
}

async function activateUpdatedWorkerOrReload(reloadFallback: () => void): Promise<void> {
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

			return
		}

		await registration.update()

		if (registration.waiting) {
			postSkipWaiting(registration.waiting)

			return
		}

		const installing = registration.installing

		if (installing) {
			const activated = await new Promise<boolean>((resolve) => {
				const timer = setTimeout(() => resolve(false), STALE_MODULE_UPDATE_WAIT_MS)

				const onStateChange = (): void => {
					if (installing.state === "installed") {
						clearTimeout(timer)
						installing.removeEventListener("statechange", onStateChange)
						postSkipWaiting(installing)
						resolve(true)
					} else if (installing.state === "redundant") {
						clearTimeout(timer)
						installing.removeEventListener("statechange", onStateChange)
						resolve(false)
					}
				}

				installing.addEventListener("statechange", onStateChange)
			})

			if (activated) return
		}
	} catch {
		// Fall through to a direct reload when service worker inspection fails.
	}

	reloadFallback()
}

/**
 * Handles Vite's `vite:preloadError` and dynamic-import `unhandledrejection` failures raised
 * when the page imports a chunk that a newer deploy replaced on the static-asset host.
 *
 * Online, activates any waiting or newly fetched service worker via `SKIP_WAITING` before
 * reloading so the reloaded navigation receives the new `index.html` instead of the old
 * worker's precached shell.
 * Offline, waits for the `online` event before recovering.
 * A second failure within {@link STALE_MODULE_RELOAD_INTERVAL_MS} is left uncaught to prevent loops.
 */
export function reloadOnStaleModule(onOffline: () => void): void {
	const recover = (): void => {
		recordStaleModuleReload(Date.now())

		const sw = navigator.serviceWorker

		if (sw && typeof sw.getRegistration === "function") {
			void activateUpdatedWorkerOrReload(() => globalThis.location.reload())

			return
		}

		globalThis.location.reload()
	}

	const handleStaleModule = (preventDefault: () => void): void => {
		if (reloadedForStaleModuleRecently(Date.now())) return

		preventDefault()

		if (navigator.onLine) {
			recover()

			return
		}

		onOffline()
		globalThis.addEventListener("online", recover, { once: true })
	}

	globalThis.addEventListener("vite:preloadError", (event) => {
		handleStaleModule(() => event.preventDefault())
	})

	globalThis.addEventListener("unhandledrejection", (event) => {
		const rejection = event as PromiseRejectionEvent

		if (isDynamicImportFailure(rejection.reason)) {
			handleStaleModule(() => event.preventDefault())
		}
	})
}

/**
 * Registers the app's service worker for a worker that waits for `SKIP_WAITING`,
 * and returns the update state the page renders.
 *
 * It installs {@linkcode reloadOnServiceWorkerTakeover} and {@linkcode reloadOnStaleModule}.
 * The takeover reload covers every open page, so the page that applies the update
 * doesn't reload a second time from `registerSW`.
 */
export function registerServiceWorkerUpdates(register: RegisterServiceWorker): ServiceWorkerUpdates {
	const listeners = new Set<() => void>()
	let notice: ServiceWorkerNotice = "none"

	const show = (next: ServiceWorkerNotice): void => {
		if (notice === next) return

		notice = next

		for (const listener of listeners) {
			listener()
		}
	}

	reloadOnServiceWorkerTakeover()
	reloadOnStaleModule(() => show("update-needs-connection"))

	const updateServiceWorker = register({
		onNeedRefresh: () => show("update-ready"),
		// The takeover reload above reloads this page with every other one.
		onNeedReload: () => {},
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
