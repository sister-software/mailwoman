// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Factory for spawning Earth's dedicated Parser Web Worker and resolving the
 * bundled Rust neural inference WASM URL.
 */

import { ParserWorkerClient } from "@mailwoman/browser-runtime/parser-worker/client"
import neuralWASMURL from "@mailwoman/neural/wasm/neural-infer-simd.wasm?url"

// oxlint-disable-next-line import/default -- Vite's ?worker query synthesizes a default Worker constructor export.
import ParserWorker from "./parser-worker.ts?worker"

/**
 * Resolves the bundled `neural-infer-simd.wasm` asset to an absolute URL that
 * remains valid from any worker script URL.
 */
export function resolveNeuralWASMURL(): string {
	const base = globalThis.location?.href

	return base ? new URL(neuralWASMURL, base).href : neuralWASMURL
}

/**
 * Spawns one dedicated Parser Web Worker and wraps it in a typed RPC client.
 */
export function spawnParserWorker(): ParserWorkerClient {
	return new ParserWorkerClient(new ParserWorker())
}
