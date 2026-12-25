// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Exports a single-block `MWB2` compact building test scene as a binary `.glb`
 * in local metric East-North-Up coordinates (1 unit = 1 meter) for prototyping
 * building lighting formulas in Blender's Shader Editor.
 *
 * Usage:
 *   node packages/earth/tools/export-building-sandbox.run.ts \
 *     --lat 40.7527 --lon -73.9772 --radius 180 --out sandbox-midtown.glb
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { writeLocalBuffer } from "@mailwoman/core/fs/writers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"

import {
	decodeBuildingTile,
	decodeOctahedralNormal,
	FacadeClass,
	ROOF_STRIDE,
	TILE_EXTENT,
	TILE_ZOOM,
	WALL_STRIDE,
} from "#scene/compact-buildings/decode"

import { createENUFrame, type ENUFrame, enuToGLTF, lngLatToTileXY, tileUnitToENU } from "./scene-export/enu.ts"
import { type GLBMaterialSpec, type GLBPrimitiveSpec, writeGLB } from "./scene-export/glb-writer.ts"

const DEFAULT_TILE_ORIGIN = "https://tiles.mailwoman.post/buildings"
const DEFAULT_RADIUS_METERS = 180
const GROUND_FLOOR_BONUS = 2
const GLASS_OFFSET_METERS = 0.04
const TRIM_OFFSET_METERS = 0.05
const MIN_EDGE_LENGTH_METERS = 0.05
const OUTWARD_NORMAL_MIDPOINT = 128
const MIN_WINDOW_WALL_HEIGHT_METERS = 3.5
const MIN_WINDOW_EDGE_LENGTH_METERS = 2.5
const UNRESOLVED_STOREY_HEIGHT = 255
const TRIANGLE_VERTEX_COUNT = 3

interface MeshAccumulator {
	readonly positions: number[]
	readonly normals: number[]
	readonly colors: number[]
	readonly baseColors: number[]
	readonly heights: number[]
	readonly bayMasks: number[]
	readonly indices: number[]
}

function createAccumulator(): MeshAccumulator {
	return { positions: [], normals: [], colors: [], baseColors: [], heights: [], bayMasks: [], indices: [] }
}

function pushQuad(
	acc: MeshAccumulator,
	corners: readonly [
		readonly [number, number, number],
		readonly [number, number, number],
		readonly [number, number, number],
		readonly [number, number, number],
	],
	normal: readonly [number, number, number],
	color: readonly [number, number, number],
	baseColor: readonly [number, number, number],
	heightM: number,
	bayMask: number
): void {
	const baseIdx = acc.positions.length / 3

	for (const pt of corners) {
		acc.positions.push(pt[0], pt[1], pt[2])
		acc.normals.push(normal[0], normal[1], normal[2])
		acc.colors.push(color[0], color[1], color[2], 1)
		acc.baseColors.push(baseColor[0], baseColor[1], baseColor[2], 1)
		acc.heights.push(heightM)
		acc.bayMasks.push(bayMask)
	}

	acc.indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx, baseIdx + 2, baseIdx + 3)
}

function toPrimitive(acc: MeshAccumulator, materialIndex: number): GLBPrimitiveSpec {
	return {
		materialIndex,
		positions: new Float32Array(acc.positions),
		normals: new Float32Array(acc.normals),
		colors: new Float32Array(acc.colors),
		indices: new Uint32Array(acc.indices),
		customAttributes: [
			{ name: "_BASE_COLOR", type: "VEC4", values: new Float32Array(acc.baseColors) },
			{ name: "_HEIGHT_M", type: "SCALAR", values: new Float32Array(acc.heights) },
			{ name: "_BAY_MASK", type: "SCALAR", values: new Float32Array(acc.bayMasks) },
		],
	}
}

async function gunzipIfNeeded(raw: Uint8Array): Promise<ArrayBuffer> {
	if (raw.byteLength >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
		const stream = new Blob([raw.slice()]).stream().pipeThrough(new DecompressionStream("gzip"))

		return new Response(stream).arrayBuffer()
	}

	return raw.slice().buffer
}

function buildSandboxPrimitives(
	bytes: ArrayBuffer,
	tileX: number,
	tileY: number,
	frame: ENUFrame,
	radiusMeters: number
): readonly GLBPrimitiveSpec[] {
	const decoded = decodeBuildingTile(bytes, tileY, TILE_ZOOM)
	const wallsView = new DataView(decoded.walls)
	const roofView = new DataView(decoded.roofVertices)

	const wallAcc = createAccumulator()
	const roofAcc = createAccumulator()
	const glassAcc = createAccumulator()
	const trimAcc = createAccumulator()
	const groundAcc = createAccumulator()

	for (let i = 0; i < decoded.wallCount; i++) {
		const off = i * WALL_STRIDE
		const x0 = wallsView.getInt16(off, true)
		const y0 = wallsView.getInt16(off + 2, true)
		const x1 = wallsView.getInt16(off + 4, true)
		const y1 = wallsView.getInt16(off + 6, true)
		const baseM = wallsView.getUint16(off + 8, true) * 0.1
		const topM = wallsView.getUint16(off + 10, true) * 0.1

		const p0 = tileUnitToENU(TILE_ZOOM, tileX, tileY, x0, y0, baseM, frame, TILE_EXTENT)
		const p1 = tileUnitToENU(TILE_ZOOM, tileX, tileY, x1, y1, baseM, frame, TILE_EXTENT)

		if (Math.hypot((p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5) > radiusMeters) continue

		const dx = p1[0] - p0[0]
		const dy = p1[1] - p0[1]
		const edgeLen = Math.hypot(dx, dy)

		if (edgeLen < MIN_EDGE_LENGTH_METERS || topM <= baseM) continue

		const normalSign = wallsView.getUint8(off + 39) < OUTWARD_NORMAL_MIDPOINT ? -1 : 1
		// Outward horizontal normal in ENU (+x east, +y north).
		const nx = (dy / edgeLen) * normalSign
		const ny = (-dx / edgeLen) * normalSign
		const nGLTF = enuToGLTF(nx, ny, 0)

		const wallColor: readonly [number, number, number] = [
			wallsView.getUint8(off + 12) / 255,
			wallsView.getUint8(off + 13) / 255,
			wallsView.getUint8(off + 14) / 255,
		]

		const baseColor: readonly [number, number, number] = [
			wallsView.getUint8(off + 36) / 255,
			wallsView.getUint8(off + 37) / 255,
			wallsView.getUint8(off + 38) / 255,
		]

		const glassColor: readonly [number, number, number] = [
			wallsView.getUint8(off + 24) / 255,
			wallsView.getUint8(off + 25) / 255,
			wallsView.getUint8(off + 26) / 255,
		]

		const trimColor: readonly [number, number, number] = [
			wallsView.getUint8(off + 28) / 255,
			wallsView.getUint8(off + 29) / 255,
			wallsView.getUint8(off + 30) / 255,
		]

		const wallHeight = topM - baseM

		pushQuad(
			wallAcc,
			[
				enuToGLTF(p0[0], p0[1], baseM),
				enuToGLTF(p1[0], p1[1], baseM),
				enuToGLTF(p1[0], p1[1], topM),
				enuToGLTF(p0[0], p0[1], topM),
			],
			nGLTF,
			wallColor,
			baseColor,
			wallHeight,
			0
		)

		const edgeClass = wallsView.getUint8(off + 20) % 4
		const styleFlags = wallsView.getUint8(off + 31)
		const resolved = styleFlags !== 0xff
		const hasWindows = !resolved || (styleFlags & 1) !== 0
		const hasCornice = resolved && (styleFlags & 18) !== 0

		if (hasCornice && wallHeight > 2) {
			const cBot = topM - 0.5
			const ox = nx * TRIM_OFFSET_METERS
			const oy = ny * TRIM_OFFSET_METERS

			pushQuad(
				trimAcc,
				[
					enuToGLTF(p0[0] + ox, p0[1] + oy, cBot),
					enuToGLTF(p1[0] + ox, p1[1] + oy, cBot),
					enuToGLTF(p1[0] + ox, p1[1] + oy, topM),
					enuToGLTF(p0[0] + ox, p0[1] + oy, topM),
				],
				nGLTF,
				trimColor,
				baseColor,
				wallHeight,
				0.5
			)
		}

		if (
			hasWindows &&
			edgeClass !== FacadeClass.Party &&
			wallHeight >= MIN_WINDOW_WALL_HEIGHT_METERS &&
			edgeLen >= MIN_WINDOW_EDGE_LENGTH_METERS
		) {
			const storeyByte = wallsView.getUint8(off + 27)
			const storeyH = Math.max(2.6, storeyByte < UNRESOLVED_STOREY_HEIGHT ? storeyByte : 3.2)
			const winW = resolved ? Math.max(1, wallsView.getUint8(off + 32)) : 2
			const pierW = resolved ? Math.max(1, wallsView.getUint8(off + 33)) : 1
			const period = winW + pierW
			const ox = nx * GLASS_OFFSET_METERS
			const oy = ny * GLASS_OFFSET_METERS

			for (let z = baseM + GROUND_FLOOR_BONUS + 0.6; z + 1.4 <= topM - 0.5; z += storeyH) {
				for (let u = 0.8; u + winW <= edgeLen - 0.8; u += period) {
					const t0 = u / edgeLen
					const t1 = (u + winW) / edgeLen
					const gx0 = p0[0] + dx * t0 + ox
					const gy0 = p0[1] + dy * t0 + oy
					const gx1 = p0[0] + dx * t1 + ox
					const gy1 = p0[1] + dy * t1 + oy

					pushQuad(
						glassAcc,
						[
							enuToGLTF(gx0, gy0, z),
							enuToGLTF(gx1, gy1, z),
							enuToGLTF(gx1, gy1, z + 1.4),
							enuToGLTF(gx0, gy0, z + 1.4),
						],
						nGLTF,
						glassColor,
						baseColor,
						wallHeight,
						1
					)
				}
			}
		}
	}

	// Emit roof triangles within radius.
	for (let tri = 0; tri < decoded.roofIndices.length; tri += 3) {
		const idx0 = decoded.roofIndices[tri]!
		const idx1 = decoded.roofIndices[tri + 1]!
		const idx2 = decoded.roofIndices[tri + 2]!
		const verts = [idx0, idx1, idx2]

		const pts = verts.map((v) => {
			const off = v * ROOF_STRIDE

			return tileUnitToENU(
				TILE_ZOOM,
				tileX,
				tileY,
				roofView.getInt16(off, true),
				roofView.getInt16(off + 2, true),
				roofView.getUint16(off + 4, true) * 0.1,
				frame,
				TILE_EXTENT
			)
		})

		const cx = (pts[0]![0] + pts[1]![0] + pts[2]![0]) / 3
		const cy = (pts[0]![1] + pts[1]![1] + pts[2]![1]) / 3

		if (Math.hypot(cx, cy) > radiusMeters) continue

		const baseIdx = roofAcc.positions.length / 3

		for (let k = 0; k < TRIANGLE_VERTEX_COUNT; k++) {
			const off = verts[k]! * ROOF_STRIDE
			const enu = pts[k]!
			const g = enuToGLTF(enu[0], enu[1], enu[2])
			const [nx, ny, nz] = decodeOctahedralNormal(roofView.getUint8(off + 11), roofView.getUint8(off + 15))
			// Octahedral normals stored in Mercator (+x east, +y south, +z up) -> ENU (+x east, -y north, +z up).
			const nG = enuToGLTF(nx, -ny, nz)

			roofAcc.positions.push(g[0], g[1], g[2])
			roofAcc.normals.push(nG[0], nG[1], nG[2])

			roofAcc.colors.push(
				roofView.getUint8(off + 8) / 255,
				roofView.getUint8(off + 9) / 255,
				roofView.getUint8(off + 10) / 255,
				1
			)

			roofAcc.baseColors.push(
				roofView.getUint8(off + 12) / 255,
				roofView.getUint8(off + 13) / 255,
				roofView.getUint8(off + 14) / 255,
				1
			)

			roofAcc.heights.push(enu[2])
			roofAcc.bayMasks.push(0)
		}

		roofAcc.indices.push(baseIdx, baseIdx + 1, baseIdx + 2)
	}

	// Ground reference plane spanning radius * 1.25.
	const span = radiusMeters * 1.25

	pushQuad(
		groundAcc,
		[enuToGLTF(-span, -span, 0), enuToGLTF(span, -span, 0), enuToGLTF(span, span, 0), enuToGLTF(-span, span, 0)],
		enuToGLTF(0, 0, 1),
		[0.937, 0.929, 0.906],
		[0.937, 0.929, 0.906],
		0,
		0
	)

	return [
		toPrimitive(wallAcc, 0),
		toPrimitive(roofAcc, 1),
		toPrimitive(glassAcc, 2),
		toPrimitive(trimAcc, 3),
		toPrimitive(groundAcc, 4),
	].filter((p) => p.indices.length > 0)
}

const SANDBOX_MATERIALS: readonly GLBMaterialSpec[] = [
	{ name: "Wall", baseColorFactor: [1, 1, 1, 1], roughnessFactor: 0.9, metallicFactor: 0, doubleSided: true },
	{ name: "Roof", baseColorFactor: [1, 1, 1, 1], roughnessFactor: 0.85, metallicFactor: 0, doubleSided: true },
	{ name: "Glass_Bay", baseColorFactor: [1, 1, 1, 1], roughnessFactor: 0.12, metallicFactor: 0.1, doubleSided: true },
	{ name: "Trim", baseColorFactor: [1, 1, 1, 1], roughnessFactor: 0.8, metallicFactor: 0, doubleSided: true },
	{
		name: "Ground_Plane",
		baseColorFactor: [0.937, 0.929, 0.906, 1],
		roughnessFactor: 0.95,
		metallicFactor: 0,
		doubleSided: true,
	},
]

async function main(): Promise<void> {
	const { values } = parseArguments({
		options: {
			lat: { type: "string" },
			lon: { type: "string" },
			radius: { type: "string" },
			url: { type: "string" },
			tile: { type: "string" },
			out: { type: "string" },
		},
	})

	const lat = Number(values.lat ?? "40.7527")
	const lon = Number(values.lon ?? "-73.9772")
	const radius = Number(values.radius ?? String(DEFAULT_RADIUS_METERS))
	const outPath = values.out ?? "building-sandbox.glb"

	if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(radius) || radius <= 0) {
		throw new Error("Pass valid numeric --lat, --lon, and positive --radius values.")
	}

	const { x: tileX, y: tileY } = lngLatToTileXY(lon, lat, TILE_ZOOM)
	let rawBytes: Uint8Array

	if (values.tile) {
		rawBytes = await readLocalBuffer(values.tile)
	} else {
		const baseURL = (values.url ?? DEFAULT_TILE_ORIGIN).replace(/\/$/u, "")
		const tileURL = `${baseURL}/${TILE_ZOOM}/${tileX}/${tileY}.bin`
		const response = await fetch(tileURL)

		if (!response.ok) {
			throw new Error(`Failed to fetch MWB2 tile ${tileURL}: HTTP ${response.status}`)
		}

		rawBytes = new Uint8Array(await response.arrayBuffer())
	}

	const bytes = await gunzipIfNeeded(rawBytes)
	const frame = createENUFrame({ latDeg: lat, lonDeg: lon })
	const primitives = buildSandboxPrimitives(bytes, tileX, tileY, frame, radius)

	const glb = writeGLB({
		generator: "mailwoman-building-sandbox",
		materials: SANDBOX_MATERIALS,
		nodes: [
			{
				name: "Building_Sandbox_Block",
				primitives,
				extras: {
					originLat: lat,
					originLon: lon,
					tile: `${TILE_ZOOM}/${tileX}/${tileY}`,
					radiusMeters: radius,
					blenderShaderNodeMapping: {
						lightRamp: "Vector Math (Dot Product: Normal, SunDir) -> ColorRamp (Shadow / Midtone / Key)",
						groundAO: "Ambient Occlusion node -> Mix (Multiply) with AO Tint",
						glassFresnel: "Fresnel node -> Mix Shader / Mix Color with Sky Tint",
						attributes: ["COLOR_0 (resolved facade RGB)", "_BASE_COLOR", "_HEIGHT_M", "_BAY_MASK"],
					},
				},
			},
		],
	})

	await writeLocalBuffer(glb, outPath)

	console.log(`Wrote ${outPath} (${glb.byteLength.toLocaleString()} bytes, ${primitives.length} material slots)`)
	console.log("Blender Shader Editor 1-to-1 node mapping for compact-buildings/shader.ts:")
	console.log("  Dot Product(Normal, Sun) + ColorRamp -> u_shadow_color / u_midtone_color / u_key_color")
	console.log("  Ambient Occlusion -> u_ao_strength / u_ao_height_m / u_ao_color")
	console.log("  Fresnel + Glossy -> u_glass_reflectivity / u_glass_sky_tint / u_glass_spec_strength")
	console.log("  Attribute(COLOR_0, _BASE_COLOR, _HEIGHT_M, _BAY_MASK) -> resolved facade and height inputs")
}

await main()
