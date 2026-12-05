// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Cloudflare Workers (`workerd`) WebAssembly module provider.
 *
 * Workers disallow runtime compilation from raw bytes.
 * This entry imports `wasm/neural-infer-simd.wasm` statically at deploy time.
 *
 * It keeps `wasm/embedded.generated.ts` out of Worker bundles.
 */

import type { CompiledNeuralWASMModule } from "#wasm/abi"

import wasmModule from "../../wasm/neural-infer-simd.wasm"

/**
 * Returns the precompiled `wasm32-simd128` neural inference module.
 */
export function defaultNeuralWASMSource(): CompiledNeuralWASMModule | Uint8Array<ArrayBuffer> {
	return wasmModule
}
