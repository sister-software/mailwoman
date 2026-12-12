// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds `sentencepiece.mjs` and `sentencepiece.wasm` from `google/sentencepiece`.
 *
 * The compiled artifacts are committed so package consumers never need Emscripten.
 * Re-run this tool only when bumping the SentencePiece tag or changing `binding.cpp`.
 *
 * Prerequisites: an activated Emscripten SDK (`emcc`, `emcmake`), `cmake`, and `git`.
 */

import { cacheRootPath } from "@mailwoman/core/data-root"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { workspacePath } from "@mailwoman/core/paths"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { CommandError } from "@mailwoman/core/scripting/command"
import { runProcess } from "@mailwoman/core/scripting/process"
import { availableParallelism } from "@mailwoman/core/utils/system"
import { PathBuilder } from "path-ts"
import { Globerator } from "spliterator/node/fs"

/**
 * Pinned upstream tag matched to the trainer's `sentencepiece>=0.2.2` tokenizer.
 */
const SENTENCEPIECE_TAG = "v0.2.2"
const SENTENCEPIECE_REPO = "https://github.com/google/sentencepiece.git"

const { values } = parseArguments({
	options: {
		src: { type: "string" },
		tag: { type: "string" },
	},
})

async function runChecked(command: string, args: readonly string[]): Promise<void> {
	const result = await runProcess(command, [...args], { reject: false })

	if (result.exitCode !== 0) {
		const detail = (result.stderr || result.stdout).trim().slice(-600)

		throw new CommandError(`${command} ${args.join(" ")} exited ${result.exitCode}: ${detail}`)
	}
}

async function main(): Promise<void> {
	const packageDir = PathBuilder.from(workspacePath("sentencepiece-wasm"))
	const srcFlag = typeof values.src === "string" && values.src.length ? values.src : null
	const tag = typeof values.tag === "string" && values.tag.length ? values.tag : SENTENCEPIECE_TAG
	const srcDir = PathBuilder.from(srcFlag ?? cacheRootPath("sentencepiece"))
	const buildDir = srcDir("build-wasm")

	const emccProbe = await runProcess("emcc", ["--version"], { reject: false })

	if (emccProbe.exitCode !== 0) {
		throw new CommandError("emcc not found on PATH — activate the Emscripten SDK before rebuilding sentencepiece-wasm")
	}

	if (!(await pathExists(srcDir))) {
		await runChecked("git", ["clone", SENTENCEPIECE_REPO, srcDir.toString()])
	}

	await runChecked("git", ["-C", srcDir.toString(), "fetch", "--tags"])
	await runChecked("git", ["-C", srcDir.toString(), "checkout", tag])

	// Static build: SPM_ENABLE_SHARED=OFF is required under Emscripten, and TCMalloc has no role in WASM.
	await runChecked("emcmake", [
		"cmake",
		"-S",
		srcDir.toString(),
		"-B",
		buildDir.toString(),
		"-DCMAKE_BUILD_TYPE=Release",
		"-DSPM_ENABLE_SHARED=OFF",
		"-DSPM_ENABLE_TCMALLOC=OFF",
	])

	// Build the full target set so v0.2.2 materializes every vendored abseil-cpp archive.
	await runChecked("cmake", ["--build", buildDir.toString(), "-j", String(availableParallelism())])

	const abslLibs: string[] = []

	for await (const archive of Globerator.files("a", {
		cwd: buildDir("third_party", "abseil-cpp"),
		absolute: true,
		recursive: true,
	})) {
		abslLibs.push(archive.toString())
	}

	abslLibs.sort()

	const loaderPath = packageDir("sentencepiece.mjs")

	// Link the embind wrapper without `new Function` or `eval` (DYNAMIC_EXECUTION=0) so Cloudflare Workers accept it.
	await runChecked("emcc", [
		packageDir("binding.cpp").toString(),
		"-I",
		srcDir("src").toString(),
		"-I",
		srcDir.toString(),
		"-I",
		srcDir("third_party", "protobuf-lite").toString(),
		"-I",
		srcDir("src", "builtin_pb").toString(),
		"-I",
		buildDir.toString(),
		buildDir("src", "libsentencepiece.a").toString(),
		...abslLibs,
		"-Oz",
		"-lembind",
		"-sMODULARIZE=1",
		"-sEXPORT_ES6=1",
		"-sEXPORT_NAME=createSentencePiece",
		"-sALLOW_MEMORY_GROWTH=1",
		"-sENVIRONMENT=web,webview,worker,node",
		"-sDISABLE_EXCEPTION_CATCHING=0",
		"-sFILESYSTEM=0",
		"-sDYNAMIC_EXECUTION=0",
		"-o",
		loaderPath.toString(),
	])

	// Mark the Node-only dynamic import so webpack ignores it while esbuild and Vite treat it as a builtin.
	const loaderSource = await readLocalTextFile(loaderPath)

	const patched = loaderSource.replaceAll(
		'await import("node:module")',
		'await import(/* webpackIgnore: true */ "node:module")'
	)

	await writeLocalTextFile(loaderPath, patched)
	process.stdout.write(`Built ${loaderPath.toString()} and sentencepiece.wasm from sentencepiece ${tag}\n`)
}

await main()
