// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Types for the pipeline (parse + resolve) explorer.
 *
 *   The runtime is injected as a {@link PipelineRuntime}, keeping the neural WASM kernel,
 *   sqlite-wasm and node builtins out of this package's browser graph.
 */

import type { LoadLedgerSnapshot } from "@mailwoman/core/asset/load-ledger"
import type { ParseResult } from "@mailwoman/core/pipeline/client-result"
import type { ReactNode } from "react"

/**
 * Bundle-load progress surfaced before the runtime is `ready`.
 */
export interface PipelineLoadingState {
	progress?: string
	stepLabels: string[]
	stepIndex: number
	/**
	 * Bytes received over bytes expected for the asset being fetched right now, in [0, 1],
	 * or `null` when no download is in progress or the response declares no length.
	 *
	 * The step index cannot report this download because the model is fetched before the first step begins.
	 */
	byteFraction?: number | null
	/**
	 * One entry per artifact the load requested, with its bytes, source, state and error.
	 */
	ledger?: LoadLedgerSnapshot | null
}

/**
 * The injected parse runtime.
 *
 * The host implements this interface and supplies the model and gazetteer,
 * keeping both imports out of this package.
 */
export interface PipelineRuntime {
	/**
	 * Whether the model/gazetteer bundle is ready to parse.
	 */
	ready: boolean
	/**
	 * Execute a full parse+resolve, reporting stage progress via `onStage`
	 * (0-based index into `parseStageLabels`).
	 */
	runParse: (input: string, hooks: { onStage: (stage: number) => void }) => Promise<ParseResult>
	/**
	 * Per-parse progress labels (differ by whether a gazetteer lookup is wired).
	 */
	parseStageLabels: string[]
	/**
	 * Bundle-load progress (before `ready`).
	 */
	loading?: PipelineLoadingState | null
	/**
	 * Error surfaced by the bundle load, distinct from a per-parse error.
	 */
	errorMessage?: string | null
	/**
	 * Loads the bundle again after a failed load.
	 *
	 * A page shows a Retry button beside `errorMessage` when the host provides this.
	 */
	retryLoad?: () => void
}

/**
 * Optional host-injected panels, kept as `ReactNode` thunks so this package needs
 * neither the host's components nor their data types.
 */
export interface PipelinePanels {
	/**
	 * Rendered above the form.
	 */
	header?: ReactNode
	/**
	 * Rendered below everything.
	 */
	footer?: ReactNode
	/**
	 * Model-version selector, wired to the host's bundle state.
	 */
	versionControl?: ReactNode
	/**
	 * One-line release blurb.
	 */
	releaseInfo?: ReactNode
	/**
	 * Heavy visualizers (span highlight, tree, timing, BIO, …), rendered from the result.
	 */
	extras?: (result: ParseResult) => ReactNode
	/**
	 * Rendered in place of the resolved-place panel when no place resolved (host's FailureDiagnostic).
	 */
	failure?: (result: ParseResult) => ReactNode
}
