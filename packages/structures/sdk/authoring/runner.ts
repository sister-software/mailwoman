// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic headless Blender authoring runner for local landmark builds.
 *
 * Runs Blender in background mode with factory startup, converts each exported GLB into GLB v2
 * via {@link convertLandmarkModel}, computes SHA-256 digests, and writes content-addressed LODs.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, removeDirectory, writeLocalBuffer } from "@mailwoman/core/fs/writers"
import { runFile } from "@mailwoman/core/scripting/process"

import { convertLandmarkModel } from "#sdk/landmarks"

const MACOS_BLENDER_BIN = "/Applications/Blender.app/Contents/MacOS/Blender"
const HASH_PREFIX_LENGTH = 8

/**
 * One converted, content-addressed LOD artifact produced by {@link runBlenderLandmarkBuild}.
 */
export interface BuiltLandmarkLOD {
	readonly lod: number
	readonly rawPath: string
	readonly fileName: string
	readonly relativePath: string
	readonly sha256: string
	readonly triangles: number
	readonly bytes: number
	readonly min: [number, number, number]
	readonly max: [number, number, number]
}

/**
 * Result returned by {@link runBlenderLandmarkBuild}.
 */
export interface BlenderBuildResult {
	readonly id: string
	readonly lods: readonly BuiltLandmarkLOD[]
	readonly report: Record<string, unknown>
	readonly durationMs: number
}

/**
 * Locates the Blender binary from an explicit override, macOS `/Applications/Blender.app`, or `PATH`.
 */
export async function resolveBlenderBinary(explicitBin?: string): Promise<string> {
	if (explicitBin && (await pathExists(explicitBin))) return explicitBin

	if (await pathExists(MACOS_BLENDER_BIN)) return MACOS_BLENDER_BIN

	return "blender"
}

/**
 * Runs a headless Blender `build.py` script and converts its exported LOD meshes into GLB v2.
 */
export async function runBlenderLandmarkBuild(options: {
	readonly id: string
	readonly scriptPath: string
	readonly workDir: string
	readonly publishDir: string
	readonly artistDir?: string
	readonly lods?: readonly number[]
	readonly blenderBin?: string
	readonly renderAzimuths?: boolean
	readonly cleanPublishTarget?: boolean
}): Promise<BlenderBuildResult> {
	const startedAt = performance.now()
	const blenderBin = await resolveBlenderBinary(options.blenderBin)
	const lods = options.lods ?? [0, 1]
	const publishTargetDir = `${options.publishDir}/${options.id}`

	if (options.cleanPublishTarget && (await pathExists(publishTargetDir))) {
		await removeDirectory(publishTargetDir)
	}

	await makeDirectories(options.workDir, publishTargetDir)

	const cliArgs = [
		"--background",
		"--factory-startup",
		"--python-exit-code",
		"1",
		"--python",
		options.scriptPath,
		"--",
		"--out",
		options.workDir,
		"--lods",
		lods.join(","),
	]

	if (options.artistDir) {
		cliArgs.push("--artist-dir", options.artistDir)
	}

	if (options.renderAzimuths) {
		cliArgs.push("--render-azimuths")
	}

	await runFile(blenderBin, cliArgs)

	const report = await readLocalJSONFile<Record<string, unknown>>(options.workDir, "build-report.json")
	const builtLods: BuiltLandmarkLOD[] = []

	for (const lod of lods) {
		const rawFileName = `${options.id}-lod${lod}.glb`
		const rawPath = `${options.workDir}/${rawFileName}`

		if (!(await pathExists(rawPath))) continue

		const rawBytes = new Uint8Array(await readLocalBuffer(options.workDir, rawFileName))

		const converted = convertLandmarkModel(rawBytes, 1, {
			preserveMaterials: true,
			preserveOrigin: true,
			preserveScale: true,
		})

		const sha256 = sha256Hex(converted.glb)
		const fileName = `${sha256.slice(0, HASH_PREFIX_LENGTH)}-lod${lod}.glb`

		await writeLocalBuffer(Buffer.from(converted.glb), options.publishDir, options.id, fileName)

		builtLods.push({
			lod,
			rawPath,
			fileName,
			relativePath: `/landmarks/${options.id}/${fileName}`,
			sha256,
			triangles: converted.triangles,
			bytes: converted.glb.byteLength,
			min: converted.min,
			max: converted.max,
		})
	}

	return {
		id: options.id,
		lods: builtLods,
		report,
		durationMs: Math.round(performance.now() - startedAt),
	}
}
