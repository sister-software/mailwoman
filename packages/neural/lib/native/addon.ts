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

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { tryResolveModulePath } from "@mailwoman/platform-node/module/resolvers"
import { architecture, platformName } from "@mailwoman/platform-node/utils/system"
import { dirname, join } from "path-ts"

/**
 * One active soft-feed channel marshaled across N-API.
 */
export interface NativeAddonChannelInput {
	index: number
	features: Float32Array
	confidence: Float32Array
}

/**
 * Raw output buffers returned by `inferSync` and `inferAsync`.
 */
export interface NativeAddonInferOutput {
	logits: Float32Array
	localeLogits?: Float32Array | null
	addressSystemLogits?: Float32Array | null
	outcomeLogits?: Float32Array | null
	grammarLogits?: Float32Array | null
	spanScores?: Float32Array | null
	embedding?: Float32Array | null
	corruptionLogits?: Float32Array | null
	environmentPreds?: Float32Array | null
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
	readonly embeddingDim?: number
	readonly numCorruptionClasses?: number
	readonly corruptionBottleneckDim?: number
	readonly environmentDim?: number
	readonly hasCaseEmbeddings?: boolean
	readonly hasBoundaryEmbeddings?: boolean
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
		outputMask: number,
		caseIDs?: Uint8Array,
		boundaryIDs?: Uint8Array
	): NativeAddonInferOutput
	inferAsync(
		handle: number,
		byteIDs: Uint16Array,
		attnMask: Uint8Array,
		seqLen: number,
		channels: NativeAddonChannelInput[],
		localeHint: number,
		outcomeHint: number,
		outputMask: number,
		caseIDs?: Uint8Array,
		boundaryIDs?: Uint8Array
	): Promise<NativeAddonInferOutput>
}

const TARGET_LIBRARY_NAMES: Partial<Record<string, string>> = {
	linux: "libneural_infer_node.so",
	darwin: "libneural_infer_node.dylib",
	win32: "neural_infer_node.dll",
}

/**
 * Linux C library ABI variants for prebuilt native addons.
 */
export type LinuxLibc = "gnu" | "musl"

/**
 * Detects whether the current Linux Node runtime links against glibc or musl.
 *
 * Defaults to `"gnu"` when Node's diagnostic report header is unavailable.
 */
export function detectLinuxLibc(): LinuxLibc {
	// oxlint-disable-next-line sister-software/no-process-globals -- `process.report.getReport()` exposes the runtime glibc version on Linux without reading `/lib`.
	const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined

	if (!report?.header) return "gnu"

	return report.header.glibcVersionRuntime ? "gnu" : "musl"
}

/**
 * Returns the ordered candidate filenames in `packages/neural/native/` for a host triple.
 *
 * Linux glibc hosts check the `-gnu` artifact first and fall back to an unsuffixed binary.
 * Linux musl hosts check only the `-musl` artifact so glibc binaries never load across ABIs.
 */
export function nativeAddonFilenames(
	hostPlatform: string,
	hostArch: string,
	linuxLibc: LinuxLibc | null = null
): readonly string[] {
	if (hostPlatform === "linux") {
		const libc = linuxLibc ?? "gnu"

		if (libc === "musl") {
			return [`neural-infer-node.linux-${hostArch}-musl.node`]
		}

		return [`neural-infer-node.linux-${hostArch}-gnu.node`, `neural-infer-node.linux-${hostArch}.node`]
	}

	return [`neural-infer-node.${hostPlatform}-${hostArch}.node`]
}

let cachedAddonPromise: Promise<NativeNeuralAddon | null> | null = null

function resolveNeuralPackageDirectory(): string | null {
	const manifestPath = tryResolveModulePath("@mailwoman/neural/package.json")

	if (!manifestPath) return null

	// Normalize Windows backslashes so `path-ts` preserves drive prefixes such as `D:/...`.
	return dirname(manifestPath.replaceAll("\\", "/"))
}

async function resolveAddonBinaryPaths(): Promise<string[]> {
	const hostPlatform = platformName()
	const hostArch = architecture()
	const linuxLibc = hostPlatform === "linux" ? detectLinuxLibc() : null
	const packageDir = resolveNeuralPackageDirectory()
	const candidates: string[] = []

	if (packageDir) {
		for (const fileName of nativeAddonFilenames(hostPlatform, hostArch, linuxLibc)) {
			const shippedCandidate = join(packageDir, "native", fileName)

			if (await pathExists(shippedCandidate)) {
				candidates.push(shippedCandidate)
			}
		}

		const libraryName = TARGET_LIBRARY_NAMES[hostPlatform]

		if (libraryName) {
			const devCandidate = join(dirname(dirname(packageDir)), "target", "node", libraryName)

			if (await pathExists(devCandidate)) {
				candidates.push(devCandidate)
			}
		}
	}

	return candidates
}

/**
 * Loads the `neural-infer-node` native addon once per process.
 *
 * Returns `null` when no compatible binary loads for this platform, architecture, and libc.
 */
export function tryLoadNativeNeuralAddon(): Promise<NativeNeuralAddon | null> {
	cachedAddonPromise ??= (async () => {
		const binaryPaths = await resolveAddonBinaryPaths()

		for (const binaryPath of binaryPaths) {
			const mod = { exports: {} as NativeNeuralAddon }

			try {
				// oxlint-disable-next-line sister-software/no-process-globals -- `process.dlopen` loads the platform addon binary directly.
				process.dlopen(mod, binaryPath)

				return mod.exports
			} catch {
				// An incompatible host ABI (such as an older glibc) falls through to the next candidate or WASM fallback.
			}
		}

		return null
	})()

	return cachedAddonPromise
}
