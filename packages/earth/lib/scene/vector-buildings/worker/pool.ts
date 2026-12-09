// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Small fixed-size Web Worker pool for dispatching packed building tile extrusion jobs
 *   off the main thread with zero-copy `ArrayBuffer` transfers and synchronous fallback.
 */

// oxlint-disable-next-line import/default -- Vite's ?worker query synthesizes a default Worker constructor export.
import BuildingExtrudeWorker from "../extrude-worker.ts?worker"
import { extrudePackedTileRequest, type ExtrudeTileRequest, type ExtrudeTileResponse } from "./protocol.ts"

const DESKTOP_WORKER_COUNT = 2
const MOBILE_WORKER_COUNT = 1

function selectWorkerCount(): number {
	const coarse = globalThis.matchMedia?.("(pointer: coarse)").matches ?? false

	return coarse ? MOBILE_WORKER_COUNT : DESKTOP_WORKER_COUNT
}

/**
 * Round-robin Web Worker pool executing `ExtrudeTileRequest` jobs off the main thread.
 */
export class BuildingExtrudeWorkerPool {
	readonly #workers: Worker[] = []
	readonly #onResult: (response: ExtrudeTileResponse) => void
	#nextWorker = 0
	#disposed = false

	constructor(onResult: (response: ExtrudeTileResponse) => void) {
		this.#onResult = onResult

		if (typeof Worker !== "undefined") {
			const count = selectWorkerCount()

			for (let i = 0; i < count; i++) {
				const worker = new BuildingExtrudeWorker()

				worker.addEventListener("message", (event: MessageEvent<ExtrudeTileResponse>) => {
					if (!this.#disposed) {
						this.#onResult(event.data)
					}
				})

				this.#workers.push(worker)
			}
		}
	}

	/**
	 * Submits one packed tile request to the next worker, or runs synchronously when `Worker` is unavailable.
	 */
	dispatch(request: ExtrudeTileRequest, transfer: Transferable[]): void {
		if (this.#disposed) return

		if (!this.#workers.length) {
			const { response } = extrudePackedTileRequest(request)
			this.#onResult(response)

			return
		}

		const worker = this.#workers[this.#nextWorker % this.#workers.length]!

		this.#nextWorker++
		worker.postMessage(request, transfer)
	}

	/**
	 * Terminates all background workers on layer removal.
	 */
	[Symbol.dispose](): void {
		if (this.#disposed) return
		this.#disposed = true

		for (const worker of this.#workers) {
			worker.terminate()
		}

		this.#workers.length = 0
	}
}
