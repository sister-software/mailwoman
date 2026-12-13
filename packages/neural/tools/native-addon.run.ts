// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds `crates/neural-infer-node` for the current host platform under the workspace's `node` profile.
 *
 * Writes `packages/neural/native/neural-infer-node.<platform>-<arch>.node`.
 * Host paths are remapped and symbols are stripped so rebuilds stay compact and deterministic.
 *
 * With `--check`, verifies the committed binary matches a fresh build without writing.
 *
 * Usage: `node packages/neural/tools/native-addon.run.ts [--check]`
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { makeDirectories, replaceFileAtomically } from "@mailwoman/core/fs/writers"
import { repoRootPath, workspacePath } from "@mailwoman/core/paths"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { runFile } from "@mailwoman/core/scripting/process"
import { architecture, platformName } from "@mailwoman/core/utils/system"
import { stringifyJSON } from "@mailwoman/core/values/json"

const { values } = parseArguments({ options: { check: { type: "boolean", default: false } } })

const LIBRARY_NAMES: Partial<Record<string, string>> = {
	linux: "libneural_infer_node.so",
	darwin: "libneural_infer_node.dylib",
	win32: "neural_infer_node.dll",
}

const hostPlatform = platformName()
const hostArch = architecture()
const libraryName = LIBRARY_NAMES[hostPlatform]

if (!libraryName) {
	throw new Error(`neural-infer-node builds on linux, darwin, and win32; this host is ${hostPlatform}`)
}

// oxlint-disable-next-line sister-software/no-process-globals -- build tool reads Cargo's home directory
const cargoHome = process.env["CARGO_HOME"] ?? `${process.env["HOME"] ?? ""}/.cargo`

const targetDir = repoRootPath("target", "neural-infer-node-dist")

const rustflags = [
	`--remap-path-prefix=${repoRootPath()}=/mailwoman`,
	`--remap-path-prefix=${cargoHome}=/cargo`,
	"-Cdebuginfo=0",
	"-Cstrip=symbols",
]

await runFile(
	"cargo",
	[
		"build",
		"--profile",
		"node",
		"--locked",
		"-p",
		"neural-infer-node",
		"--target-dir",
		targetDir,
		"--config",
		`build.rustflags=${stringifyJSON(rustflags)}`,
	],
	{ cwd: workspacePath("neural") }
)

const builtPath = `${targetDir}/node/${libraryName}`
const builtBytes = await readLocalBuffer(builtPath)
const digest = sha256Hex(builtBytes)
const artifactName = `neural-infer-node.${hostPlatform}-${hostArch}.node`
const targetDirPath = workspacePath("neural", "native")
const targetPath = workspacePath("neural", "native", artifactName).toString()

if (values.check) {
	const committed = await readLocalBuffer(targetPath).catch(() => null)

	if (committed && committed.equals(builtBytes)) {
		console.log(`native/${artifactName} matches build: ${digest} (${builtBytes.length} bytes)`)
	} else {
		console.error(
			`native/${artifactName} is stale: committed ${committed ? sha256Hex(committed) : "absent"}, built ${digest} (${builtBytes.length} bytes)`
		)

		process.exitCode = 1
	}
} else {
	await makeDirectories(targetDirPath)
	await replaceFileAtomically(builtPath, targetPath)

	console.log(`wrote ${targetPath}: ${digest} (${builtBytes.length} bytes)`)
}
