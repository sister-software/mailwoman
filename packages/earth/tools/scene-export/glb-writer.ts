// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-dependency binary glTF 2.0 (`.glb`) serializer for Blender Look Dev sandboxes
 * and full Earth marketing scene exports.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"

const GLB_MAGIC = 0x46_54_6c_67
const GLB_VERSION = 2
const CHUNK_JSON = 0x4e_4f_53_4a
const CHUNK_BIN = 0x00_4e_49_42
const HEADER_BYTES = 12
const CHUNK_HEADER_BYTES = 8

const COMPONENT_FLOAT = 5126
const COMPONENT_UNSIGNED_INT = 5125
const TARGET_ARRAY_BUFFER = 34_962
const TARGET_ELEMENT_ARRAY_BUFFER = 34_963

/**
 * PBR metallic-roughness material definition written to the glTF `materials` array.
 */
export interface GLBMaterialSpec {
	readonly name: string
	readonly baseColorFactor: readonly [number, number, number, number]
	readonly roughnessFactor?: number
	readonly metallicFactor?: number
	readonly emissiveFactor?: readonly [number, number, number]
	readonly doubleSided?: boolean
}

/**
 * Custom float vertex attribute attached to a primitive (glTF custom keys start with `_`).
 */
export interface GLBCustomAttribute {
	readonly name: `_${string}`
	readonly type: "SCALAR" | "VEC2" | "VEC3" | "VEC4"
	readonly values: Float32Array
}

/**
 * Indexed triangle primitive in glTF Y-up coordinates.
 */
export interface GLBPrimitiveSpec {
	readonly materialIndex: number
	readonly positions: Float32Array
	readonly normals: Float32Array
	readonly indices: Uint32Array
	readonly colors?: Float32Array
	readonly texcoords?: Float32Array
	readonly customAttributes?: readonly GLBCustomAttribute[]
}

/**
 * Perspective camera specification stored in the glTF `cameras` array.
 */
export interface GLBCameraSpec {
	readonly name: string
	readonly yfovRad: number
	readonly aspectRatio: number
	readonly znear: number
	readonly zfar: number
}

/**
 * Scene graph node written to the glTF `nodes` array.
 */
export interface GLBNodeSpec {
	readonly name: string
	readonly primitives?: readonly GLBPrimitiveSpec[]
	readonly camera?: GLBCameraSpec
	readonly translation?: readonly [number, number, number]
	readonly rotation?: readonly [number, number, number, number]
	readonly scale?: readonly [number, number, number]
	readonly extras?: Record<string, unknown>
}

/**
 * Complete glTF 2.0 scene input accepted by {@link writeGLB}.
 */
export interface GLBSceneSpec {
	readonly generator?: string
	readonly materials: readonly GLBMaterialSpec[]
	readonly nodes: readonly GLBNodeSpec[]
	readonly extras?: Record<string, unknown>
}

interface BinaryChunkBuilder {
	readonly chunks: Uint8Array[]
	byteLength: number
}

function appendAligned(builder: BinaryChunkBuilder, data: Uint8Array): { byteOffset: number; byteLength: number } {
	const pad = (4 - (builder.byteLength % 4)) % 4

	if (pad > 0) {
		builder.chunks.push(new Uint8Array(pad))
		builder.byteLength += pad
	}

	const byteOffset = builder.byteLength
	builder.chunks.push(data)
	builder.byteLength += data.byteLength

	return { byteOffset, byteLength: data.byteLength }
}

function computeVec3Bounds(values: Float32Array): {
	readonly min: [number, number, number]
	readonly max: [number, number, number]
} {
	const min: [number, number, number] = [Infinity, Infinity, Infinity]
	const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]

	for (let i = 0; i < values.length; i += 3) {
		const x = values[i]!
		const y = values[i + 1]!
		const z = values[i + 2]!
		min[0] = Math.min(min[0], x)
		min[1] = Math.min(min[1], y)
		min[2] = Math.min(min[2], z)
		max[0] = Math.max(max[0], x)
		max[1] = Math.max(max[1], y)
		max[2] = Math.max(max[2], z)
	}

	return min[0] === Infinity ? { min: [0, 0, 0], max: [0, 0, 0] } : { min, max }
}

function componentsForType(type: "SCALAR" | "VEC2" | "VEC3" | "VEC4"): number {
	if (type === "SCALAR") return 1

	if (type === "VEC2") return 2

	if (type === "VEC3") return 3

	return 4
}

/**
 * Serializes a {@link GLBSceneSpec} into a 4-byte-aligned binary glTF 2.0 (`.glb`) buffer.
 */
export function writeGLB(scene: GLBSceneSpec): Uint8Array {
	const bin: BinaryChunkBuilder = { chunks: [], byteLength: 0 }
	const bufferViews: Record<string, unknown>[] = []
	const accessors: Record<string, unknown>[] = []
	const meshes: Record<string, unknown>[] = []
	const cameras: Record<string, unknown>[] = []
	const nodes: Record<string, unknown>[] = []

	const pushFloatAccessor = (
		values: Float32Array,
		type: "SCALAR" | "VEC2" | "VEC3" | "VEC4",
		includeBounds = false
	): number => {
		const raw = new Uint8Array(values.buffer, values.byteOffset, values.byteLength)
		const { byteOffset, byteLength } = appendAligned(bin, raw)
		const bufferView = bufferViews.length

		bufferViews.push({ buffer: 0, byteOffset, byteLength, target: TARGET_ARRAY_BUFFER })

		const accessor: Record<string, unknown> = {
			bufferView,
			componentType: COMPONENT_FLOAT,
			count: values.length / componentsForType(type),
			type,
		}

		if (includeBounds && type === "VEC3") {
			const bounds = computeVec3Bounds(values)
			accessor.min = bounds.min
			accessor.max = bounds.max
		}

		const index = accessors.length
		accessors.push(accessor)

		return index
	}

	const pushIndexAccessor = (indices: Uint32Array): number => {
		const raw = new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength)
		const { byteOffset, byteLength } = appendAligned(bin, raw)
		const bufferView = bufferViews.length

		bufferViews.push({ buffer: 0, byteOffset, byteLength, target: TARGET_ELEMENT_ARRAY_BUFFER })

		const index = accessors.length

		accessors.push({
			bufferView,
			componentType: COMPONENT_UNSIGNED_INT,
			count: indices.length,
			type: "SCALAR",
		})

		return index
	}

	for (const nodeSpec of scene.nodes) {
		const gltfNode: Record<string, unknown> = { name: nodeSpec.name }

		if (nodeSpec.primitives && nodeSpec.primitives.length) {
			const gltfPrimitives: Record<string, unknown>[] = []

			for (const prim of nodeSpec.primitives) {
				if (!prim.indices.length || !prim.positions.length) continue

				const attributes: Record<string, number> = {
					POSITION: pushFloatAccessor(prim.positions, "VEC3", true),
					NORMAL: pushFloatAccessor(prim.normals, "VEC3"),
				}

				if (prim.texcoords && prim.texcoords.length) {
					attributes.TEXCOORD_0 = pushFloatAccessor(prim.texcoords, "VEC2")
				}

				if (prim.colors && prim.colors.length) {
					attributes.COLOR_0 = pushFloatAccessor(prim.colors, "VEC4")
				}

				for (const custom of prim.customAttributes ?? []) {
					attributes[custom.name] = pushFloatAccessor(custom.values, custom.type)
				}

				gltfPrimitives.push({
					attributes,
					indices: pushIndexAccessor(prim.indices),
					material: prim.materialIndex,
				})
			}

			if (gltfPrimitives.length) {
				const meshIndex = meshes.length
				meshes.push({ name: nodeSpec.name, primitives: gltfPrimitives })
				gltfNode.mesh = meshIndex
			}
		}

		if (nodeSpec.camera) {
			const camIndex = cameras.length

			cameras.push({
				name: nodeSpec.camera.name,
				type: "perspective",
				perspective: {
					aspectRatio: nodeSpec.camera.aspectRatio,
					yfov: nodeSpec.camera.yfovRad,
					znear: nodeSpec.camera.znear,
					zfar: nodeSpec.camera.zfar,
				},
			})

			gltfNode.camera = camIndex
		}

		nodes.push({
			...gltfNode,
			...(nodeSpec.translation ? { translation: [...nodeSpec.translation] } : {}),
			...(nodeSpec.rotation ? { rotation: [...nodeSpec.rotation] } : {}),
			...(nodeSpec.scale ? { scale: [...nodeSpec.scale] } : {}),
			...(nodeSpec.extras ? { extras: nodeSpec.extras } : {}),
		})
	}

	const materials = scene.materials.map((mat) => ({
		name: mat.name,
		pbrMetallicRoughness: {
			baseColorFactor: [...mat.baseColorFactor],
			roughnessFactor: mat.roughnessFactor ?? 0.85,
			metallicFactor: mat.metallicFactor ?? 0,
		},
		...(mat.emissiveFactor ? { emissiveFactor: [...mat.emissiveFactor] } : {}),
		doubleSided: mat.doubleSided ?? false,
	}))

	// Pad binary payload to 4-byte boundary.
	const binPad = (4 - (bin.byteLength % 4)) % 4

	if (binPad > 0) {
		bin.chunks.push(new Uint8Array(binPad))
		bin.byteLength += binPad
	}

	const document: Record<string, unknown> = {
		asset: {
			version: "2.0",
			generator: scene.generator ?? "mailwoman-earth-scene-export",
		},
		scene: 0,
		scenes: [{ name: "MailwomanScene", nodes: nodes.map((_, idx) => idx) }],
		nodes,
		materials,
		...(meshes.length ? { meshes } : {}),
		...(cameras.length ? { cameras } : {}),
		...(bufferViews.length ? { bufferViews } : {}),
		...(accessors.length ? { accessors } : {}),
		...(bin.byteLength > 0 ? { buffers: [{ byteLength: bin.byteLength }] } : {}),
		...(scene.extras ? { extras: scene.extras } : {}),
	}

	const jsonRaw = new TextEncoder().encode(stringifyJSON(document))
	const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4
	const jsonLength = jsonRaw.byteLength + jsonPad
	const hasBin = bin.byteLength > 0

	const totalLength =
		HEADER_BYTES + CHUNK_HEADER_BYTES + jsonLength + (hasBin ? CHUNK_HEADER_BYTES + bin.byteLength : 0)

	const output = new Uint8Array(totalLength)
	const view = new DataView(output.buffer)

	view.setUint32(0, GLB_MAGIC, true)
	view.setUint32(4, GLB_VERSION, true)
	view.setUint32(8, totalLength, true)

	let offset = HEADER_BYTES
	view.setUint32(offset, jsonLength, true)
	view.setUint32(offset + 4, CHUNK_JSON, true)
	offset += CHUNK_HEADER_BYTES
	output.set(jsonRaw, offset)
	offset += jsonRaw.byteLength

	for (let i = 0; i < jsonPad; i++) {
		output[offset++] = 0x20
	}

	if (hasBin) {
		view.setUint32(offset, bin.byteLength, true)
		view.setUint32(offset + 4, CHUNK_BIN, true)
		offset += CHUNK_HEADER_BYTES

		for (const chunk of bin.chunks) {
			output.set(chunk, offset)
			offset += chunk.byteLength
		}
	}

	return output
}
