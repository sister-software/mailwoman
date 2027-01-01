// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds `crates/neural-infer-node` under the workspace's `node` profile.
 *
 * Writes `neural-infer-node.<platform>-<arch>[-<libc>].node` into `packages/neural/native/`
 * or the directory passed to `--out-dir`.
 * Host paths are remapped and debug symbols are omitted so rebuilds stay compact and deterministic.
 *
 * Linux targets pass `--zigbuild` or a glibc suffix such as `x86_64-unknown-linux-gnu.2.28`
 * to link against an older glibc or musl via `cargo-zigbuild`.
 * With `--check`, verifies the existing output binary matches a fresh build without writing.
 *
 * Usage: `node packages/neural/tools/native-addon.run.ts [--target <triple>] [--zigbuild] [--out-dir <dir>] [--check]`
 */

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { makeDirectories, replaceFileAtomically } from "@mailwoman/platform-node/fs/writers"
import { resolveModulePath } from "@mailwoman/platform-node/module/resolvers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { architecture, platformName } from "@mailwoman/platform-node/utils/system"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { dirname, join } from "path-ts"

import { detectLinuxLibc, nativeAddonFilenames, type LinuxLibc } from "#native/addon"

interface NativeBuildTargetSpec {
	readonly platform: "linux" | "darwin" | "win32"
	readonly arch: "x64" | "arm64"
	readonly libc: LinuxLibc | null
	readonly libraryName: string
}

const TARGET_SPECS: Record<string, NativeBuildTargetSpec> = {
	"x86_64-unknown-linux-gnu": {
		platform: "linux",
		arch: "x64",
		libc: "gnu",
		libraryName: "libneural_infer_node.so",
	},
	"x86_64-unknown-linux-musl": {
		platform: "linux",
		arch: "x64",
		libc: "musl",
		libraryName: "libneural_infer_node.so",
	},
	"aarch64-unknown-linux-gnu": {
		platform: "linux",
		arch: "arm64",
		libc: "gnu",
		libraryName: "libneural_infer_node.so",
	},
	"aarch64-unknown-linux-musl": {
		platform: "linux",
		arch: "arm64",
		libc: "musl",
		libraryName: "libneural_infer_node.so",
	},
	"aarch64-apple-darwin": {
		platform: "darwin",
		arch: "arm64",
		libc: null,
		libraryName: "libneural_infer_node.dylib",
	},
	"x86_64-apple-darwin": {
		platform: "darwin",
		arch: "x64",
		libc: null,
		libraryName: "libneural_infer_node.dylib",
	},
	"x86_64-pc-windows-msvc": {
		platform: "win32",
		arch: "x64",
		libc: null,
		libraryName: "neural_infer_node.dll",
	},
	"aarch64-pc-windows-msvc": {
		platform: "win32",
		arch: "arm64",
		libc: null,
		libraryName: "neural_infer_node.dll",
	},
}

const HOST_LIBRARY_NAMES: Partial<Record<string, string>> = {
	linux: "libneural_infer_node.so",
	darwin: "libneural_infer_node.dylib",
	win32: "neural_infer_node.dll",
}

const { values } = parseArguments({
	options: {
		check: { type: "boolean", default: false },
		zigbuild: { type: "boolean", default: false },
		target: { type: "string" },
		"out-dir": { type: "string" },
	},
})

const rawTarget = values.target
const dotIdx = rawTarget ? rawTarget.indexOf(".") : -1
const baseTarget = rawTarget ? (dotIdx === -1 ? rawTarget : rawTarget.slice(0, dotIdx)) : null
const useZigbuild = values.zigbuild || dotIdx !== -1

let targetPlatform: string
let targetArch: string
let targetLibc: LinuxLibc | null
let libraryName: string

if (baseTarget) {
	const spec = TARGET_SPECS[baseTarget]

	if (!spec) {
		throw new Error(`unsupported --target ${rawTarget}; supported targets: ${Object.keys(TARGET_SPECS).join(", ")}`)
	}

	targetPlatform = spec.platform
	targetArch = spec.arch
	targetLibc = spec.libc
	libraryName = spec.libraryName
} else {
	targetPlatform = platformName()
	targetArch = architecture()
	targetLibc = targetPlatform === "linux" ? detectLinuxLibc() : null
	const hostLibrary = HOST_LIBRARY_NAMES[targetPlatform]

	if (!hostLibrary) {
		throw new Error(`neural-infer-node builds on linux, darwin, and win32; this host is ${targetPlatform}`)
	}

	libraryName = hostLibrary
}

// Normalize Windows backslashes so `path-ts` preserves drive prefixes such as `D:/...`.
const neuralDir = dirname(resolveModulePath("@mailwoman/neural/package.json").replaceAll("\\", "/"))
const repoRoot = dirname(dirname(neuralDir))

// oxlint-disable-next-line sister-software/no-process-globals -- build tool reads Cargo's home directory
const homeDir = (process.env["HOME"] ?? process.env["USERPROFILE"] ?? "").replaceAll("\\", "/")
// oxlint-disable-next-line sister-software/no-process-globals -- build tool reads Cargo's home directory
const cargoHome = (process.env["CARGO_HOME"] ?? (homeDir ? join(homeDir, ".cargo") : "")).replaceAll("\\", "/")

const targetDir = join(repoRoot, "target", "neural-infer-node-dist")

const rustflags = [`--remap-path-prefix=${repoRoot}=/mailwoman`]

if (platformName() === "win32") {
	rustflags.push(`--remap-path-prefix=${repoRoot.replaceAll("/", "\\")}=/mailwoman`)
}

if (cargoHome) {
	rustflags.push(`--remap-path-prefix=${cargoHome}=/cargo`)

	if (platformName() === "win32") {
		rustflags.push(`--remap-path-prefix=${cargoHome.replaceAll("/", "\\")}=/cargo`)
	}
}

rustflags.push("-Cdebuginfo=0")

if (targetPlatform !== "win32") {
	rustflags.push("-Cstrip=symbols")
}

if (targetLibc === "musl") {
	rustflags.push("-Ctarget-feature=-crt-static")
}

const configKey = baseTarget ? `target.${baseTarget}.rustflags` : "build.rustflags"

const cargoArgs = [
	useZigbuild ? "zigbuild" : "build",
	"--profile",
	"node",
	"--locked",
	"-p",
	"neural-infer-node",
	...(rawTarget ? ["--target", rawTarget] : []),
	"--target-dir",
	targetDir,
	"--config",
	`${configKey}=${stringifyJSON(rustflags)}`,
]

await runFile("cargo", cargoArgs, { cwd: neuralDir })

function toFileURL(normalizedPath: string): URL {
	const prefixed = normalizedPath.startsWith("/") ? normalizedPath : `/${normalizedPath}`

	return new URL(`file://${encodeURI(prefixed)}`)
}

const builtPath = baseTarget ? join(targetDir, baseTarget, "node", libraryName) : join(targetDir, "node", libraryName)

const builtBytes = await readLocalBuffer(toFileURL(builtPath))
const digest = sha256Hex(builtBytes)
const artifactName = nativeAddonFilenames(targetPlatform, targetArch, targetLibc)[0]!
const outputDir = values["out-dir"] ? values["out-dir"].replaceAll("\\", "/") : join(neuralDir, "native")
const targetPath = join(outputDir, artifactName)

if (values.check) {
	const committed = await readLocalBuffer(toFileURL(targetPath)).catch(() => null)

	if (committed && committed.equals(builtBytes)) {
		console.log(`native/${artifactName} matches build: ${digest} (${builtBytes.length} bytes)`)
	} else {
		console.error(
			`native/${artifactName} is stale: committed ${committed ? sha256Hex(committed) : "absent"}, built ${digest} (${builtBytes.length} bytes)`
		)

		process.exitCode = 1
	}
} else {
	await makeDirectories(outputDir)
	await replaceFileAtomically(builtPath, targetPath)

	console.log(`wrote ${targetPath}: ${digest} (${builtBytes.length} bytes)`)
}
