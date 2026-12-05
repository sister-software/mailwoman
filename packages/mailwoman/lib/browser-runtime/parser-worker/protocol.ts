// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Typed RPC protocol between the browser main thread and the dedicated Parser Web Worker.
 *
 *   Every payload crossing the boundary is structured-cloneable plain data so WASM neural
 *   instances, FST matchers, postcode binaries, and pair indexes stay inside the worker heap.
 */

import type { LedgerEntry, LoadLedgerSnapshot } from "@mailwoman/core/asset/load-ledger"
import type { CalibrationTable } from "@mailwoman/core/decoder/calibration"
import type { FSTProvenance } from "@mailwoman/core/pipeline/client-result"

import type { ClassifyStageResult } from "#browser-runtime/classify"
import type { ReleaseInfo } from "#browser-runtime/manifest"
import type { ParseTraceLike } from "#browser-runtime/types"

/**
 * Progress updates forwarded from the worker during `loadRelease`.
 */
export type ParserWorkerProgressEvent =
	| { kind: "progress"; value: string }
	| { kind: "stepLabels"; value: string[] }
	| { kind: "stepIndex"; value: number }
	| { kind: "backend"; value: string }
	| { kind: "byteFraction"; value: number | null }
	| { kind: "ledger"; value: LoadLedgerSnapshot }

/**
 * Metadata returned to the main thread once a release finishes loading in the worker.
 */
export interface ParserWorkerLoadResult {
	modelBytes: number | null
	backend: string
	fstActive: boolean
	fstProvenance: FSTProvenance | null
	supportsTrace: boolean
	hasAnchorLookup: boolean
	calibrationTable: CalibrationTable | null
}

/**
 * Classification result returned from the worker.
 */
export interface ParserWorkerClassifyResult extends ClassifyStageResult {
	fstActive: boolean
	fstProvenance: FSTProvenance | null
}

/**
 * Represents an FST prefix-walk suggestion returned from the worker.
 */
export interface ParserWorkerSuggestion {
	value: string
	placetype: string
}

/**
 * Centroid answer from the worker's postcode anchor and fallback binaries.
 */
export type ParserWorkerPostcodeResult = { key: string; lat: number; lon: number } | null

/**
 * Serialized error payload returned when a worker request rejects.
 */
export interface ParserWorkerError {
	message: string
	failedArtifact: LedgerEntry | null
}

/**
 * Options passed with a `loadRelease` request.
 */
export interface ParserWorkerLoadOptions {
	neuralWASMURL?: string
	locale?: string
	/**
	 * Load the FST gazetteer and street-morphology matchers when the release ships them.
	 *
	 * @defaultValue `true`
	 */
	includeFST?: boolean
	/**
	 * Load `calibration.json` when the release ships one.
	 *
	 * @defaultValue `true`
	 */
	includeCalibration?: boolean
}

/**
 * Messages sent from the main thread to the Parser Web Worker.
 */
export type ParserWorkerRequest =
	| {
			type: "loadRelease"
			id: number
			release: ReleaseInfo
			options?: ParserWorkerLoadOptions
	  }
	| { type: "classify"; id: number; input: string }
	| { type: "trace"; id: number; input: string }
	| { type: "autocomplete"; id: number; query: string; limit: number }
	| { type: "postcodeFallback"; id: number; keys: readonly string[] }
	| { type: "release"; id: number }
	| { type: "abort"; id: number }

/**
 * Messages sent from the Parser Web Worker back to the main thread.
 */
export type ParserWorkerResponse =
	| { type: "progress"; id: number; event: ParserWorkerProgressEvent }
	| { type: "stage"; id: number; stage: number }
	| { type: "result"; id: number; value: unknown }
	| { type: "error"; id: number; error: ParserWorkerError }

/**
 * Minimal message-port surface shared by browser worker global scopes,
 * `Worker` instances, and in-memory test ports.
 */
export interface ParserWorkerPort {
	postMessage(message: unknown): void
	addEventListener(type: "message", listener: (event: MessageEvent) => void): void
	removeEventListener(type: "message", listener: (event: MessageEvent) => void): void
}

/**
 * Browser `Worker` surface consumed by {@link ParserWorkerClient}.
 */
export interface ParserWorkerInstance extends ParserWorkerPort {
	addEventListener(type: "message", listener: (event: MessageEvent) => void): void
	addEventListener(type: "error", listener: (event: ErrorEvent) => void): void
	removeEventListener(type: "message", listener: (event: MessageEvent) => void): void
	removeEventListener(type: "error", listener: (event: ErrorEvent) => void): void
	terminate(): void
}

/**
 * Return value of a `trace` request.
 */
export type ParserWorkerTraceResult = ParseTraceLike | null
