// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterEach, describe, expect, test, vi } from "vitest"

import {
	isStaleModuleError,
	isWorkerBuildMessage,
	type RegisterServiceWorker,
	registerServiceWorkerUpdates,
	resetAppShellAndReload,
	serviceWorkerControl,
} from "#site-kit/service-worker-client"

interface StubController {
	postMessage?: (data: unknown, transfer?: Transferable[]) => void
}

/**
 * The browser globals the client reads, on an `EventTarget` standing in for the window.
 */
function stubBrowser(options: { controlled: boolean; onLine: boolean; controller?: StubController | null }) {
	const page = new EventTarget()
	const initialController = options.controller !== undefined ? options.controller : options.controlled ? {} : null
	const serviceWorker = Object.assign(new EventTarget(), { controller: initialController })
	const reload = vi.fn()
	const stored = new Map<string, string>()

	vi.stubGlobal("navigator", { serviceWorker, onLine: options.onLine })
	vi.stubGlobal("location", { reload })
	vi.stubGlobal("addEventListener", page.addEventListener.bind(page))

	vi.stubGlobal("sessionStorage", {
		getItem: (key: string) => stored.get(key) ?? null,
		setItem: (key: string, value: string) => stored.set(key, value),
		removeItem: (key: string) => stored.delete(key),
	})

	return { page, serviceWorker, reload, stored }
}

/**
 * A `registerSW` stand-in that records its options and the reload flag it was called with.
 */
function fakeRegister() {
	const calls: { options: Parameters<RegisterServiceWorker>[0]; updates: (boolean | undefined)[] } = {
		options: {},
		updates: [],
	}

	const register: RegisterServiceWorker = (options) => {
		calls.options = options

		return async (reloadPage) => {
			calls.updates.push(reloadPage)
		}
	}

	return { register, calls }
}

function preloadError(): Event {
	return new Event("vite:preloadError", { cancelable: true })
}

function controllerWithBuild(build: string): StubController {
	return {
		postMessage(data, transfer) {
			if (isWorkerBuildMessage(data) && transfer?.[0]) {
				const port = transfer[0] as MessagePort
				port.postMessage({ build })
			}
		},
	}
}

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe("registerServiceWorkerUpdates", () => {
	test("registers immediately, shows the update notice when a worker waits, and reloads once on takeover", () => {
		const browser = stubBrowser({ controlled: true, onLine: true })
		const { register, calls } = fakeRegister()
		const updates = registerServiceWorkerUpdates(register)
		const listener = vi.fn()

		expect(calls.options.immediate).toBe(true)

		updates.subscribe(listener)
		expect(updates.getSnapshot()).toBe("none")

		calls.options.onNeedRefresh?.()

		expect(updates.getSnapshot()).toBe("update-ready")
		expect(listener).toHaveBeenCalledTimes(1)

		updates.applyUpdate()
		expect(calls.updates).toEqual([false])

		// The new worker takes control, and this page reloads once.
		browser.serviceWorker.dispatchEvent(new Event("controllerchange"))
		browser.serviceWorker.dispatchEvent(new Event("controllerchange"))
		expect(browser.reload).toHaveBeenCalledTimes(1)
	})

	test("reloads once on a stale module while online, and leaves a repeat failure to Vite", () => {
		const browser = stubBrowser({ controlled: true, onLine: true })

		registerServiceWorkerUpdates(fakeRegister().register)

		const first = preloadError()
		const second = preloadError()

		browser.page.dispatchEvent(first)
		browser.page.dispatchEvent(second)

		expect(browser.reload).toHaveBeenCalledTimes(1)
		expect(first.defaultPrevented).toBe(true)
		expect(second.defaultPrevented).toBe(false)
	})

	test("waits for a connection before reloading on a stale module while offline", () => {
		const browser = stubBrowser({ controlled: true, onLine: false })
		const updates = registerServiceWorkerUpdates(fakeRegister().register)

		browser.page.dispatchEvent(preloadError())

		expect(browser.reload).not.toHaveBeenCalled()
		expect(updates.getSnapshot()).toBe("update-needs-connection")

		browser.page.dispatchEvent(new Event("online"))
		expect(browser.reload).toHaveBeenCalledTimes(1)
	})

	test("doesn't reload a first visit on initial claim, but does reload when a later deploy takes over", () => {
		const browser = stubBrowser({ controlled: false, onLine: true })

		registerServiceWorkerUpdates(fakeRegister().register)

		// First worker claims the fresh tab: no reload.
		browser.serviceWorker.controller = {}
		browser.serviceWorker.dispatchEvent(new Event("controllerchange"))
		expect(browser.reload).not.toHaveBeenCalled()

		// Second worker takes over the same tab after a deploy: reloads once.
		browser.serviceWorker.dispatchEvent(new Event("controllerchange"))
		expect(browser.reload).toHaveBeenCalledTimes(1)
	})

	test("skips takeover reload when the activating worker matches the page's build commit", async () => {
		const browser = stubBrowser({
			controlled: true,
			onLine: true,
			controller: controllerWithBuild("abc1234"),
		})

		registerServiceWorkerUpdates(fakeRegister().register, { currentBuild: "abc1234" })

		browser.serviceWorker.dispatchEvent(new Event("controllerchange"))

		await new Promise<void>((resolve) => {
			setTimeout(resolve, 25)
		})

		expect(browser.reload).not.toHaveBeenCalled()

		// A subsequent takeover by a newer build reloads.
		browser.serviceWorker.controller = controllerWithBuild("def5678")
		browser.serviceWorker.dispatchEvent(new Event("controllerchange"))

		await new Promise<void>((resolve) => {
			setTimeout(resolve, 25)
		})

		expect(browser.reload).toHaveBeenCalledTimes(1)
	})

	test("activates a waiting service worker via SKIP_WAITING on stale dynamic import failure", async () => {
		const browser = stubBrowser({ controlled: true, onLine: true })
		const postMessage = vi.fn()

		Object.assign(browser.serviceWorker, {
			getRegistration: vi.fn(async () => ({
				waiting: { postMessage },
				installing: null,
				update: vi.fn(async () => {}),
			})),
		})

		registerServiceWorkerUpdates(fakeRegister().register)

		const rejection = Object.assign(new Event("unhandledrejection", { cancelable: true }), {
			reason: new TypeError(
				"Failed to fetch dynamically imported module: https://earth.mailwoman.post/assets/Scene3D-old.js"
			),
		})

		browser.page.dispatchEvent(rejection)
		await Promise.resolve()

		expect(rejection.defaultPrevented).toBe(true)
		expect(postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" })
		expect(browser.reload).not.toHaveBeenCalled()

		// Once the waiting worker takes over, the takeover handler reloads into the new build.
		browser.serviceWorker.dispatchEvent(new Event("controllerchange"))
		expect(browser.reload).toHaveBeenCalledTimes(1)
	})

	test("reloads immediately without waiting for precache install when no worker is waiting yet", async () => {
		const browser = stubBrowser({ controlled: true, onLine: true })
		const update = vi.fn(async () => {})

		Object.assign(browser.serviceWorker, {
			getRegistration: vi.fn(async () => ({
				waiting: null,
				installing: { state: "installing" },
				update,
			})),
		})

		registerServiceWorkerUpdates(fakeRegister().register)

		browser.page.dispatchEvent(preloadError())
		await Promise.resolve()

		expect(update).toHaveBeenCalledTimes(1)
		expect(browser.reload).toHaveBeenCalledTimes(1)
	})
})

describe("resetAppShellAndReload", () => {
	test("deletes only app-shell caches, preserves data caches, unregisters the worker, and reloads", async () => {
		const browser = stubBrowser({ controlled: true, onLine: true })
		const unregister = vi.fn(async () => true)

		Object.assign(browser.serviceWorker, {
			getRegistration: vi.fn(async () => ({ unregister })),
		})

		const deleted: string[] = []

		vi.stubGlobal("caches", {
			keys: vi.fn(async () => [
				"workbox-precache-v2-https://earth.mailwoman.post/",
				"mailwoman-app-assets-oldsha",
				"mailwoman-db-ranges-v2",
				"mailwoman-release-assets",
				"mailwoman-tiles-g1",
			]),
			delete: vi.fn(async (name: string) => {
				deleted.push(name)

				return true
			}),
		})

		await resetAppShellAndReload()

		expect(deleted).toEqual(["workbox-precache-v2-https://earth.mailwoman.post/", "mailwoman-app-assets-oldsha"])
		expect(unregister).toHaveBeenCalledTimes(1)
		expect(browser.reload).toHaveBeenCalledTimes(1)
	})

	test("classifies stale dynamic import and CSS preload failures", () => {
		expect(isStaleModuleError(new Error("Failed to fetch dynamically imported module: /assets/a.js"))).toBe(true)
		expect(isStaleModuleError(new Error("Unable to preload CSS for /assets/a.css"))).toBe(true)
		expect(isStaleModuleError(new Error("Unexpected token"))).toBe(false)
	})
})

describe("serviceWorkerControl", () => {
	test("resolves when the first visit's worker claims the page", async () => {
		const browser = stubBrowser({ controlled: false, onLine: true })
		const control = serviceWorkerControl(10_000)

		browser.serviceWorker.dispatchEvent(new Event("controllerchange"))

		await expect(control).resolves.toBe("controlled")
	})

	test("resolves at once on a page a worker already controls", async () => {
		stubBrowser({ controlled: true, onLine: true })

		await expect(serviceWorkerControl(10_000)).resolves.toBe("controlled")
	})

	test("stops waiting after the timeout when no worker takes control", async () => {
		vi.useFakeTimers()

		stubBrowser({ controlled: false, onLine: true })

		const control = serviceWorkerControl(5000)

		vi.advanceTimersByTime(5000)

		await expect(control).resolves.toBe("timed-out")
	})
})
