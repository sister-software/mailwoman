// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Browser-safe glTF 2.0 binary (`.glb`) parser and Z-up trunk-centered foliage normalizer.
 *
 * Shared by the offline `MWF1` pack builder (`packages/earth/tools/build-foliage-pack.run.ts`)
 * and Earth's Look Dev drag-and-drop archetype hot-swap so browser previews match baked assets.
 */

import { parseJSONStrict } from "@mailwoman/core/values/json"

import {
	type FoliageArchetypeID,
	FoliageMaterialCode,
	type FoliagePackModelInput,
	type FoliagePackVertex,
} from "./foliage-pack.ts"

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
	readonly extensions?: Readonly<Record<string, unknown>>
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

/**
 * Summary statistics reported for one normalized `.glb` foliage model.
 */
export interface FoliageGLBStats {
	readonly triangleCount: number
	readonly vertexCount: number
	readonly naturalAspect: number
	readonly hasTrunk: boolean
}

/**
 * Output of {@link normalizeFoliageGLB}.
 */
export interface NormalizedFoliageGLB {
	readonly model: FoliagePackModelInput
	readonly stats: FoliageGLBStats
}

const MAT4_DIM = 4
const GLB_MAGIC = 0x46_54_6c_67
const GLB_VERSION = 2
const GLTF_UNSIGNED_BYTE = 5121
const GLTF_UNSIGNED_SHORT = 5123
const GLTF_UNSIGNED_INT = 5125
const GLB_HEADER_BYTES = 12
const GLB_CHUNK_HEADER_BYTES = 8
const MAX_UINT16_VERTICES = 65_535
const GROUND_BASE_BAND_FRACTION = 0.08
const TREE_SHADOW_SCALE = 0.48
const SHRUB_SHADOW_SCALE = 0.42
const GRASS_SHADOW_SCALE = 0.24
const MIN_SPAN_METERS = 1e-3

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

/**
 * Returns the determinant and row-major inverse-transpose of the upper 3x3 block.
 */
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
	// `nm` is row-major, so each output component dots one row of `(M^-1)^T` with `n`.
	const x = nm[0]! * n[0] + nm[1]! * n[1] + nm[2]! * n[2]
	const y = nm[3]! * n[0] + nm[4]! * n[1] + nm[5]! * n[2]
	const z = nm[6]! * n[0] + nm[7]! * n[1] + nm[8]! * n[2]
	const len = Math.hypot(x, y, z) || 1

	return [x / len, y / len, z / len]
}

function resolveMaterialCode(nodeName: string, materialName: string): FoliageMaterialCode {
	const isTrunkNode = nodeName.includes("trunk")
	// Strip Blender's `.001`-style numeric duplicate suffix so copied materials keep their role.
	const baseName = materialName.replace(/\.\d+$/u, "")

	if (baseName === "brown") return FoliageMaterialCode.TrunkBrown

	if (baseName === "beige") {
		return isTrunkNode ? FoliageMaterialCode.TrunkBeige : FoliageMaterialCode.FoliageBeigeAccent
	}

	if (baseName === "violet") return FoliageMaterialCode.FoliageVioletAccent

	if (baseName === "yellow") return FoliageMaterialCode.FoliageWarmPalette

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
	primIndices: readonly number[],
	synthesizeMissing: boolean
): void {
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

	if (synthesizeMissing) {
		for (let v = 0; v < vertexCount; v++) {
			const vert = rawVertices[baseVertex + v]!
			const gx = geomSum[v * 3]!
			const gy = geomSum[v * 3 + 1]!
			const gz = geomSum[v * 3 + 2]!
			const len = Math.hypot(gx, gy, gz)

			if (len > 0) {
				vert.nx = gx / len
				vert.ny = gy / len
				vert.nz = gz / len
			} else {
				vert.nx = 0
				vert.ny = 0
				vert.nz = 1
			}
		}

		return
	}

	// Orient authored normals across the primitive so one UV-split vertex copy never flips independently.
	let totalAlignment = 0

	for (let v = 0; v < vertexCount; v++) {
		const vert = rawVertices[baseVertex + v]!
		totalAlignment += vert.nx * geomSum[v * 3]! + vert.ny * geomSum[v * 3 + 1]! + vert.nz * geomSum[v * 3 + 2]!
	}

	if (totalAlignment < 0) {
		for (let v = 0; v < vertexCount; v++) {
			const vert = rawVertices[baseVertex + v]!
			vert.nx = -vert.nx
			vert.ny = -vert.ny
			vert.nz = -vert.nz
		}
	}
}

function parseGLBDocument(bytes: Uint8Array): {
	readonly view: DataView
	readonly gltf: GlbDocument
	readonly binOffset: number
} {
	if (bytes.byteLength < GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES) {
		throw new Error("File is too short to be a valid binary glTF (.glb) asset")
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const magic = view.getUint32(0, true)

	if (magic !== GLB_MAGIC) {
		throw new Error("Invalid GLB header magic — expected a binary glTF 2.0 (.glb) file")
	}

	const version = view.getUint32(4, true)

	if (version !== GLB_VERSION) {
		throw new Error(`Unsupported GLB version ${version} — expected glTF 2.0`)
	}

	const jsonLength = view.getUint32(GLB_HEADER_BYTES, true)
	const jsonEnd = GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES + jsonLength

	if (jsonEnd > bytes.byteLength) {
		throw new Error("Truncated GLB JSON chunk")
	}

	const jsonText = new TextDecoder().decode(bytes.subarray(GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES, jsonEnd))

	return { view, gltf: parseJSONStrict<GlbDocument>(jsonText), binOffset: jsonEnd + GLB_CHUNK_HEADER_BYTES }
}

const POSITION_WELD_SCALE = 20_000
const NORMAL_WELD_SCALE = 127

function weldNormalizedVertices(
	vertices: readonly FoliagePackVertex[],
	indices: readonly number[]
): { readonly vertices: FoliagePackVertex[]; readonly indices: number[] } {
	const indexByKey = new Map<string, number>()
	const remap = new Int32Array(vertices.length)
	const welded: FoliagePackVertex[] = []

	for (let i = 0; i < vertices.length; i++) {
		const v = vertices[i]!

		const key = [
			Math.round(v.px * POSITION_WELD_SCALE),
			Math.round(v.py * POSITION_WELD_SCALE),
			Math.round(v.pz * POSITION_WELD_SCALE),
			Math.round(v.nx * NORMAL_WELD_SCALE),
			Math.round(v.ny * NORMAL_WELD_SCALE),
			Math.round(v.nz * NORMAL_WELD_SCALE),
			v.material,
		].join(",")

		let mapped = indexByKey.get(key)

		if (mapped == null) {
			mapped = welded.length
			indexByKey.set(key, mapped)
			welded.push(v)
		}

		remap[i] = mapped
	}

	const remappedIndices = indices.map((idx) => remap[idx]!)

	return { vertices: welded, indices: remappedIndices }
}

/**
 * Parses and normalizes one binary glTF 2.0 (`.glb`) file into an `MWF1` {@link FoliagePackModelInput}.
 *
 * Validates GLB magic and version, rejects Draco-compressed primitives and meshes over
 * 65,535 vertices, and synthesizes outward normals when a primitive omits `NORMAL`.
 */
export function normalizeFoliageGLB(id: FoliageArchetypeID, slug: string, bytes: Uint8Array): NormalizedFoliageGLB {
	const { view, gltf, binOffset } = parseGLBDocument(bytes)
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
			if (prim.extensions?.["KHR_draco_mesh_compression"] != null) {
				throw new Error("Draco-compressed GLB meshes are unsupported — export from Blender without Draco compression")
			}

			const posIndex = prim.attributes["POSITION"]

			if (posIndex == null) continue

			const materialName = (prim.material != null ? gltf.materials?.[prim.material]?.name : "green") ?? "green"
			const material = resolveMaterialCode(nodeName, materialName.toLowerCase())
			const isTrunk = material === FoliageMaterialCode.TrunkBrown || material === FoliageMaterialCode.TrunkBeige

			if (isTrunk) {
				hasTrunk = true
			}

			const posAccessor = gltf.accessors[posIndex]!
			const normIndex = prim.attributes["NORMAL"]
			const normAccessor = normIndex != null ? gltf.accessors[normIndex] : undefined
			const posView = gltf.bufferViews[posAccessor.bufferView]!
			const normView = normAccessor ? gltf.bufferViews[normAccessor.bufferView] : undefined
			const posStride = posView.byteStride ?? 12
			const normStride = normView?.byteStride ?? 12
			const posBase = binOffset + (posView.byteOffset ?? 0) + (posAccessor.byteOffset ?? 0)

			const normBase =
				normAccessor && normView ? binOffset + (normView.byteOffset ?? 0) + (normAccessor.byteOffset ?? 0) : 0

			const baseVertex = rawVertices.length

			if (baseVertex + posAccessor.count > MAX_UINT16_VERTICES) {
				throw new Error(
					`Foliage GLB has ${baseVertex + posAccessor.count} vertices, exceeding the ${MAX_UINT16_VERTICES} uint16 limit`
				)
			}

			for (let v = 0; v < posAccessor.count; v++) {
				const po = posBase + v * posStride

				const pt = transformPoint(matrix, [
					view.getFloat32(po, true),
					view.getFloat32(po + 4, true),
					view.getFloat32(po + 8, true),
				])

				const nr: [number, number, number] = normAccessor
					? transformNormal(nm, [
							view.getFloat32(normBase + v * normStride, true),
							view.getFloat32(normBase + v * normStride + 4, true),
							view.getFloat32(normBase + v * normStride + 8, true),
						])
					: [0, 1, 0]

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

			orientPrimitiveNormals(rawVertices, baseVertex, posAccessor.count, primIndices, normAccessor == null)

			for (const idx of primIndices) {
				indices.push(idx)
			}
		}
	}

	if (!rawVertices.length || !indices.length) {
		throw new Error("GLB contains no renderable triangle primitives")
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

	const height = Math.max(maxZ - minZ, MIN_SPAN_METERS)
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
	const spanX = Math.max(maxX - minX, MIN_SPAN_METERS)
	const spanY = Math.max(maxY - minY, MIN_SPAN_METERS)
	const naturalDiameter = Math.max(spanX, spanY)
	const naturalAspect = naturalDiameter / height
	const foliageSpanZ = Math.max(foliageMaxZ - foliageMinZ, MIN_SPAN_METERS)

	const unmergedVertices: FoliagePackVertex[] = rawVertices.map((v) => {
		const px = (v.px - originX) / naturalDiameter
		const py = (v.py - originY) / naturalDiameter
		const pz = (v.pz - minZ) / height

		let ao: number

		if (v.isTrunk) {
			ao = 0.86 + Math.min(pz, 1) * 0.14
		} else {
			const crownFrac = Math.max(0, Math.min(1, (v.pz - foliageMinZ) / foliageSpanZ))
			ao = 0.85 + crownFrac * 0.19
		}

		return { px, py, pz, nx: v.nx, ny: v.ny, nz: v.nz, material: v.material, ao }
	})

	const welded = weldNormalizedVertices(unmergedVertices, indices)

	const shadowRadius = LIGHT_SHADOW_SLUGS.has(slug)
		? GRASS_SHADOW_SCALE
		: hasTrunk
			? TREE_SHADOW_SCALE
			: SHRUB_SHADOW_SCALE

	const model: FoliagePackModelInput = {
		id,
		vertices: welded.vertices,
		indices: welded.indices,
		naturalAspect,
		shadowRadius,
		hasTrunk,
	}

	return {
		model,
		stats: {
			triangleCount: welded.indices.length / 3,
			vertexCount: welded.vertices.length,
			naturalAspect,
			hasTrunk,
		},
	}
}
