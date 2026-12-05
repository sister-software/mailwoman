// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The three WebAssembly runtimes the Worker parse needs, as modules wrangler
 *   compiles at deploy time. workerd refuses to compile WebAssembly from bytes,
 *   so none of the three runtimes may fetch and compile its binary at request time.
 *
 *   - The tokenizer takes `mtf.wasm` through `setTokenizerRuntimeSource`.
 *   - The postal recognizer takes `recognizer.wasm` through `init`.
 *   - The Rust `wasm32-simd128` neural kernel takes `neural-infer-simd.wasm` via
 *     `@mailwoman/neural/wasm/source` (whose `workerd` condition exports the compiled module).
 */

// Wrangler's bundler turns each `.wasm` import into a compiled module, and `wasm-modules.d.ts` declares that type.
import mtfModule from "@mailwoman/mtf/wasm/mtf.wasm"
import { setTokenizerRuntimeSource } from "@mailwoman/neural/input/tokenizer"
import type { CompiledNeuralWASMModule } from "@mailwoman/neural/wasm/abi"
import { defaultNeuralWASMSource } from "@mailwoman/neural/wasm/source"
import { init as initRecognizer } from "@mailwoman/recognizer/runtime/state"
import recognizerModule from "@mailwoman/recognizer/wasm/recognizer.wasm"

let installed: Promise<void> | null = null

/**
 * Returns the deploy-time compiled neural inference module under `workerd`,
 * or `undefined` in Node where `WebNeuralWASMRunner` compiles its embedded bytes.
 */
export function bundledNeuralWASMModule(): CompiledNeuralWASMModule | undefined {
	const source = defaultNeuralWASMSource()

	return source instanceof Uint8Array ? undefined : source
}

/**
 * Routes the bundled tokenizer and recognizer WebAssembly runtimes to their
 * deploy-time compiled modules, once per isolate.
 */
export function installBundledWasm(): Promise<void> {
	return (installed ??= (async () => {
		setTokenizerRuntimeSource(mtfModule)
		await initRecognizer({ module: recognizerModule })
	})())
}
