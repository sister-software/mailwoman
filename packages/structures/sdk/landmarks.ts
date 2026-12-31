// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Converts a published landmark glTF into the single-mesh form Earth draws.
 *
 *   The map draws a landmark in one color with flat shading, like its buildings,
 *   so the conversion keeps only triangle positions.
 *   It applies every node transform, merges all triangle primitives into one, joins vertices
 *   with equal positions, and drops normals, texture coordinates, materials and images.
 *
 *   The result is scaled uniformly to the landmark's height, with the center of its
 *   horizontal extent at the origin and its lowest point at zero.
 *   Its axes stay glTF's: x east, y up, and z south before the landmark's yaw.
 */

import {
	GLTFComponentType,
	padded,
	readAccessor,
	readGLB,
	readGLTFPrimitiveColors,
	writeGLB,
	type GLTFDocument,
} from "#glb"

const TRIANGLES = 4
const ARRAY_BUFFER = 34_962
const ELEMENT_ARRAY_BUFFER = 34_963

type Matrix = number[]

const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/**
 * The rows and columns of a glTF node matrix.
 */
const MATRIX_ORDER = 4

/**
 * The product `a · b` of two column-major 4×4 matrices.
 */
function multiply(a: Matrix, b: Matrix): Matrix {
	const out = Array.from({ length: MATRIX_ORDER * MATRIX_ORDER }, () => 0)

	for (let column = 0; column < MATRIX_ORDER; column++) {
		for (let row = 0; row < MATRIX_ORDER; row++) {
			for (let k = 0; k < MATRIX_ORDER; k++) {
				out[column * MATRIX_ORDER + row]! += a[k * MATRIX_ORDER + row]! * b[column * MATRIX_ORDER + k]!
			}
		}
	}

	return out
}

interface GLTFNode {
	mesh?: number
	children?: number[]
	matrix?: number[]
	translation?: [number, number, number]
	rotation?: [number, number, number, number]
	scale?: [number, number, number]
}

/**
 * A node's local matrix, from its `matrix` or from translation, rotation and scale.
 */
function localMatrix(node: GLTFNode): Matrix {
	if (node.matrix) return node.matrix

	const [tx, ty, tz] = node.translation ?? [0, 0, 0]
	const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1]
	const [sx, sy, sz] = node.scale ?? [1, 1, 1]

	return [
		(1 - 2 * (y * y + z * z)) * sx,
		2 * (x * y + z * w) * sx,
		2 * (x * z - y * w) * sx,
		0,
		2 * (x * y - z * w) * sy,
		(1 - 2 * (x * x + z * z)) * sy,
		2 * (y * z + x * w) * sy,
		0,
		2 * (x * z + y * w) * sz,
		2 * (y * z - x * w) * sz,
		(1 - 2 * (x * x + y * y)) * sz,
		0,
		tx,
		ty,
		tz,
		1,
	]
}

/**
 * The converted model and what the conversion read and wrote.
 */
export interface LandmarkModelConversion {
	glb: Uint8Array
	sourcePrimitives: number
	sourceVertices: number
	vertices: number
	triangles: number
	/**
	 * The source's height before scaling, in its own units.
	 */
	sourceHeight: number
	/**
	 * The converted extent in meters: `[x, y, z]` minimum and maximum.
	 */
	min: [number, number, number]
	max: [number, number, number]
}

/**
 * Conversion options for GLB v1 (legacy monochrome bbox-centered) and v2 (multi-material).
 */
export interface ConvertLandmarkOptions {
	/**
	 * Keep coordinates relative to `[0, 0, 0]` instead of recentering and shifting `minY`.
	 */
	readonly preserveOrigin?: boolean
	/**
	 * Keep authoring metric scale (`1.0`) instead of scaling uniformly to `height`.
	 */
	readonly preserveScale?: boolean
	/**
	 * Preserve vertex normals and per-primitive colors in one compact GLB v2 primitive.
	 */
	readonly preserveMaterials?: boolean
}

const COLOR_BYTE_MAX = 255
const RGBA_CHANNELS = 4
const NORMAL_EPSILON = 1e-6

function transformNormal(world: Matrix, nx: number, ny: number, nz: number): [number, number, number] {
	// Cofactor matrix of the upper-left 3x3 handles non-uniform scale without skewing normals.
	const a00 = world[0]!
	const a10 = world[1]!
	const a20 = world[2]!
	const a01 = world[4]!
	const a11 = world[5]!
	const a21 = world[6]!
	const a02 = world[8]!
	const a12 = world[9]!
	const a22 = world[10]!

	const c00 = a11 * a22 - a21 * a12
	const c10 = a21 * a02 - a01 * a22
	const c20 = a01 * a12 - a11 * a02
	const c01 = a20 * a12 - a10 * a22
	const c11 = a00 * a22 - a20 * a02
	const c21 = a10 * a02 - a00 * a12
	const c02 = a10 * a21 - a20 * a11
	const c12 = a20 * a01 - a00 * a21
	const c22 = a00 * a11 - a10 * a01

	const tx = c00 * nx + c01 * ny + c02 * nz
	const ty = c10 * nx + c11 * ny + c12 * nz
	const tz = c20 * nx + c21 * ny + c22 * nz
	const len = Math.hypot(tx, ty, tz)

	return len > NORMAL_EPSILON ? [tx / len, ty / len, tz / len] : [0, 1, 0]
}

/**
 * Converts a binary glTF into a v1 single-color mesh or a v2 multi-material mesh with normals.
 *
 * @throws When the model holds a primitive other than a triangle list.
 * The conversion would otherwise leave that part of the model undrawn.
 */
export function convertLandmarkModel(
	glb: Uint8Array,
	height: number,
	options: ConvertLandmarkOptions = {}
): LandmarkModelConversion {
	const preserveMaterials = options.preserveMaterials ?? false
	const preserveOrigin = options.preserveOrigin ?? false
	const preserveScale = options.preserveScale ?? false
	const { document, binary } = readGLB(glb)
	const nodes = (document.nodes ?? []) as GLTFNode[]
	const scene = document.scenes?.[document.scene ?? 0]
	const positions: number[] = []
	const normals: number[] = []
	const colors: number[] = []
	const indices: number[] = []
	const vertexIndex = new Map<string, number>()
	let sourcePrimitives = 0
	let sourceVertices = 0

	const visit = (nodeIndex: number, parent: Matrix) => {
		const node = nodes[nodeIndex]!
		const world = multiply(parent, localMatrix(node))

		if (node.mesh != null) {
			for (const primitive of document.meshes![node.mesh]!.primitives) {
				if ((primitive.mode ?? TRIANGLES) !== TRIANGLES) {
					throw new Error(`mesh ${node.mesh} has a primitive of mode ${primitive.mode}`)
				}

				const source = readAccessor(document, binary, primitive.attributes["POSITION"]!, 3)
				const count = source.length / 3

				const order =
					primitive.indices == null
						? Array.from({ length: count }, (_, i) => i)
						: readAccessor(document, binary, primitive.indices, 1)

				sourcePrimitives++
				sourceVertices += count

				if (!preserveMaterials) {
					const remap: number[] = []

					for (let i = 0; i < count; i++) {
						const [x, y, z] = [source[i * 3]!, source[i * 3 + 1]!, source[i * 3 + 2]!]
						const point = [0, 1, 2].map((r) => world[r]! * x + world[4 + r]! * y + world[8 + r]! * z + world[12 + r]!)
						const key = point.join(",")
						let index = vertexIndex.get(key)

						if (index == null) {
							index = positions.length / 3
							vertexIndex.set(key, index)
							positions.push(...point)
						}

						remap.push(index)
					}

					for (const index of order) {
						indices.push(remap[index]!)
					}

					continue
				}

				const sourceNorms =
					primitive.attributes["NORMAL"] != null
						? readAccessor(document, binary, primitive.attributes["NORMAL"]!, 3)
						: null

				const primColors =
					readGLTFPrimitiveColors(document, binary, primitive, count) ??
					new Uint8Array(count * RGBA_CHANNELS).fill(COLOR_BYTE_MAX)

				const transformedPos = new Float64Array(count * 3)

				for (let i = 0; i < count; i++) {
					const [x, y, z] = [source[i * 3]!, source[i * 3 + 1]!, source[i * 3 + 2]!]
					transformedPos[i * 3] = world[0]! * x + world[4]! * y + world[8]! * z + world[12]!
					transformedPos[i * 3 + 1] = world[1]! * x + world[5]! * y + world[9]! * z + world[13]!
					transformedPos[i * 3 + 2] = world[2]! * x + world[6]! * y + world[10]! * z + world[14]!
				}

				const addVertex = (
					pos: readonly [number, number, number],
					norm: readonly [number, number, number],
					rgba: readonly [number, number, number, number]
				): number => {
					const [px, py, pz] = pos
					const [nx, ny, nz] = norm
					const [r, g, b, a] = rgba
					const key = `${px.toFixed(5)},${py.toFixed(5)},${pz.toFixed(5)},${nx.toFixed(4)},${ny.toFixed(4)},${nz.toFixed(4)},${r},${g},${b},${a}`
					let idx = vertexIndex.get(key)

					if (idx == null) {
						idx = positions.length / 3
						vertexIndex.set(key, idx)
						positions.push(px, py, pz)
						normals.push(nx, ny, nz)
						colors.push(r, g, b, a)
					}

					return idx
				}

				for (let t = 0; t + 2 < order.length; t += 3) {
					const i0 = order[t]!
					const i1 = order[t + 1]!
					const i2 = order[t + 2]!
					const ax = transformedPos[i0 * 3]!
					const ay = transformedPos[i0 * 3 + 1]!
					const az = transformedPos[i0 * 3 + 2]!
					const bx = transformedPos[i1 * 3]!
					const by = transformedPos[i1 * 3 + 1]!
					const bz = transformedPos[i1 * 3 + 2]!
					const cx = transformedPos[i2 * 3]!
					const cy = transformedPos[i2 * 3 + 1]!
					const cz = transformedPos[i2 * 3 + 2]!

					let faceNorm: [number, number, number] = [0, 1, 0]

					if (!sourceNorms) {
						const ux = bx - ax
						const uy = by - ay
						const uz = bz - az
						const vx = cx - ax
						const vy = cy - ay
						const vz = cz - az
						const fx = uy * vz - uz * vy
						const fy = uz * vx - ux * vz
						const fz = ux * vy - uy * vx
						const fLen = Math.hypot(fx, fy, fz)

						if (fLen > NORMAL_EPSILON) {
							faceNorm = [fx / fLen, fy / fLen, fz / fLen]
						}
					}

					const verts = [
						[i0, ax, ay, az],
						[i1, bx, by, bz],
						[i2, cx, cy, cz],
					] as const

					for (const [vi, px, py, pz] of verts) {
						const norm = sourceNorms
							? transformNormal(world, sourceNorms[vi * 3]!, sourceNorms[vi * 3 + 1]!, sourceNorms[vi * 3 + 2]!)
							: faceNorm

						indices.push(
							addVertex([px, py, pz], norm, [
								primColors[vi * 4]!,
								primColors[vi * 4 + 1]!,
								primColors[vi * 4 + 2]!,
								primColors[vi * 4 + 3]!,
							])
						)
					}
				}
			}
		}

		for (const child of node.children ?? []) {
			visit(child, world)
		}
	}

	for (const root of scene?.nodes ?? nodes.map((_, i) => i)) {
		visit(root, IDENTITY)
	}

	if (!indices.length) throw new Error("the model holds no triangles")

	const min = [Infinity, Infinity, Infinity]
	const max = [-Infinity, -Infinity, -Infinity]

	for (let i = 0; i < positions.length; i++) {
		min[i % 3] = Math.min(min[i % 3]!, positions[i]!)
		max[i % 3] = Math.max(max[i % 3]!, positions[i]!)
	}

	const sourceHeight = max[1]! - min[1]!
	const scale = preserveScale ? 1 : height / sourceHeight
	const origin = preserveOrigin ? [0, 0, 0] : [(min[0]! + max[0]!) / 2, min[1]!, (min[2]! + max[2]!) / 2]
	const meters = new Float32Array(positions.length)

	for (let i = 0; i < positions.length; i++) {
		meters[i] = (positions[i]! - origin[i % 3]!) * scale
	}

	const scaledMin = [0, 1, 2].map((axis) => (min[axis]! - origin[axis]!) * scale) as [number, number, number]
	const scaledMax = [0, 1, 2].map((axis) => (max[axis]! - origin[axis]!) * scale) as [number, number, number]
	const indexArray = Uint32Array.from(indices)

	if (!preserveMaterials) {
		const out = new Uint8Array(meters.byteLength + indexArray.byteLength)
		out.set(new Uint8Array(meters.buffer), 0)
		out.set(new Uint8Array(indexArray.buffer), meters.byteLength)

		const converted: GLTFDocument = {
			asset: { version: "2.0", generator: "@mailwoman/structures landmark converter" },
			scene: 0,
			scenes: [{ nodes: [0] }],
			nodes: [{ mesh: 0 }],
			meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: TRIANGLES }] }],
			buffers: [{ byteLength: out.byteLength }],
			bufferViews: [
				{ buffer: 0, byteOffset: 0, byteLength: meters.byteLength, target: ARRAY_BUFFER },
				{ buffer: 0, byteOffset: meters.byteLength, byteLength: indexArray.byteLength, target: ELEMENT_ARRAY_BUFFER },
			],
			accessors: [
				{
					bufferView: 0,
					componentType: GLTFComponentType.Float,
					count: meters.length / 3,
					type: "VEC3",
					min: scaledMin,
					max: scaledMax,
				},
				{ bufferView: 1, componentType: GLTFComponentType.UnsignedInt, count: indexArray.length, type: "SCALAR" },
			],
		}

		return {
			glb: writeGLB(converted, out),
			sourcePrimitives,
			sourceVertices,
			vertices: meters.length / 3,
			triangles: indexArray.length / 3,
			sourceHeight,
			min: scaledMin,
			max: scaledMax,
		}
	}

	const normalArray = Float32Array.from(normals)
	const colorArray = Uint8Array.from(colors)
	const posOffset = 0
	const normOffset = padded(meters.byteLength)
	const colorOffset = padded(normOffset + normalArray.byteLength)
	const idxOffset = padded(colorOffset + colorArray.byteLength)
	const out = new Uint8Array(idxOffset + indexArray.byteLength)

	out.set(new Uint8Array(meters.buffer), posOffset)
	out.set(new Uint8Array(normalArray.buffer), normOffset)
	out.set(colorArray, colorOffset)
	out.set(new Uint8Array(indexArray.buffer), idxOffset)

	const converted: GLTFDocument = {
		asset: { version: "2.0", generator: "@mailwoman/structures landmark converter v2" },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [
			{
				primitives: [
					{
						attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
						indices: 3,
						mode: TRIANGLES,
					},
				],
			},
		],
		buffers: [{ byteLength: out.byteLength }],
		bufferViews: [
			{ buffer: 0, byteOffset: posOffset, byteLength: meters.byteLength, target: ARRAY_BUFFER },
			{ buffer: 0, byteOffset: normOffset, byteLength: normalArray.byteLength, target: ARRAY_BUFFER },
			{ buffer: 0, byteOffset: colorOffset, byteLength: colorArray.byteLength, target: ARRAY_BUFFER },
			{ buffer: 0, byteOffset: idxOffset, byteLength: indexArray.byteLength, target: ELEMENT_ARRAY_BUFFER },
		],
		accessors: [
			{
				bufferView: 0,
				componentType: GLTFComponentType.Float,
				count: meters.length / 3,
				type: "VEC3",
				min: scaledMin,
				max: scaledMax,
			},
			{
				bufferView: 1,
				componentType: GLTFComponentType.Float,
				count: normalArray.length / 3,
				type: "VEC3",
			},
			{
				bufferView: 2,
				componentType: GLTFComponentType.UnsignedByte,
				normalized: true,
				count: colorArray.length / 4,
				type: "VEC4",
			},
			{
				bufferView: 3,
				componentType: GLTFComponentType.UnsignedInt,
				count: indexArray.length,
				type: "SCALAR",
			},
		],
	}

	return {
		glb: writeGLB(converted, out),
		sourcePrimitives,
		sourceVertices,
		vertices: meters.length / 3,
		triangles: indexArray.length / 3,
		sourceHeight,
		min: scaledMin,
		max: scaledMax,
	}
}
