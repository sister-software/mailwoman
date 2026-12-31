// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Default WebAssembly binary provider for Node and browsers.
 *
 *   Decodes the embedded `wasm32-simd128` binary when the host validates SIMD128,
 *   or falls back to the embedded scalar binary on non-SIMD hosts.
 */

import { type CompiledNeuralWASMModule, preferredNeuralWASMVariant } from "#wasm/abi"
import { embeddedNeuralWASMScalarBytes, embeddedNeuralWASMSIMDBytes } from "#wasm/embedded.generated"

/**
 * Returns the default compiled module or raw bytes for `WebNeuralWASMRunner`.
 */
export function defaultNeuralWASMSource(): CompiledNeuralWASMModule | Uint8Array<ArrayBuffer> {
	return preferredNeuralWASMVariant() === "simd" ? embeddedNeuralWASMSIMDBytes() : embeddedNeuralWASMScalarBytes()
}
