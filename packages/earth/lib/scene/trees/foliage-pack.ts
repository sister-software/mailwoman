// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compact `MWF1` binary codec for Mailwoman Earth's 24 designer-authored foliage meshes.
 *
 * Each archetype stores quantized unit-space geometry (`z ∈ [0, 1]`, horizontal extent `1`).
 * The decoder expands each mesh into 40-byte shader vertices and prepends a contact shadow fan.
 */

import { TreePalette } from "@mailwoman/cartographer/base/trees"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"
import foliageManifest from "@mailwoman/structures/data/foliage.json" with { type: "json" }

/**
 * Stable index for each of the 24 foliage archetypes in `MWF1` pack order.
 */
export const FoliageArchetypeID = {
	Bamboo: 0,
	Cypress: 1,
	DrylandEvergreen: 2,
	FanPalm: 3,
	FeatherPalm: 4,
	Fern: 5,
	HeathMat: 6,
	Larch: 7,
	Mangrove: 8,
	OpenEucalypt: 9,
	OpenPine: 10,
	RainforestEmergent: 11,
	ReedClump: 12,
	RoundedBroadleaf: 13,
	RoundedShrub: 14,
	SavannahUmbrella: 15,
	ShortTussock: 16,
	Spruce: 17,
	TallBunchgrass: 18,
	ThornScrub: 19,
	TropicalBroadleaf: 20,
	UprightDeciduous: 21,
	VaseBroadleaf: 22,
	WeepingBroadleaf: 23,
} as const

export type FoliageArchetypeID = (typeof FoliageArchetypeID)[keyof typeof FoliageArchetypeID]

/**
 * Canonical slug for each archetype in {@link FoliageArchetypeID} index order.
 */
export const FOLIAGE_ARCHETYPE_SLUGS: readonly string[] = [
	"bamboo",
	"cypress",
	"dryland-evergreen",
	"fan-palm",
	"feather-palm",
	"fern",
	"heath-mat",
	"larch",
	"mangrove",
	"open-eucalypt",
	"open-pine",
	"rainforest-emergent",
	"reed-clump",
	"rounded-broadleaf",
	"rounded-shrub",
	"savannah-umbrella",
	"short-tussock",
	"spruce",
	"tall-bunchgrass",
	"thorn-scrub",
	"tropical-broadleaf",
	"upright-deciduous",
	"vase-broadleaf",
	"weeping-broadleaf",
]

/**
 * Number of designer foliage archetypes encoded in `MWF1`.
 */
export const FOLIAGE_ARCHETYPE_COUNT = 24

/**
 * Content-addressed R2 object path for the active `MWF1` foliage pack served by the tile Worker.
 */
const FOLIAGE_PACK_PATH = foliageManifest.path

/**
 * Resolves the active content-addressed `MWF1` foliage pack URL against `tileWorkerURL`.
 */
export function resolveFoliagePackURL(tileWorkerURL: URL): string {
	return new URL(FOLIAGE_PACK_PATH, tileWorkerURL).href
}

/**
 * Packed material codes written by `mailwoman/ffs` (`tools/foliage.run.ts`) and expanded at decode time.
 */
export const FoliageMaterialCode = {
	TrunkBrown: 0,
	TrunkBeige: 1,
	FoliagePalette: 2,
	FoliageBeigeAccent: 3,
	FoliageVioletAccent: 4,
	FoliageWarmPalette: 5,
} as const

export type FoliageMaterialCode = (typeof FoliageMaterialCode)[keyof typeof FoliageMaterialCode]

/**
 * Indexed geometry for one foliage archetype ready for WebGL2 buffer upload.
 *
 * `vertices` holds interleaved `[px, py, pz, nx, ny, nz, r, g, b, mask]` floats (40 bytes per vertex).
 */
export interface FoliageMeshGeometry {
	readonly vertices: Float32Array
	readonly indices: Uint16Array
	readonly triangleCount: number
	readonly shadowIndexCount: number
	readonly bodyIndexOffset: number
	readonly bodyIndexCount: number
}

/**
 * Decoded archetype mesh and physical proportion metadata from an `MWF1` pack.
 */
export interface DecodedFoliageArchetype {
	readonly id: FoliageArchetypeID
	readonly slug: string
	readonly geometry: FoliageMeshGeometry
	readonly naturalAspect: number
	readonly shadowRadius: number
	readonly hasTrunk: boolean
}

/**
 * Unpacked per-vertex payload accepted by {@link encodeFoliagePack}.
 */
export interface FoliagePackVertex {
	readonly px: number
	readonly py: number
	readonly pz: number
	readonly nx: number
	readonly ny: number
	readonly nz: number
	readonly material: FoliageMaterialCode
	readonly ao: number
}

/**
 * Unpacked archetype payload accepted by {@link encodeFoliagePack}.
 */
export interface FoliagePackModelInput {
	readonly id: FoliageArchetypeID
	readonly vertices: readonly FoliagePackVertex[]
	readonly indices: readonly number[]
	readonly naturalAspect: number
	readonly shadowRadius: number
	readonly hasTrunk: boolean
}

/**
 * Interleaved float count per uploaded foliage vertex: position (3), normal (3), color + mask (4).
 */
export const FOLIAGE_VERTEX_FLOATS = 10

/**
 * Byte stride per uploaded foliage vertex.
 */
export const FOLIAGE_VERTEX_STRIDE = FOLIAGE_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT

/**
 * Four-byte little-endian magic `"MWF1"`.
 */
const PACK_MAGIC = 0x31_46_57_4d
const PACK_VERSION = 1
const HEADER_BYTES = 8
const DIR_ENTRY_BYTES = 20
const PACKED_VERTEX_BYTES = 12
const POSITION_QUANT_SCALE = 20_000
const NORMAL_QUANT_SCALE = 127
const AO_MIN = 0.6
const AO_SPAN = 0.5
const SHADOW_SEGMENTS = 8
const SHADOW_MIN_RADIUS = 0.05
const SHADOW_TREE_OPACITY = 0.19
const SHADOW_GROUNDCOVER_OPACITY = 0.11

const TRUNK_BROWN_RGB = hexToLinearRGB(TreePalette.trunk)
const TRUNK_BEIGE_RGB = hexToLinearRGB("#cfc4ad")
const FOLIAGE_BEIGE_RGB = hexToLinearRGB("#d6c79c")
const FOLIAGE_VIOLET_RGB = hexToLinearRGB("#b488c4")
const SHADOW_RGB = hexToLinearRGB("#4a5c3c")

function clampInt(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, Math.round(value)))
}

function appendGroundShadow(
	vertices: Float32Array,
	indices: Uint16Array,
	radius: number,
	opacity: number
): { readonly vertexCount: number; readonly indexCount: number } {
	if (radius < SHADOW_MIN_RADIUS) {
		return { vertexCount: 0, indexCount: 0 }
	}

	// Center the shadow disk at (0, 0); TREE_VERTEX_SHADER offsets it dynamically along `u_shadow_dir`.
	vertices[0] = 0
	vertices[1] = 0
	vertices[2] = 0
	vertices[3] = 0
	vertices[4] = 0
	vertices[5] = 1
	vertices[6] = SHADOW_RGB[0]
	vertices[7] = SHADOW_RGB[1]
	vertices[8] = SHADOW_RGB[2]
	vertices[9] = 2 + opacity

	for (let i = 0; i < SHADOW_SEGMENTS; i++) {
		const theta = (i / SHADOW_SEGMENTS) * Math.PI * 2
		const base = (i + 1) * FOLIAGE_VERTEX_FLOATS
		vertices[base] = Math.cos(theta) * radius
		vertices[base + 1] = Math.sin(theta) * radius
		vertices[base + 2] = 0
		vertices[base + 3] = 0
		vertices[base + 4] = 0
		vertices[base + 5] = 1
		vertices[base + 6] = SHADOW_RGB[0]
		vertices[base + 7] = SHADOW_RGB[1]
		vertices[base + 8] = SHADOW_RGB[2]
		vertices[base + 9] = 2
	}

	for (let i = 0; i < SHADOW_SEGMENTS; i++) {
		const next = (i + 1) % SHADOW_SEGMENTS
		const base = i * 3
		indices[base] = 0
		indices[base + 1] = 1 + i
		indices[base + 2] = 1 + next
	}

	return { vertexCount: SHADOW_SEGMENTS + 1, indexCount: SHADOW_SEGMENTS * 3 }
}

/**
 * Encodes all 24 normalized foliage models into a compact `MWF1` binary pack.
 */
export function encodeFoliagePack(models: readonly FoliagePackModelInput[]): Uint8Array {
	if (models.length !== FOLIAGE_ARCHETYPE_COUNT) {
		throw new Error(`MWF1 expects ${FOLIAGE_ARCHETYPE_COUNT} archetypes, received ${models.length}`)
	}

	const dirBytes = HEADER_BYTES + models.length * DIR_ENTRY_BYTES
	let payloadBytes = 0

	for (const model of models) {
		const modelBytes = model.vertices.length * PACKED_VERTEX_BYTES + model.indices.length * 2
		// Keep every model payload 4-byte aligned.
		payloadBytes += (modelBytes + 3) & ~3
	}

	const out = new Uint8Array(dirBytes + payloadBytes)
	const view = new DataView(out.buffer)
	view.setUint32(0, PACK_MAGIC, true)
	view.setUint16(4, PACK_VERSION, true)
	view.setUint16(6, models.length, true)

	let dataOffset = dirBytes

	for (let m = 0; m < models.length; m++) {
		const model = models[m]!
		const entryOffset = HEADER_BYTES + m * DIR_ENTRY_BYTES
		view.setUint16(entryOffset, model.vertices.length, true)
		view.setUint16(entryOffset + 2, model.indices.length, true)
		view.setFloat32(entryOffset + 4, model.naturalAspect, true)
		view.setFloat32(entryOffset + 8, model.shadowRadius, true)
		view.setUint8(entryOffset + 12, model.hasTrunk ? 1 : 0)
		view.setUint8(entryOffset + 13, 0)
		view.setUint16(entryOffset + 14, 0, true)
		view.setUint32(entryOffset + 16, dataOffset, true)

		let cursor = dataOffset

		for (const v of model.vertices) {
			view.setInt16(cursor, clampInt(v.px * POSITION_QUANT_SCALE, -32_767, 32_767), true)
			view.setInt16(cursor + 2, clampInt(v.py * POSITION_QUANT_SCALE, -32_767, 32_767), true)
			view.setInt16(cursor + 4, clampInt(v.pz * POSITION_QUANT_SCALE, -32_767, 32_767), true)
			view.setInt8(cursor + 6, clampInt(v.nx * NORMAL_QUANT_SCALE, -127, 127))
			view.setInt8(cursor + 7, clampInt(v.ny * NORMAL_QUANT_SCALE, -127, 127))
			view.setInt8(cursor + 8, clampInt(v.nz * NORMAL_QUANT_SCALE, -127, 127))
			view.setUint8(cursor + 9, v.material)
			view.setUint8(cursor + 10, clampInt(((v.ao - AO_MIN) / AO_SPAN) * 255, 0, 255))
			view.setUint8(cursor + 11, 0)
			cursor += PACKED_VERTEX_BYTES
		}

		for (const index of model.indices) {
			view.setUint16(cursor, index, true)
			cursor += 2
		}

		dataOffset = (cursor + 3) & ~3
	}

	return out
}

/**
 * Expands one normalized {@link FoliagePackModelInput} into interleaved GPU vertex
 * and index buffers with a centered ground contact shadow disk prepended.
 */
export function expandFoliageModelToGeometry(model: FoliagePackModelInput): FoliageMeshGeometry {
	const bodyVertexCount = model.vertices.length
	const bodyIndexCount = model.indices.length
	const hasShadow = model.shadowRadius >= SHADOW_MIN_RADIUS
	const shadowVertexCount = hasShadow ? SHADOW_SEGMENTS + 1 : 0
	const shadowIndexCount = hasShadow ? SHADOW_SEGMENTS * 3 : 0
	const vertices = new Float32Array((shadowVertexCount + bodyVertexCount) * FOLIAGE_VERTEX_FLOATS)
	const indices = new Uint16Array(shadowIndexCount + bodyIndexCount)

	if (hasShadow) {
		appendGroundShadow(
			vertices,
			indices,
			model.shadowRadius,
			model.hasTrunk ? SHADOW_TREE_OPACITY : SHADOW_GROUNDCOVER_OPACITY
		)
	}

	for (let v = 0; v < bodyVertexCount; v++) {
		const vert = model.vertices[v]!
		const nLen = Math.hypot(vert.nx, vert.ny, vert.nz) || 1
		const ao = vert.ao
		let r: number
		let g: number
		let b: number
		let mask: number

		if (vert.material === FoliageMaterialCode.TrunkBrown) {
			r = TRUNK_BROWN_RGB[0] * ao
			g = TRUNK_BROWN_RGB[1] * ao
			b = TRUNK_BROWN_RGB[2] * ao
			mask = 0
		} else if (vert.material === FoliageMaterialCode.TrunkBeige) {
			r = TRUNK_BEIGE_RGB[0] * ao
			g = TRUNK_BEIGE_RGB[1] * ao
			b = TRUNK_BEIGE_RGB[2] * ao
			mask = 0
		} else if (vert.material === FoliageMaterialCode.FoliageBeigeAccent) {
			r = FOLIAGE_BEIGE_RGB[0] * ao
			g = FOLIAGE_BEIGE_RGB[1] * ao
			b = FOLIAGE_BEIGE_RGB[2] * ao
			mask = 0.6
		} else if (vert.material === FoliageMaterialCode.FoliageVioletAccent) {
			r = FOLIAGE_VIOLET_RGB[0] * ao
			g = FOLIAGE_VIOLET_RGB[1] * ao
			b = FOLIAGE_VIOLET_RGB[2] * ao
			mask = 0.6
		} else if (vert.material === FoliageMaterialCode.FoliageWarmPalette) {
			r = ao * 1.05
			g = ao * 1.01
			b = ao * 0.9
			mask = 1
		} else {
			r = ao
			g = ao
			b = ao
			mask = 1
		}

		const outBase = (shadowVertexCount + v) * FOLIAGE_VERTEX_FLOATS
		vertices[outBase] = vert.px
		vertices[outBase + 1] = vert.py
		vertices[outBase + 2] = vert.pz
		vertices[outBase + 3] = vert.nx / nLen
		vertices[outBase + 4] = vert.ny / nLen
		vertices[outBase + 5] = vert.nz / nLen
		vertices[outBase + 6] = r
		vertices[outBase + 7] = g
		vertices[outBase + 8] = b
		vertices[outBase + 9] = mask
	}

	for (let i = 0; i < bodyIndexCount; i++) {
		indices[shadowIndexCount + i] = shadowVertexCount + model.indices[i]!
	}

	return {
		vertices,
		indices,
		triangleCount: (shadowIndexCount + bodyIndexCount) / 3,
		shadowIndexCount,
		bodyIndexOffset: shadowIndexCount,
		bodyIndexCount,
	}
}

/**
 * Decodes an `MWF1` binary pack into 24 GPU-ready {@link DecodedFoliageArchetype} entries.
 */
export function decodeFoliagePack(input: ArrayBuffer | Uint8Array): readonly DecodedFoliageArchetype[] {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)

	if (bytes.byteLength < HEADER_BYTES) {
		throw new Error("MWF1 pack is truncated")
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const magic = view.getUint32(0, true)

	if (magic !== PACK_MAGIC) {
		throw new Error(`Unexpected foliage pack magic 0x${magic.toString(16)}`)
	}

	const version = view.getUint16(4, true)

	if (version !== PACK_VERSION) {
		throw new Error(`Unsupported MWF1 version ${version}`)
	}

	const modelCount = view.getUint16(6, true)

	if (modelCount !== FOLIAGE_ARCHETYPE_COUNT) {
		throw new Error(`Expected ${FOLIAGE_ARCHETYPE_COUNT} foliage archetypes, found ${modelCount}`)
	}

	const decoded: DecodedFoliageArchetype[] = []

	for (let m = 0; m < modelCount; m++) {
		const entryOffset = HEADER_BYTES + m * DIR_ENTRY_BYTES
		const bodyVertexCount = view.getUint16(entryOffset, true)
		const bodyIndexCount = view.getUint16(entryOffset + 2, true)
		const naturalAspect = view.getFloat32(entryOffset + 4, true)
		const shadowRadius = view.getFloat32(entryOffset + 8, true)
		const hasTrunk = view.getUint8(entryOffset + 12) !== 0
		const dataOffset = view.getUint32(entryOffset + 16, true)

		const hasShadow = shadowRadius >= SHADOW_MIN_RADIUS
		const shadowVertexCount = hasShadow ? SHADOW_SEGMENTS + 1 : 0
		const shadowIndexCount = hasShadow ? SHADOW_SEGMENTS * 3 : 0
		const vertices = new Float32Array((shadowVertexCount + bodyVertexCount) * FOLIAGE_VERTEX_FLOATS)
		const indices = new Uint16Array(shadowIndexCount + bodyIndexCount)

		if (hasShadow) {
			appendGroundShadow(vertices, indices, shadowRadius, hasTrunk ? SHADOW_TREE_OPACITY : SHADOW_GROUNDCOVER_OPACITY)
		}

		let cursor = dataOffset

		for (let v = 0; v < bodyVertexCount; v++) {
			const px = view.getInt16(cursor, true) / POSITION_QUANT_SCALE
			const py = view.getInt16(cursor + 2, true) / POSITION_QUANT_SCALE
			const pz = view.getInt16(cursor + 4, true) / POSITION_QUANT_SCALE
			const rnx = view.getInt8(cursor + 6) / NORMAL_QUANT_SCALE
			const rny = view.getInt8(cursor + 7) / NORMAL_QUANT_SCALE
			const rnz = view.getInt8(cursor + 8) / NORMAL_QUANT_SCALE
			const nLen = Math.hypot(rnx, rny, rnz) || 1
			const material = view.getUint8(cursor + 9) as FoliageMaterialCode
			const ao = AO_MIN + (view.getUint8(cursor + 10) / 255) * AO_SPAN
			cursor += PACKED_VERTEX_BYTES

			let r: number
			let g: number
			let b: number
			let mask: number

			if (material === FoliageMaterialCode.TrunkBrown) {
				r = TRUNK_BROWN_RGB[0] * ao
				g = TRUNK_BROWN_RGB[1] * ao
				b = TRUNK_BROWN_RGB[2] * ao
				mask = 0
			} else if (material === FoliageMaterialCode.TrunkBeige) {
				r = TRUNK_BEIGE_RGB[0] * ao
				g = TRUNK_BEIGE_RGB[1] * ao
				b = TRUNK_BEIGE_RGB[2] * ao
				mask = 0
			} else if (material === FoliageMaterialCode.FoliageBeigeAccent) {
				r = FOLIAGE_BEIGE_RGB[0] * ao
				g = FOLIAGE_BEIGE_RGB[1] * ao
				b = FOLIAGE_BEIGE_RGB[2] * ao
				mask = 0.6
			} else if (material === FoliageMaterialCode.FoliageVioletAccent) {
				r = FOLIAGE_VIOLET_RGB[0] * ao
				g = FOLIAGE_VIOLET_RGB[1] * ao
				b = FOLIAGE_VIOLET_RGB[2] * ao
				mask = 0.6
			} else if (material === FoliageMaterialCode.FoliageWarmPalette) {
				r = ao * 1.05
				g = ao * 1.01
				b = ao * 0.9
				mask = 1
			} else {
				r = ao
				g = ao
				b = ao
				mask = 1
			}

			const outBase = (shadowVertexCount + v) * FOLIAGE_VERTEX_FLOATS
			vertices[outBase] = px
			vertices[outBase + 1] = py
			vertices[outBase + 2] = pz
			vertices[outBase + 3] = rnx / nLen
			vertices[outBase + 4] = rny / nLen
			vertices[outBase + 5] = rnz / nLen
			vertices[outBase + 6] = r
			vertices[outBase + 7] = g
			vertices[outBase + 8] = b
			vertices[outBase + 9] = mask
		}

		for (let i = 0; i < bodyIndexCount; i++) {
			indices[shadowIndexCount + i] = shadowVertexCount + view.getUint16(cursor, true)
			cursor += 2
		}

		decoded.push({
			id: m as FoliageArchetypeID,
			slug: FOLIAGE_ARCHETYPE_SLUGS[m]!,
			geometry: {
				vertices,
				indices,
				triangleCount: (shadowIndexCount + bodyIndexCount) / 3,
				shadowIndexCount,
				bodyIndexOffset: shadowIndexCount,
				bodyIndexCount,
			},
			naturalAspect,
			shadowRadius,
			hasTrunk,
		})
	}

	return decoded
}
