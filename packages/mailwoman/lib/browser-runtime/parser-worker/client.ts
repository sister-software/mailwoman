// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Typed main-thread RPC client for the dedicated browser Parser Web Worker.
 *
 *   Forwards `AssetLoadProgress` events during release loading and maps serialized
 *   `ArtifactLoadError` failures back into `ArtifactLoadError` instances on the caller side.
 */

import { ArtifactLoadError } from "#browser-runtime/artifact-ledger"
import type { ReleaseInfo } from "#browser-runtime/manifest"
import type {
	ParserWorkerClassifyResult,
	ParserWorkerInstance,
	ParserWorkerLoadOptions,
	ParserWorkerLoadResult,
	ParserWorkerPostcodeResult,
	ParserWorkerProgressEvent,
	ParserWorkerRequest,
	ParserWorkerResponse,
	ParserWorkerSuggestion,
	ParserWorkerTraceResult,
} from "#browser-runtime/parser-worker/protocol"
import type { AssetLoadProgress } from "#browser-runtime/types"

interface PendingRequest {
	resolve: (value: unknown) => void
	reject: (error: Error) => void
	onProgress?: (event: ParserWorkerProgressEvent) => void
	onStage?: (stage: number) => void
	cleanup?: () => void
}

function forwardProgress(progress: AssetLoadProgress, event: ParserWorkerProgressEvent): void {
	switch (event.kind) {
		case "progress":
			progress.setProgress(event.value)
			break
		case "stepLabels":
			progress.setStepLabels(event.value)
			break
		case "stepIndex":
			progress.setStepIndex(event.value)
			break
		case "backend":
			progress.setBackend(event.value)
			break
		case "byteFraction":
			progress.setByteFraction?.(event.value)
			break
		case "ledger":
			progress.setLedger?.(event.value)
			break
	}
}

/**
 * Client wrapper around one dedicated Parser Web Worker instance.
 */
// repo-health-ignore role-suffixes -- Web Worker RPC client over postMessage.
export class ParserWorkerClient {
	readonly #worker: ParserWorkerInstance
	readonly #pending = new Map<number, PendingRequest>()
	#nextID = 1
	#terminated = false

	readonly #onMessage = (event: MessageEvent): void => {
		const message = event.data as ParserWorkerResponse | null

		if (!message || typeof message !== "object" || typeof message.id !== "number") return

		const entry = this.#pending.get(message.id)

		if (!entry) return

		switch (message.type) {
			case "progress":
				entry.onProgress?.(message.event)
				break
			case "stage":
				entry.onStage?.(message.stage)
				break
			case "result":
				this.#pending.delete(message.id)
				entry.cleanup?.()
				entry.resolve(message.value)
				break
			case "error": {
				this.#pending.delete(message.id)
				entry.cleanup?.()

				const cause = new Error(message.error.message)

				entry.reject(message.error.failedArtifact ? new ArtifactLoadError(message.error.failedArtifact, cause) : cause)

				break
			}
		}
	}

	readonly #onError = (event: ErrorEvent): void => {
		const error = new Error(event.message || "Parser Web Worker crashed")

		this.#failAll(error)
	}

	constructor(worker: ParserWorkerInstance) {
		this.#worker = worker
		this.#worker.addEventListener("message", this.#onMessage)
		this.#worker.addEventListener("error", this.#onError)
	}

	/**
	 * Loads a release's neural classifier, FST matchers, calibration table,
	 * and postcode/pair indexes in the worker.
	 */
	loadRelease(
		release: ReleaseInfo,
		progress: AssetLoadProgress,
		options?: ParserWorkerLoadOptions
	): Promise<ParserWorkerLoadResult> {
		if (progress.signal.aborted) {
			return Promise.reject(new Error("Release load aborted"))
		}

		return this.#call<ParserWorkerLoadResult>((id) => ({ type: "loadRelease", id, release, options }), {
			onProgress: (event) => {
				if (!progress.signal.aborted) {
					forwardProgress(progress, event)
				}
			},
			signal: progress.signal,
		})
	}

	/**
	 * Runs the query-shape, kind, pair-index, and neural pipeline stages inside the worker.
	 */
	classify(input: string, hooks?: { onClassifierStart?: () => void }): Promise<ParserWorkerClassifyResult> {
		return this.#call<ParserWorkerClassifyResult>((id) => ({ type: "classify", id, input }), {
			onStage: (stage) => {
				if (stage === 1) {
					hooks?.onClassifierStart?.()
				}
			},
		})
	}

	/**
	 * Runs decode-path introspection inside the worker, or resolves `null` when unavailable.
	 */
	trace(input: string): Promise<ParserWorkerTraceResult> {
		return this.#call<ParserWorkerTraceResult>((id) => ({ type: "trace", id, input }))
	}

	/**
	 * Runs FST prefix-walk suggestions inside the worker.
	 */
	autocomplete(query: string, limit: number): Promise<ParserWorkerSuggestion[]> {
		return this.#call<ParserWorkerSuggestion[]>((id) => ({ type: "autocomplete", id, query, limit }))
	}

	/**
	 * Looks up the first matching postcode centroid from the worker's postcode anchor and fallback binaries.
	 */
	postcodeFallback(keys: readonly string[]): Promise<ParserWorkerPostcodeResult> {
		return this.#call<ParserWorkerPostcodeResult>((id) => ({ type: "postcodeFallback", id, keys }))
	}

	/**
	 * Releases the loaded classifier and family bundles inside the worker without terminating it.
	 */
	release(): Promise<void> {
		if (this.#terminated) return Promise.resolve()

		return this.#call<null>((id) => ({ type: "release", id })).then(() => undefined)
	}

	/**
	 * Terminates the underlying worker immediately, reclaiming its WASM linear memory.
	 */
	terminate(): void {
		if (this.#terminated) return
		this.#terminated = true
		this.#worker.removeEventListener("message", this.#onMessage)
		this.#worker.removeEventListener("error", this.#onError)
		this.#failAll(new Error("Parser Web Worker terminated"))
		this.#worker.terminate()
	}

	[Symbol.dispose](): void {
		this.terminate()
	}

	#call<T>(
		build: (id: number) => ParserWorkerRequest,
		hooks?: {
			onProgress?: (event: ParserWorkerProgressEvent) => void
			onStage?: (stage: number) => void
			signal?: AbortSignal
		}
	): Promise<T> {
		if (this.#terminated) {
			return Promise.reject(new Error("Parser Web Worker has been terminated"))
		}

		const id = this.#nextID++

		return new Promise<T>((resolve, reject) => {
			let cleanup: (() => void) | undefined

			if (hooks?.signal) {
				const onAbort = () => {
					this.#worker.postMessage({ type: "abort", id } satisfies ParserWorkerRequest)
				}

				hooks.signal.addEventListener("abort", onAbort, { once: true })
				cleanup = () => hooks.signal?.removeEventListener("abort", onAbort)
			}

			this.#pending.set(id, {
				resolve: resolve as (value: unknown) => void,
				reject,
				onProgress: hooks?.onProgress,
				onStage: hooks?.onStage,
				cleanup,
			})

			this.#worker.postMessage(build(id))
		})
	}

	#failAll(error: Error): void {
		for (const entry of this.#pending.values()) {
			entry.cleanup?.()
			entry.reject(error)
		}

		this.#pending.clear()
	}
}
