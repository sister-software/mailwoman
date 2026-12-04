// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Factory for spawning Earth's dedicated Parser Web Worker and resolving the
 * bundled ONNX Runtime Web WASM URL.
 */

import { ParserWorkerClient } from "mailwoman/browser-runtime/parser-worker/client"
// The binary that `onnxruntime-web/wasm` instantiates inside the Parser Web Worker.
// Vite emits one hashed file for this import and for the worker bundle's own reference.
import ortWASMURL from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url"

// oxlint-disable-next-line import/default -- Vite's ?worker query synthesizes a default Worker constructor export.
import ParserWorker from "./parser-worker.ts?worker"

/**
 * Resolves the bundled ONNX Runtime Web `.wasm` asset to an absolute URL that
 * remains valid from any worker script URL.
 */
export function resolveORTWASMURL(): string {
	const base = globalThis.location?.href

	return base ? new URL(ortWASMURL, base).href : ortWASMURL
}

/**
 * Spawns one dedicated Parser Web Worker and wraps it in a typed RPC client.
 */
export function spawnParserWorker(): ParserWorkerClient {
	return new ParserWorkerClient(new ParserWorker())
}
