// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Shared WebAssembly runtime typing, SIMD128 feature probing, and linear-memory staging helper.
 */

/**
 * Target WebAssembly instruction set variant.
 */
type WasmInstructionVariant = "simd" | "scalar"

/**
 * Opaque compiled WebAssembly module, compatible with Workers `.wasm` imports and Node type presets.
 */
export interface CompiledWasmModule {
	readonly [Symbol.toStringTag]: string
}

/**
 * Byte array accepted by `WebAssembly.validate` and `WebAssembly.compile`.
 */
export type WasmModuleBytes = Uint8Array<ArrayBuffer>

/**
 * Minimal typed surface of the runtime `WebAssembly` global.
 */
export interface WebAssemblyAPI<Exports extends object = object> {
	Module: new (bytes: WasmModuleBytes) => CompiledWasmModule
	Instance: new (module: CompiledWasmModule, imports: object) => { readonly exports: Exports }
	RuntimeError: new (message?: string) => Error
	validate(bytes: WasmModuleBytes): boolean
	compile(bytes: WasmModuleBytes): Promise<CompiledWasmModule>
	instantiate(module: CompiledWasmModule, imports: object): Promise<{ readonly exports: Exports }>
}

/**
 * Minimal WebAssembly module containing one `v128.const` instruction.
 *
 * `WebAssembly.validate` succeeds on hosts with `simd128` support and fails otherwise.
 */
const SIMD128_PROBE: WasmModuleBytes = new Uint8Array([
	0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
])

/**
 * Returns `"simd"` when the host validates `wasm32-simd128` instructions, else `"scalar"`.
 */
export function preferredWasmVariant(): WasmInstructionVariant {
	const api: WebAssemblyAPI = Reflect.get(globalThis, "WebAssembly")

	return api.validate(SIMD128_PROBE) ? "simd" : "scalar"
}

/**
 * Allocator hooks for a {@linkcode Staging} buffer in WebAssembly linear memory.
 */
export interface WasmStagingAllocator {
	alloc(byteLength: number): number
	dealloc(ptr: number, byteLength: number): void
}

/**
 * Reusable staging buffer in WebAssembly linear memory.
 */
export class Staging {
	ptr = 0
	len = 0
	readonly #allocator: WasmStagingAllocator

	constructor(allocator: WasmStagingAllocator) {
		this.#allocator = allocator
	}

	reserve(byteLength: number): number {
		if (byteLength > this.len) {
			this.release()
			this.ptr = this.#allocator.alloc(byteLength)
			this.len = byteLength
		}

		return this.ptr
	}

	release(): void {
		if (this.len) {
			this.#allocator.dealloc(this.ptr, this.len)
		}

		this.len = 0
		this.ptr = 0
	}
}
