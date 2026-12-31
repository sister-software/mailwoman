// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Stale-chunk-tolerant `React.lazy` wrapper for Earth's dynamic code-split modules.
 *
 * When a deploy invalidates an older asset hash, Vite's preload handler triggers a single
 * recovery reload and resolves the import to `undefined` or throws a stale-module error.
 * A pending promise keeps the component suspended so an error boundary doesn't flash during reload.
 */

import { isStaleModuleError, recoverFromStaleModule } from "@mailwoman/universe/site-kit/service-worker-client"
import { type ComponentType, lazy, type LazyExoticComponent } from "react"

/**
 * Wraps an async module loader with `React.lazy` and stale-chunk reload recovery.
 */
export function lazyWithChunkRecovery<P extends object>(
	load: () => Promise<{ default: ComponentType<P> } | null>
): LazyExoticComponent<ComponentType<P>> {
	return lazy(async () => {
		try {
			const resolved = await load()

			// Vite's `__vitePreload` resolves to `undefined` only when `vite:preloadError` called
			// `preventDefault()` while a stale-module recovery reload or offline wait is active.
			if (resolved == null) {
				return await new Promise<{ default: ComponentType<P> }>(() => {})
			}

			return resolved
		} catch (error) {
			if (!isStaleModuleError(error) || !recoverFromStaleModule()) {
				throw error
			}

			return new Promise<{ default: ComponentType<P> }>(() => {})
		}
	})
}
