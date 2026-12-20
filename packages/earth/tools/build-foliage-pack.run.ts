// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Bakes Mailwoman's 24 foliage `.glb` models into `public/foliage/pack.bin` (`MWF1`).
 *
 * Applies glTF node transforms, converts to Z-up tree space, and repairs inverted normals.
 * Centers each model on its trunk base, normalizes dimensions, and bakes soft vertical AO.
 */

import { readLocalBuffer, sortedGlob } from "@mailwoman/core/fs/readers"
import { writeLocalBuffer } from "@mailwoman/core/fs/writers"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { resolvePath } from "path-ts"

import {
	encodeFoliagePack,
	FOLIAGE_ARCHETYPE_SLUGS,
	type FoliageArchetypeID,
	FoliageMaterialCode,
	type FoliagePackModelInput,
	type FoliagePackVertex,
} from "#scene/trees/foliage-pack"

interface GlbAccessor {
	readonly bufferView: number
	readonly byteOffset?: number
	readonly componentType: number
	readonly count: number
}

interface GlbBufferView {
	readonly byteOffset?: number
	readonly byteStride?: number
}

interface GlbPrimitive {
	readonly attributes: Readonly<Record<string, number>>
	readonly indices?: number
	readonly material?: number
}

interface GlbDocument {
	readonly accessors: readonly GlbAccessor[]
	readonly bufferViews: readonly GlbBufferView[]
	readonly materials?: ReadonlyArray<{ readonly name?: string }>
	readonly meshes?: ReadonlyArray<{ readonly primitives: readonly GlbPrimitive[] }>
	readonly nodes?: ReadonlyArray<{
		readonly name?: string
		readonly mesh?: number
		readonly children?: readonly number[]
		readonly matrix?: readonly number[]
		readonly translation?: readonly [number, number, number]
		readonly rotation?: readonly [number, number, number, number]
		readonly scale?: readonly [number, number, number]
	}>
}

const MAT4_DIM = 4
const GLTF_UNSIGNED_BYTE = 5121
const GLTF_UNSIGNED_SHORT = 5123
const GLTF_UNSIGNED_INT = 5125
const GLB_HEADER_BYTES = 12
const GLB_CHUNK_HEADER_BYTES = 8
const GROUND_BASE_BAND_FRACTION = 0.08
const TREE_SHADOW_SCALE = 0.48
const SHRUB_SHADOW_SCALE = 0.42
const GRASS_SHADOW_SCALE = 0.24

/**
 * Groundcover archetypes whose blades are sparse enough to take a lighter, tighter contact shadow.
 */
const LIGHT_SHADOW_SLUGS = new Set(["fern", "reed-clump", "short-tussock", "tall-bunchgrass"])

function mat4FromTRS(
	t: readonly [number, number, number] = [0, 0, 0],
	q: readonly [number, number, number, number] = [0, 0, 0, 1],
	s: readonly [number, number, number] = [1, 1, 1]
): number[] {
	const [x, y, z, w] = q
	const x2 = x + x
	const y2 = y + y
	const z2 = z + z
	const xx = x * x2
	const xy = x * y2
	const xz = x * z2
	const yy = y * y2
	const yz = y * z2
	const zz = z * z2
	const wx = w * x2
	const wy = w * y2
	const wz = w * z2
	const [sx, sy, sz] = s

	return [
		(1 - (yy + zz)) * sx,
		(xy + wz) * sx,
		(xz - wy) * sx,
		0,
		(xy - wz) * sy,
		(1 - (xx + zz)) * sy,
		(yz + wx) * sy,
		0,
		(xz + wy) * sz,
		(yz - wx) * sz,
		(1 - (xx + yy)) * sz,
		0,
		t[0],
		t[1],
		t[2],
		1,
	]
}

function mulMat4(a: readonly number[], b: readonly number[]): number[] {
	const out = new Array<number>(MAT4_DIM * MAT4_DIM).fill(0)

	for (let c = 0; c < MAT4_DIM; c++) {
		for (let r = 0; r < MAT4_DIM; r++) {
			let sum = 0

			for (let k = 0; k < MAT4_DIM; k++) {
				sum += a[k * MAT4_DIM + r]! * b[c * MAT4_DIM + k]!
			}

			out[c * MAT4_DIM + r] = sum
		}
	}

	return out
}

function transformPoint(m: readonly number[], p: readonly [number, number, number]): [number, number, number] {
	return [
		m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
		m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
		m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
	]
}

function inverseTransposeUpper3(m: readonly number[]): { readonly det: number; readonly nm: readonly number[] } {
	const a = m[0]!
	const b = m[4]!
	const c = m[8]!
	const d = m[1]!
	const e = m[5]!
	const f = m[9]!
	const g = m[2]!
	const h = m[6]!
	const i = m[10]!
	const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
	const inv = det !== 0 ? 1 / det : 1

	return {
		det,
		nm: [
			(e * i - f * h) * inv,
			(f * g - d * i) * inv,
			(d * h - e * g) * inv,
			(c * h - b * i) * inv,
			(a * i - c * g) * inv,
			(b * g - a * h) * inv,
			(b * f - c * e) * inv,
			(c * d - a * f) * inv,
			(a * e - b * d) * inv,
		],
	}
}

function transformNormal(nm: readonly number[], n: readonly [number, number, number]): [number, number, number] {
	const x = nm[0]! * n[0] + nm[3]! * n[1] + nm[6]! * n[2]
	const y = nm[1]! * n[0] + nm[4]! * n[1] + nm[7]! * n[2]
	const z = nm[2]! * n[0] + nm[5]! * n[1] + nm[8]! * n[2]
	const len = Math.hypot(x, y, z) || 1

	return [x / len, y / len, z / len]
}

function resolveMaterialCode(nodeName: string, materialName: string): FoliageMaterialCode {
	const isTrunkNode = nodeName.includes("trunk")

	if (materialName === "brown") return FoliageMaterialCode.TrunkBrown

	if (materialName === "beige") {
		return isTrunkNode ? FoliageMaterialCode.TrunkBeige : FoliageMaterialCode.FoliageBeigeAccent
	}

	if (materialName === "violet") return FoliageMaterialCode.FoliageVioletAccent

	if (materialName === "yellow") return FoliageMaterialCode.FoliageWarmPalette

	return FoliageMaterialCode.FoliagePalette
}

interface RawVertex {
	px: number
	py: number
	pz: number
	nx: number
	ny: number
	nz: number
	material: FoliageMaterialCode
	isTrunk: boolean
}

function readIndex(view: DataView, byteOffset: number, componentType: number, index: number): number {
	if (componentType === GLTF_UNSIGNED_SHORT) return view.getUint16(byteOffset + index * 2, true)

	if (componentType === GLTF_UNSIGNED_INT) return view.getUint32(byteOffset + index * 4, true)

	if (componentType === GLTF_UNSIGNED_BYTE) return view.getUint8(byteOffset + index)

	throw new Error(`Unsupported glTF index component type ${componentType}`)
}

function orientPrimitiveNormals(
	rawVertices: RawVertex[],
	baseVertex: number,
	vertexCount: number,
	primIndices: readonly number[]
): void {
	// Accumulate outward geometric normals per vertex to flip inverted Blender normals outward.
	const geomSum = new Float32Array(vertexCount * 3)

	for (let k = 0; k < primIndices.length; k += 3) {
		const v0 = rawVertices[primIndices[k]!]!
		const v1 = rawVertices[primIndices[k + 1]!]!
		const v2 = rawVertices[primIndices[k + 2]!]!
		const e1x = v1.px - v0.px
		const e1y = v1.py - v0.py
		const e1z = v1.pz - v0.pz
		const e2x = v2.px - v0.px
		const e2y = v2.py - v0.py
		const e2z = v2.pz - v0.pz
		const gx = e1y * e2z - e1z * e2y
		const gy = e1z * e2x - e1x * e2z
		const gz = e1x * e2y - e1y * e2x

		for (const idx of [primIndices[k]!, primIndices[k + 1]!, primIndices[k + 2]!]) {
			const local = (idx - baseVertex) * 3
			geomSum[local] = geomSum[local]! + gx
			geomSum[local + 1] = geomSum[local + 1]! + gy
			geomSum[local + 2] = geomSum[local + 2]! + gz
		}
	}

	for (let v = 0; v < vertexCount; v++) {
		const vert = rawVertices[baseVertex + v]!
		const gx = geomSum[v * 3]!
		const gy = geomSum[v * 3 + 1]!
		const gz = geomSum[v * 3 + 2]!

		if (vert.nx * gx + vert.ny * gy + vert.nz * gz < 0) {
			vert.nx = -vert.nx
			vert.ny = -vert.ny
			vert.nz = -vert.nz
		}
	}
}

function bakeGlbModel(id: FoliageArchetypeID, slug: string, bytes: Uint8Array): FoliagePackModelInput {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const jsonLength = view.getUint32(GLB_HEADER_BYTES, true)

	const jsonText = new TextDecoder().decode(
		bytes.subarray(GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES, GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES + jsonLength)
	)

	const gltf = parseJSONStrict<GlbDocument>(jsonText)
	const binOffset = GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES + jsonLength + GLB_CHUNK_HEADER_BYTES
	const nodes = gltf.nodes ?? []
	const parents = new Array<number>(nodes.length).fill(-1)

	for (let i = 0; i < nodes.length; i++) {
		for (const child of nodes[i]!.children ?? []) {
			parents[child] = i
		}
	}

	const worldMatrix = (index: number): number[] => {
		const node = nodes[index]!
		const local = node.matrix ? [...node.matrix] : mat4FromTRS(node.translation, node.rotation, node.scale)

		return parents[index]! >= 0 ? mulMat4(worldMatrix(parents[index]!), local) : local
	}

	const rawVertices: RawVertex[] = []
	const indices: number[] = []
	let hasTrunk = false

	for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex++) {
		const node = nodes[nodeIndex]!

		if (node.mesh == null) continue

		const nodeName = (node.name ?? "").toLowerCase()
		const matrix = worldMatrix(nodeIndex)
		const { det, nm } = inverseTransposeUpper3(matrix)
		const mesh = gltf.meshes?.[node.mesh]

		if (!mesh) continue

		for (const prim of mesh.primitives) {
			const materialName = (prim.material != null ? gltf.materials?.[prim.material]?.name : "green") ?? "green"
			const material = resolveMaterialCode(nodeName, materialName.toLowerCase())
			const isTrunk = material === FoliageMaterialCode.TrunkBrown || material === FoliageMaterialCode.TrunkBeige

			if (isTrunk) {
				hasTrunk = true
			}

			const posAccessor = gltf.accessors[prim.attributes["POSITION"]!]!
			const normAccessor = gltf.accessors[prim.attributes["NORMAL"]!]!
			const posView = gltf.bufferViews[posAccessor.bufferView]!
			const normView = gltf.bufferViews[normAccessor.bufferView]!
			const posStride = posView.byteStride ?? 12
			const normStride = normView.byteStride ?? 12
			const posBase = binOffset + (posView.byteOffset ?? 0) + (posAccessor.byteOffset ?? 0)
			const normBase = binOffset + (normView.byteOffset ?? 0) + (normAccessor.byteOffset ?? 0)

			const baseVertex = rawVertices.length

			for (let v = 0; v < posAccessor.count; v++) {
				const po = posBase + v * posStride
				const no = normBase + v * normStride

				const pt = transformPoint(matrix, [
					view.getFloat32(po, true),
					view.getFloat32(po + 4, true),
					view.getFloat32(po + 8, true),
				])

				const nr = transformNormal(nm, [
					view.getFloat32(no, true),
					view.getFloat32(no + 4, true),
					view.getFloat32(no + 8, true),
				])

				// Convert right-handed Y-up glTF (x, y, z) to right-handed Z-up tree space (x, -z, y).
				rawVertices.push({
					px: pt[0],
					py: -pt[2],
					pz: pt[1],
					nx: nr[0],
					ny: -nr[2],
					nz: nr[1],
					material,
					isTrunk,
				})
			}

			const primIndices: number[] = []

			if (prim.indices != null) {
				const idxAccessor = gltf.accessors[prim.indices]!
				const idxView = gltf.bufferViews[idxAccessor.bufferView]!
				const idxBase = binOffset + (idxView.byteOffset ?? 0) + (idxAccessor.byteOffset ?? 0)

				for (let k = 0; k < idxAccessor.count; k += 3) {
					const i0 = baseVertex + readIndex(view, idxBase, idxAccessor.componentType, k)
					const i1 = baseVertex + readIndex(view, idxBase, idxAccessor.componentType, k + 1)
					const i2 = baseVertex + readIndex(view, idxBase, idxAccessor.componentType, k + 2)

					if (det < 0) {
						primIndices.push(i0, i2, i1)
					} else {
						primIndices.push(i0, i1, i2)
					}
				}
			} else {
				for (let k = 0; k < posAccessor.count; k += 3) {
					if (det < 0) {
						primIndices.push(baseVertex + k, baseVertex + k + 2, baseVertex + k + 1)
					} else {
						primIndices.push(baseVertex + k, baseVertex + k + 1, baseVertex + k + 2)
					}
				}
			}

			orientPrimitiveNormals(rawVertices, baseVertex, posAccessor.count, primIndices)

			for (const idx of primIndices) {
				indices.push(idx)
			}
		}
	}

	let minX = Infinity
	let maxX = -Infinity
	let minY = Infinity
	let maxY = -Infinity
	let minZ = Infinity
	let maxZ = -Infinity
	let foliageMinZ = Infinity
	let foliageMaxZ = -Infinity

	for (const v of rawVertices) {
		minX = Math.min(minX, v.px)
		maxX = Math.max(maxX, v.px)
		minY = Math.min(minY, v.py)
		maxY = Math.max(maxY, v.py)
		minZ = Math.min(minZ, v.pz)
		maxZ = Math.max(maxZ, v.pz)

		if (!v.isTrunk) {
			foliageMinZ = Math.min(foliageMinZ, v.pz)
			foliageMaxZ = Math.max(foliageMaxZ, v.pz)
		}
	}

	const height = Math.max(maxZ - minZ, 1e-3)
	const baseCutoffZ = minZ + height * GROUND_BASE_BAND_FRACTION
	let baseX = 0
	let baseY = 0
	let baseCount = 0

	for (const v of rawVertices) {
		if (v.pz <= baseCutoffZ && (!hasTrunk || v.isTrunk)) {
			baseX += v.px
			baseY += v.py

			baseCount++
		}
	}

	const originX = baseCount > 0 ? baseX / baseCount : (minX + maxX) * 0.5
	const originY = baseCount > 0 ? baseY / baseCount : (minY + maxY) * 0.5
	const spanX = Math.max(maxX - minX, 1e-3)
	const spanY = Math.max(maxY - minY, 1e-3)
	const naturalDiameter = Math.max(spanX, spanY)
	const naturalAspect = naturalDiameter / height
	const foliageSpanZ = Math.max(foliageMaxZ - foliageMinZ, 1e-3)

	const vertices: FoliagePackVertex[] = rawVertices.map((v) => {
		const px = (v.px - originX) / naturalDiameter
		const py = (v.py - originY) / naturalDiameter
		const pz = (v.pz - minZ) / height

		let ao: number

		if (v.isTrunk) {
			// Darken trunk roots slightly near ground contact while keeping upper bark crisp.
			ao = 0.86 + Math.min(pz, 1) * 0.14
		} else {
			const crownFrac = Math.max(0, Math.min(1, (v.pz - foliageMinZ) / foliageSpanZ))
			ao = 0.85 + crownFrac * 0.19
		}

		return {
			px,
			py,
			pz,
			nx: v.nx,
			ny: v.ny,
			nz: v.nz,
			material: v.material,
			ao,
		}
	})

	const shadowRadius = LIGHT_SHADOW_SLUGS.has(slug)
		? GRASS_SHADOW_SCALE
		: hasTrunk
			? TREE_SHADOW_SCALE
			: SHRUB_SHADOW_SCALE

	return {
		id,
		vertices,
		indices,
		naturalAspect,
		shadowRadius,
		hasTrunk,
	}
}

async function main(): Promise<void> {
	const { values } = parseArguments({
		options: {
			input: { type: "string" },
			output: { type: "string" },
		},
	})

	if (!values.input) {
		throw new Error("Pass --input <path-to-Mailwoman_Foliage_Pack>")
	}

	const inputRoot = values.input
	const outputPath = values.output ?? resolvePackagePath("@mailwoman/earth", "public", "foliage", "pack.bin")
	const models: FoliagePackModelInput[] = []

	for (let i = 0; i < FOLIAGE_ARCHETYPE_SLUGS.length; i++) {
		const slug = FOLIAGE_ARCHETYPE_SLUGS[i]!
		const dirPath = resolvePath(inputRoot, slug)
		const glbPaths = await sortedGlob(dirPath, "*.glb")
		const glbPath = glbPaths[0]

		if (!glbPath) {
			throw new Error(`No .glb file found under ${dirPath}`)
		}

		const bytes = await readLocalBuffer(glbPath)
		const model = bakeGlbModel(i as FoliageArchetypeID, slug, bytes)
		models.push(model)

		console.log(
			`${slug.padEnd(20)} verts=${String(model.vertices.length).padStart(3)} tris=${String(model.indices.length / 3).padStart(3)} aspect=${model.naturalAspect.toFixed(2)} trunk=${model.hasTrunk ? "yes" : "no"}`
		)
	}

	const packed = encodeFoliagePack(models)
	await writeLocalBuffer(packed, outputPath)

	console.log(`Wrote ${outputPath} (${packed.byteLength.toLocaleString()} bytes)`)
}

await main()
