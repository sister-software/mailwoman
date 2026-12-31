// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Browser counterpart of `lib/native/runner.ts`.
 *
 * The `browser` export condition on `@mailwoman/neural/native/runner` selects this stub.
 * Browser bundles therefore avoid Node `dlopen` and filesystem APIs.
 */

const BROWSER_MESSAGE =
	"NativeNeuralRunner is Node-only because it wraps the neural-infer-node native addon. " +
	"In a browser use WebNeuralWASMRunner (@mailwoman/neural/web/wasm-runner), which satisfies the same NeuralRunner interface."

/**
 * Browser stub matching {@link readByteStemModelBytes}.
 */
export function readByteStemModelBytes(): never {
	throw new Error(BROWSER_MESSAGE)
}

/**
 * Browser stub matching the static surface of {@link NativeNeuralRunner}.
 */
export const NativeNeuralRunner = {
	create(): never {
		throw new Error(BROWSER_MESSAGE)
	},

	fromBytes(): never {
		throw new Error(BROWSER_MESSAGE)
	},
}
