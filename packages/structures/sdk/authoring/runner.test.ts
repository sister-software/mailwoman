// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { sha256File } from "@mailwoman/core/crypto/hash"
import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { isProcessError, runFile } from "@mailwoman/core/scripting/process"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { readLandmarkMesh } from "#landmarks"
import { resolveBlenderBinary, runBlenderLandmarkBuild } from "#sdk/authoring/runner"

const ARCH_SCRIPT = `${import.meta.dirname}/us/ny/washington-square-arch/build.py`
const BRIDGE_SCRIPT = `${import.meta.dirname}/us/ny/brooklyn-bridge/build.py`
const BLENDER_BIN = await resolveBlenderBinary()
const HAS_BLENDER = await pathExists(BLENDER_BIN)

const describeBlender = HAS_BLENDER ? describe : describe.skip

async function writeArtistTowerBlend(options: {
	readonly blenderBin: string
	readonly scriptDir: string
	readonly outBlendPath: string
	readonly omitOuterWestSocket?: boolean
	readonly outerWestDeltaZ?: number
}): Promise<void> {
	const zOffset = options.outerWestDeltaZ ?? 0
	const includeOuterWest = options.omitOuterWestSocket ? "False" : "True"

	const py = `
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
mesh = bpy.data.meshes.new("artist_tower")
mesh.from_pydata(
	[(-5, -248, 0), (5, -248, 0), (5, -238, 0), (-5, -238, 0),
	 (-5, -248, 84), (5, -248, 84), (5, -238, 84), (-5, -238, 84)],
	[],
	[(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 5), (3, 0, 4, 7)],
)
obj = bpy.data.objects.new("artist_tower", mesh)
bpy.context.scene.collection.objects.link(obj)

sockets = [
	("socket.cable_saddle.inner_west", (-4.4, -243.15, 82.8)),
	("socket.cable_saddle.inner_east", (4.4, -243.15, 82.8)),
	("socket.cable_saddle.outer_east", (12.2, -243.15, 82.8)),
	("socket.deck_bearing", (0.0, -243.15, 36.3)),
]
if ${includeOuterWest}:
	sockets.append(("socket.cable_saddle.outer_west", (-12.2, -243.15, ${82.8 + zOffset})))

for name, loc in sockets:
	empty = bpy.data.objects.new(name, None)
	empty.location = loc
	bpy.context.scene.collection.objects.link(empty)

bpy.ops.wm.save_as_mainfile(filepath=${stringifyJSON(options.outBlendPath)})
`

	const helperPath = `${options.scriptDir}/make-artist-override.py`
	await writeLocalTextFile(py, helperPath)

	await runFile(options.blenderBin, [
		"--background",
		"--factory-startup",
		"--python-exit-code",
		"1",
		"--python",
		helperPath,
	])
}

describeBlender("headless Blender landmark authoring runner", () => {
	it("builds Washington Square Arch as a multi-material GLB v2 mesh with preserved origin and open archway", async () => {
		await using scratch = await temporaryDirectory("mailwoman-wsa-test-")

		const result = await runBlenderLandmarkBuild({
			id: "washington-square-arch",
			scriptPath: ARCH_SCRIPT,
			workDir: scratch.path("work").toString(),
			publishDir: scratch.path("pub").toString(),
			lods: [0, 1],
			blenderBin: BLENDER_BIN,
		})

		expect(result.lods).toHaveLength(2)
		const lod0 = result.lods[0]!
		expect(lod0.triangles).toBeGreaterThan(200)
		expect(lod0.max[1]).toBeCloseTo(23.5, 1)

		const glbBytes = new Uint8Array(await readLocalBuffer(scratch.path("pub", "washington-square-arch", lod0.fileName)))
		const mesh = readLandmarkMesh(glbBytes)
		expect(mesh.normals).toBeDefined()
		expect(mesh.colors).toBeDefined()

		// Check that the central triumphal arch opening (|x| < 3.5 m, 0 < z < 9 m) remains open.
		let verticesInsideVoid = 0

		for (let i = 0; i < mesh.positions.length; i += 3) {
			const x = mesh.positions[i]!
			const z = mesh.positions[i + 2]!

			if (Math.abs(x) < 3.5 && z > 0.5 && z < 9) {
				verticesInsideVoid++
			}
		}

		expect(verticesInsideVoid).toBe(0)
	}, 30_000)

	it("reattaches Brooklyn Bridge cables within 1 mm when an artist tower socket shifts by 1 m", async () => {
		await using scratch = await temporaryDirectory("mailwoman-bb-socket-shift-")
		const artistDir = scratch.path("artist").toString()
		await makeDirectories(artistDir)
		const blendPath = `${artistDir}/tower.manhattan.blend`

		await writeArtistTowerBlend({
			blenderBin: BLENDER_BIN,
			scriptDir: scratch.path().toString(),
			outBlendPath: blendPath,
			outerWestDeltaZ: 1,
		})

		const result = await runBlenderLandmarkBuild({
			id: "brooklyn-bridge",
			scriptPath: BRIDGE_SCRIPT,
			workDir: scratch.path("work").toString(),
			publishDir: scratch.path("pub").toString(),
			artistDir,
			lods: [2],
			blenderBin: BLENDER_BIN,
		})

		const endpoints = result.report["cable_endpoints"] as Record<
			string,
			{ manhattan: [number, number, number]; brooklyn: [number, number, number] }
		>

		const shifted = endpoints["socket.cable_saddle.outer_west"]!.manhattan
		expect(Math.abs(shifted[0] - -12.2)).toBeLessThan(0.001)
		expect(Math.abs(shifted[1] - -243.15)).toBeLessThan(0.001)
		expect(Math.abs(shifted[2] - 83.8)).toBeLessThan(0.001)

		// Verify exported mesh vertices reach the shifted cable saddle elevation within 1 mm of tube radius.
		const lod2 = result.lods[0]!
		const glbBytes = new Uint8Array(await readLocalBuffer(scratch.path("pub", "brooklyn-bridge", lod2.fileName)))
		const mesh = readLandmarkMesh(glbBytes)

		let minDistanceToShiftedSaddle = Infinity

		for (let i = 0; i < mesh.positions.length; i += 3) {
			const dx = mesh.positions[i]! - shifted[0]
			const dy = mesh.positions[i + 1]! - shifted[1]
			const dz = mesh.positions[i + 2]! - shifted[2]
			const dist = Math.hypot(dx, dy, dz)

			if (dist < minDistanceToShiftedSaddle) {
				minDistanceToShiftedSaddle = dist
			}
		}

		// LOD 2 main cable tube radius is 0.65 m around the centerline socket.
		expect(Math.abs(minDistanceToShiftedSaddle - 0.65)).toBeLessThan(0.001)
	}, 30_000)

	it("fails the build and leaves the artist blend file untouched when a required socket is missing", async () => {
		await using scratch = await temporaryDirectory("mailwoman-bb-socket-missing-")
		const artistDir = scratch.path("artist").toString()
		await makeDirectories(artistDir)
		const blendPath = `${artistDir}/tower.manhattan.blend`

		await writeArtistTowerBlend({
			blenderBin: BLENDER_BIN,
			scriptDir: scratch.path().toString(),
			outBlendPath: blendPath,
			omitOuterWestSocket: true,
		})

		const hashBefore = await sha256File(blendPath)
		let caughtError: unknown = null

		try {
			await runBlenderLandmarkBuild({
				id: "brooklyn-bridge",
				scriptPath: BRIDGE_SCRIPT,
				workDir: scratch.path("work").toString(),
				publishDir: scratch.path("pub").toString(),
				artistDir,
				lods: [2],
				blenderBin: BLENDER_BIN,
			})
		} catch (error) {
			caughtError = error
		}

		expect(isProcessError(caughtError)).toBe(true)

		if (isProcessError(caughtError)) {
			expect(caughtError.stderr).toContain("socket.cable_saddle.outer_west")
		}

		const hashAfter = await sha256File(blendPath)
		expect(hashAfter).toBe(hashBefore)
	}, 30_000)
})
