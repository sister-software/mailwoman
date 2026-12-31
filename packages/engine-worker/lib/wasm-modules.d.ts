// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Wrangler's bundler supplies a `.wasm` import as a compiled `WebAssembly.Module`.
 */

declare module "*.wasm" {
	const module: WebAssembly.Module
	export default module
}

/**
 * The recognizer's runtime, typed as the compiled module `init` accepts.
 */
declare module "@mailwoman/recognizer/wasm/recognizer.wasm" {
	const module: WebAssembly.Module & NonNullable<import("@mailwoman/recognizer").InitOptions["module"]>
	export default module
}
