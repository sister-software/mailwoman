// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Coalesces high-frequency pointer events (`mousemove`) to at most one callback per animation frame.
 */

export interface RAFThrottle<TArg> {
	/**
	 * Schedules `callback` with the latest `arg` on the next animation frame.
	 */
	schedule(arg: TArg): void
	/**
	 * Cancels any pending scheduled frame and drops the buffered argument.
	 */
	cancel(): void
}

/**
 * Wraps `callback` so repeated calls within one animation frame run once with the most recent argument.
 */
export function createRAFThrottle<TArg>(
	callback: (arg: TArg) => void,
	scheduler: {
		requestFrame?: (fn: FrameRequestCallback) => number
		cancelFrame?: (handle: number) => void
	} = {}
): RAFThrottle<TArg> {
	const requestFrame = scheduler.requestFrame ?? ((fn) => requestAnimationFrame(fn))
	const cancelFrame = scheduler.cancelFrame ?? ((handle) => cancelAnimationFrame(handle))

	let frame = 0
	let hasPending = false
	let latest: TArg

	return {
		schedule(arg: TArg) {
			latest = arg
			hasPending = true

			if (frame) return

			frame = requestFrame(() => {
				frame = 0

				if (!hasPending) return
				hasPending = false
				callback(latest)
			})
		},
		cancel() {
			if (frame) {
				cancelFrame(frame)
				frame = 0
			}

			hasPending = false
		},
	}
}
