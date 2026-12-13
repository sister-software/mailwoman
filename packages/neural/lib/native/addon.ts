// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Loads the prebuilt or locally compiled `neural-infer-node` native N-API addon.
 *
 * Searches `packages/neural/native/` first for monorepo and npm tarball installs.
 * Falls back to `target/node/` for local source builds.
 *
 * Returns `null` when no compatible native binary is present on the host.
 */

import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { tryResolvePackageDirectory } from "@mailwoman/core/module/resolvers"
import { repoRootPath } from "@mailwoman/core/paths"
import { architecture, platformName } from "@mailwoman/core/utils/system"
import { resolvePath } from "path-ts"

/**
 * One active soft-feed channel marshaled across N-API.
 */
export interface NativeAddonChannelInput {
	index: number
	features: Float32Array
	confidence: Float32Array
}

/**
 * Raw output buffers returned by `NativeNeuralEngine.inferSync` and `inferAsync`.
 */
export interface NativeAddonInferOutput {
	logits: Float32Array
	localeLogits?: Float32Array | null
	addressSystemLogits?: Float32Array | null
	outcomeLogits?: Float32Array | null
	grammarLogits?: Float32Array | null
	spanScores?: Float32Array | null
}

/**
 * Engine metadata returned by `createEngine` from `crates/neural-infer-node`.
 */
export interface NativeEngineMeta {
	readonly handle: number
	readonly backend: string
	readonly flags: number
	readonly hiddenSize: number
	readonly numLayers: number
	readonly maxSeqLen: number
	readonly byteWindow: number
	readonly numLabels: number
	readonly numLocales: number
	readonly numAddressSystems: number
	readonly numOutcomes: number
	readonly numGrammarFamilies: number
	readonly maxSpan: number
	readonly spanTypes: number
	readonly channelDims: readonly number[]
	readonly scratchBytes: number
}

/**
 * Exports of the `neural-infer-node` native addon.
 */
export interface NativeNeuralAddon {
	createEngine(modelBytes: Buffer): NativeEngineMeta
	releaseEngine(handle: number): boolean
	inferSync(
		handle: number,
		byteIDs: Uint16Array,
		attnMask: Uint8Array,
		seqLen: number,
		channels: NativeAddonChannelInput[],
		localeHint: number,
		outcomeHint: number,
		outputMask: number
	): NativeAddonInferOutput
	inferAsync(
		handle: number,
		byteIDs: Uint16Array,
		attnMask: Uint8Array,
		seqLen: number,
		channels: NativeAddonChannelInput[],
		localeHint: number,
		outcomeHint: number,
		outputMask: number
	): Promise<NativeAddonInferOutput>
}

const TARGET_LIBRARY_NAMES: Partial<Record<string, string>> = {
	linux: "libneural_infer_node.so",
	darwin: "libneural_infer_node.dylib",
	win32: "neural_infer_node.dll",
}

let cachedAddonPromise: Promise<NativeNeuralAddon | null> | null = null

async function resolveAddonBinaryPath(): Promise<string | null> {
	const hostPlatform = platformName()
	const hostArch = architecture()
	const packageDir = tryResolvePackageDirectory("@mailwoman/neural")

	if (packageDir) {
		const shippedCandidate = resolvePath(packageDir, "native", `neural-infer-node.${hostPlatform}-${hostArch}.node`)

		if (await pathExists(shippedCandidate)) {
			return shippedCandidate
		}
	}

	const libraryName = TARGET_LIBRARY_NAMES[hostPlatform]

	if (libraryName) {
		try {
			const devCandidate = repoRootPath("target", "node", libraryName)

			if (await pathExists(devCandidate)) {
				return devCandidate
			}
		} catch {
			// Outside a repository checkout, only the shipped package binary applies.
		}
	}

	return null
}

/**
 * Loads the `neural-infer-node` native addon once per process.
 *
 * Returns `null` when no binary for the current platform and architecture is available.
 */
export function tryLoadNativeNeuralAddon(): Promise<NativeNeuralAddon | null> {
	cachedAddonPromise ??= (async () => {
		const binaryPath = await resolveAddonBinaryPath()

		if (!binaryPath) return null

		const mod = { exports: {} as NativeNeuralAddon }

		// oxlint-disable-next-line sister-software/no-process-globals -- `process.dlopen` loads the platform addon binary directly.
		process.dlopen(mod, binaryPath)

		return mod.exports
	})()

	return cachedAddonPromise
}
