// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Procedural multi-archetype tree geometries with paired low- and high-detail meshes.
 *
 *   Every mesh stands in unit tree meters with ground at `z = 0`, apex near `z = 1`,
 *   and crown width near `1`.
 *   Each instance scales horizontally by `crownDiameter` and vertically by `height`.
 *
 *   Vertex colors store baked vertical ambient occlusion in `rgb` and a trunk
 *   (`0`) vs crown (`1`) mask in `a`.
 *   The instanced shader multiplies crown vertices by a botanical foliage palette
 *   while keeping trunks bark brown.
 */

import { TreePalette } from "@mailwoman/cartographer/base/trees"

import { hexRGB } from "../meshes.ts"

/**
 * Indexed flat-shaded geometry for one tree detail tier.
 *
 * `vertices` holds interleaved `[px, py, pz, nx, ny, nz, r, g, b, mask]` floats (40 bytes per vertex).
 */
export interface TreeDetailGeometry {
	readonly vertices: Float32Array
	readonly indices: Uint16Array
	readonly triangleCount: number
}

/**
 * Low- and high-detail meshes for one tree silhouette archetype.
 */
export interface TreeArchetypePair {
	readonly id: TreeArchetypeID
	readonly low: TreeDetailGeometry
	readonly high: TreeDetailGeometry
}

/**
 * Stable index for each procedural tree silhouette archetype drawn by the instanced tree layer.
 */
export const TreeArchetypeID = {
	BroadleafOak: 0,
	BroadleafElm: 1,
	BroadleafSpreading: 2,
	BroadleafMound: 3,
	ConiferSpruce: 4,
	ConiferCypress: 5,
} as const

export type TreeArchetypeID = (typeof TreeArchetypeID)[keyof typeof TreeArchetypeID]

/**
 * Number of distinct tree silhouette archetypes indexed by {@link TreeArchetypeID}.
 */
export const TREE_ARCHETYPE_COUNT = 6

/**
 * Interleaved float count per static tree mesh vertex: position (3), normal (3), color + crown mask (4).
 */
export const TREE_VERTEX_FLOATS = 10

/**
 * Byte stride per static tree mesh vertex.
 */
export const TREE_VERTEX_STRIDE = TREE_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT

type Vec3 = readonly [number, number, number]

/**
 * Six botanical foliage tones derived from {@link TreePalette} for per-tree canopy variety.
 *
 * Entries 0..3 cover broadleaf greens and entries 4..5 cover evergreen conifer greens.
 */
export const TREE_FOLIAGE_PALETTE: ReadonlyArray<Vec3> = [
	hexRGB(TreePalette.crown),
	hexRGB("#7eb85d"),
	hexRGB("#9bc972"),
	hexRGB("#78ab63"),
	hexRGB(TreePalette.needleCrown),
	hexRGB("#5c8f52"),
]

const TRUNK_RGB = hexRGB(TreePalette.trunk)

/**
 * Height-to-crown ratio above which an explicit needle-leaved tree picks the narrow cypress spire.
 *
 * Accounts for `trees.rs` narrowing conifer `crown_diameter` to `0.7` of the default broadleaf width.
 */
const CONIFER_CYPRESS_ASPECT = 2.9

/**
 * Baseline fraction of explicit conifers routed to cypress when aspect ratio
 * is below {@link CONIFER_CYPRESS_ASPECT}.
 */
const CONIFER_CYPRESS_SHARE = 0.3

/**
 * Fraction of evergreens assigned the brighter spruce tone rather than deep hemlock.
 */
const CONIFER_BRIGHT_PALETTE_SHARE = 0.6

/**
 * Minimum height in meters before an untagged woodland canopy tree can mix in evergreen silhouettes.
 * Keeps street trees (default 8 m) strictly broadleaf.
 */
const WOODLAND_EVERGREEN_MIN_HEIGHT = 12

/**
 * Height-to-crown ratio identifying slender woodland canopies that receive a higher evergreen probability.
 */
const WOODLAND_NARROW_ASPECT = 2.05

/**
 * Fraction of tall narrow untagged canopy trees routed to evergreen silhouettes.
 */
const WOODLAND_NARROW_EVERGREEN_SHARE = 0.25

/**
 * Baseline fraction of tall untagged woodland trees routed to evergreen silhouettes.
 */
const WOODLAND_BROAD_EVERGREEN_SHARE = 0.08

/**
 * Aspect threshold separating narrow cypress spires from wider spruces within mixed woodland evergreens.
 */
const WOODLAND_CYPRESS_ASPECT = 2.1

/**
 * Crown diameter in meters above which a broadleaf tree biases toward the wide
 * spreading shade-tree silhouette.
 */
const SPREADING_MIN_CROWN = 7.5

/**
 * Probability that a wide-crowned broadleaf tree selects the spreading silhouette.
 */
const SPREADING_BIAS_SHARE = 0.45

/**
 * Aspect ratio above which a broadleaf tree biases toward the tall vase-shaped elm silhouette.
 */
const ELM_MIN_ASPECT = 1.65

/**
 * Probability that a tall-aspect broadleaf tree selects the vase-shaped elm silhouette.
 */
const ELM_BIAS_SHARE = 0.55

interface LobeSpec {
	readonly cx: number
	readonly cy: number
	readonly cz: number
	readonly rx: number
	readonly rz: number
	readonly sides: number
	readonly rotation?: number
	readonly shade?: number
	readonly twoRings?: boolean
}

class TreeMeshBuilder {
	#vertices: number[] = []
	#indices: number[] = []

	triangle(a: Vec3, b: Vec3, c: Vec3, color: Vec3, crownMask: number): void {
		const ux = b[0] - a[0]
		const uy = b[1] - a[1]
		const uz = b[2] - a[2]
		const vx = c[0] - a[0]
		const vy = c[1] - a[1]
		const vz = c[2] - a[2]
		const nx = uy * vz - uz * vy
		const ny = uz * vx - ux * vz
		const nz = ux * vy - uy * vx
		const len = Math.hypot(nx, ny, nz) || 1
		const inx = nx / len
		const iny = ny / len
		const inz = nz / len
		const base = this.#vertices.length / TREE_VERTEX_FLOATS

		for (const p of [a, b, c]) {
			// Gentle baked vertical ambient occlusion: darker near the ground/crown underside, brighter near the apex.
			const ao = crownMask > 0.5 ? 0.8 + 0.24 * Math.min(Math.max(p[2], 0), 1) : 0.76 + 0.28 * Math.min(p[2] * 2, 1)

			this.#vertices.push(
				p[0],
				p[1],
				p[2],
				inx,
				iny,
				inz,
				Math.min(color[0] * ao, 1.08),
				Math.min(color[1] * ao, 1.08),
				Math.min(color[2] * ao, 1.08),
				crownMask
			)
		}

		this.#indices.push(base, base + 1, base + 2)
	}

	quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, color: Vec3, crownMask: number): void {
		this.triangle(a, b, c, color, crownMask)
		this.triangle(a, c, d, color, crownMask)
	}

	/**
	 * Adds a tapered trunk prism from `z0` to `z1` without bottom or top caps.
	 *
	 * The base rests on the ground and the top terminates inside the foliage crown.
	 */
	trunk(sides: number, rBottom: number, rTop: number, z0: number, z1: number): void {
		for (let i = 0; i < sides; i++) {
			const a0 = (2 * Math.PI * i) / sides
			const a1 = (2 * Math.PI * ((i + 1) % sides)) / sides
			const c0 = Math.cos(a0)
			const s0 = Math.sin(a0)
			const c1 = Math.cos(a1)
			const s1 = Math.sin(a1)

			this.quad(
				[rBottom * c0, rBottom * s0, z0],
				[rBottom * c1, rBottom * s1, z0],
				[rTop * c1, rTop * s1, z1],
				[rTop * c0, rTop * s0, z1],
				TRUNK_RGB,
				0
			)
		}
	}

	/**
	 * Adds a faceted foliage lobe centered at `(cx, cy, cz)`.
	 *
	 * Builds a double-pyramid by default or a twisted two-ring spheroid when `twoRings` is true.
	 */
	lobe({ cx, cy, cz, rx, rz, sides, rotation = 0, shade = 1, twoRings = false }: LobeSpec): void {
		const color: Vec3 = [shade, shade, shade]
		const bottom: Vec3 = [cx, cy, cz - rz]
		const top: Vec3 = [cx, cy, cz + rz]

		if (!twoRings) {
			for (let i = 0; i < sides; i++) {
				const a0 = rotation + (2 * Math.PI * i) / sides
				const a1 = rotation + (2 * Math.PI * ((i + 1) % sides)) / sides
				const p0: Vec3 = [cx + rx * Math.cos(a0), cy + rx * Math.sin(a0), cz]
				const p1: Vec3 = [cx + rx * Math.cos(a1), cy + rx * Math.sin(a1), cz]
				this.triangle(bottom, p1, p0, color, 1)
				this.triangle(top, p0, p1, color, 1)
			}

			return
		}

		const rLow = rx * 0.92
		const rHigh = rx * 0.86
		const zLow = cz - rz * 0.36
		const zHigh = cz + rz * 0.36
		const twist = Math.PI / sides

		for (let i = 0; i < sides; i++) {
			const a0 = rotation + (2 * Math.PI * i) / sides
			const a1 = rotation + (2 * Math.PI * ((i + 1) % sides)) / sides
			const b0 = a0 + twist
			const b1 = a1 + twist
			const l0: Vec3 = [cx + rLow * Math.cos(a0), cy + rLow * Math.sin(a0), zLow]
			const l1: Vec3 = [cx + rLow * Math.cos(a1), cy + rLow * Math.sin(a1), zLow]
			const h0: Vec3 = [cx + rHigh * Math.cos(b0), cy + rHigh * Math.sin(b0), zHigh]
			const h1: Vec3 = [cx + rHigh * Math.cos(b1), cy + rHigh * Math.sin(b1), zHigh]

			this.triangle(bottom, l1, l0, color, 1)
			this.quad(l0, l1, h1, h0, color, 1)
			this.triangle(top, h0, h1, color, 1)
		}
	}

	/**
	 * Adds a closed conical tier with `sides` faces from `zBase` (radius `rBase`) to apex `zTop`.
	 */
	cone(sides: number, zBase: number, zTop: number, rBase: number, rotation = 0, shade = 1): void {
		const color: Vec3 = [shade, shade, shade]
		const bottom: Vec3 = [0, 0, zBase]
		const top: Vec3 = [0, 0, zTop]

		for (let i = 0; i < sides; i++) {
			const a0 = rotation + (2 * Math.PI * i) / sides
			const a1 = rotation + (2 * Math.PI * ((i + 1) % sides)) / sides
			const p0: Vec3 = [rBase * Math.cos(a0), rBase * Math.sin(a0), zBase]
			const p1: Vec3 = [rBase * Math.cos(a1), rBase * Math.sin(a1), zBase]
			this.triangle(top, p0, p1, color, 1)
			// Underside cap uses slightly darker shading for crisp conifer tier separation.
			this.triangle(bottom, p1, p0, [shade * 0.86, shade * 0.86, shade * 0.86], 1)
		}
	}

	build(): TreeDetailGeometry {
		return {
			vertices: new Float32Array(this.#vertices),
			indices: new Uint16Array(this.#indices),
			triangleCount: this.#indices.length / 3,
		}
	}
}

function buildBroadleafOak(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.trunk(5, 0.075, 0.048, 0, 0.45)
	// Three asymmetric overlapping lobes give a sculptural deciduous park-oak silhouette.
	high.lobe({ cx: -0.14, cy: 0.07, cz: 0.62, rx: 0.34, rz: 0.25, sides: 6, rotation: 0.15, shade: 0.94 })
	high.lobe({ cx: 0.16, cy: -0.09, cz: 0.66, rx: 0.32, rz: 0.24, sides: 6, rotation: 0.6, shade: 0.98 })
	high.lobe({ cx: 0.01, cy: 0.02, cz: 0.78, rx: 0.32, rz: 0.22, sides: 6, rotation: 0.35, shade: 1.04 })

	const low = new TreeMeshBuilder()
	low.trunk(4, 0.07, 0.05, 0, 0.42)
	low.lobe({ cx: 0, cy: 0, cz: 0.67, rx: 0.48, rz: 0.33, sides: 5, rotation: 0.2, shade: 1 })

	return { id: TreeArchetypeID.BroadleafOak, low: low.build(), high: high.build() }
}

function buildBroadleafElm(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.trunk(5, 0.06, 0.038, 0, 0.54)
	// Tall vase-shaped urban elm: narrow lower crown widening into a high canopy dome.
	high.lobe({ cx: 0, cy: 0, cz: 0.72, rx: 0.46, rz: 0.28, sides: 7, rotation: 0.1, shade: 0.98, twoRings: true })
	high.lobe({ cx: 0.08, cy: 0.05, cz: 0.82, rx: 0.28, rz: 0.18, sides: 5, rotation: 0.5, shade: 1.05 })

	const low = new TreeMeshBuilder()
	low.trunk(4, 0.058, 0.04, 0, 0.52)
	low.lobe({ cx: 0, cy: 0, cz: 0.74, rx: 0.46, rz: 0.26, sides: 5, rotation: 0.1, shade: 1 })

	return { id: TreeArchetypeID.BroadleafElm, low: low.build(), high: high.build() }
}

function buildBroadleafSpreading(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.trunk(5, 0.085, 0.055, 0, 0.4)
	// Wide, low-slung spreading canopy for mature shade trees.
	high.lobe({ cx: -0.2, cy: -0.06, cz: 0.58, rx: 0.35, rz: 0.22, sides: 6, rotation: 0, shade: 0.94 })
	high.lobe({ cx: 0.18, cy: 0.1, cz: 0.62, rx: 0.36, rz: 0.22, sides: 6, rotation: 0.4, shade: 1 })
	high.lobe({ cx: 0.02, cy: -0.1, cz: 0.74, rx: 0.34, rz: 0.22, sides: 6, rotation: 0.8, shade: 1.04 })

	const low = new TreeMeshBuilder()
	low.trunk(4, 0.08, 0.055, 0, 0.38)
	low.lobe({ cx: 0, cy: 0, cz: 0.64, rx: 0.54, rz: 0.32, sides: 5, rotation: 0.3, shade: 1 })

	return { id: TreeArchetypeID.BroadleafSpreading, low: low.build(), high: high.build() }
}

function buildBroadleafMound(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.trunk(5, 0.055, 0.036, 0, 0.34)
	// Soft layered mound for willows, birches, and dense park understory.
	high.lobe({ cx: 0, cy: 0, cz: 0.52, rx: 0.49, rz: 0.26, sides: 6, rotation: 0, shade: 0.94 })
	high.lobe({ cx: 0.04, cy: -0.03, cz: 0.78, rx: 0.35, rz: 0.22, sides: 6, rotation: 0.52, shade: 1.04 })

	const low = new TreeMeshBuilder()
	low.trunk(4, 0.055, 0.038, 0, 0.32)
	low.lobe({ cx: 0, cy: 0, cz: 0.62, rx: 0.48, rz: 0.38, sides: 5, rotation: 0, shade: 0.98 })

	return { id: TreeArchetypeID.BroadleafMound, low: low.build(), high: high.build() }
}

function buildConiferSpruce(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.trunk(5, 0.068, 0.045, 0, 0.28)
	high.cone(6, 0.18, 0.58, 0.48, 0, 0.94)
	high.cone(6, 0.42, 0.8, 0.37, 0.35, 0.99)
	high.cone(6, 0.64, 1, 0.25, 0.7, 1.05)

	const low = new TreeMeshBuilder()
	low.trunk(4, 0.065, 0.045, 0, 0.26)
	low.cone(5, 0.18, 1, 0.46, 0, 0.98)

	return { id: TreeArchetypeID.ConiferSpruce, low: low.build(), high: high.build() }
}

function buildConiferCypress(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.trunk(5, 0.055, 0.035, 0, 0.24)
	high.lobe({ cx: 0, cy: 0, cz: 0.58, rx: 0.31, rz: 0.42, sides: 6, rotation: 0.2, shade: 0.98, twoRings: true })

	const low = new TreeMeshBuilder()
	low.trunk(4, 0.052, 0.035, 0, 0.22)
	low.cone(5, 0.16, 1, 0.3, 0.1, 0.98)

	return { id: TreeArchetypeID.ConiferCypress, low: low.build(), high: high.build() }
}

/**
 * Builds the ordered array of six dual-detail tree archetypes indexed by {@link TreeArchetypeID}.
 */
export function buildTreeArchetypes(): readonly TreeArchetypePair[] {
	return [
		buildBroadleafOak(),
		buildBroadleafElm(),
		buildBroadleafSpreading(),
		buildBroadleafMound(),
		buildConiferSpruce(),
		buildConiferCypress(),
	]
}

/**
 * Fast deterministic 32-bit hash for a quantized geographic coordinate.
 */
function hashTreePosition(longitude: number, latitude: number): number {
	let h = Math.imul(Math.round(longitude * 1e6), 0x27_d4_eb_2d) ^ Math.imul(Math.round(latitude * 1e6), 0x16_56_67_b1)
	h ^= h >>> 15
	h = Math.imul(h, 0x85_eb_ca_6b)
	h ^= h >>> 13
	h = Math.imul(h, 0xc2_b2_ae_35)

	return (h ^ (h >>> 16)) >>> 0
}

/**
 * Deterministically assigns an archetype and botanical palette index to one tree.
 *
 * Uses quantized position, canopy dimensions, and optional `leaf_type`.
 */
export function classifyTreeInstance(
	longitude: number,
	latitude: number,
	height: number,
	crownDiameter: number,
	conifer: boolean
): {
	readonly archetype: TreeArchetypeID
	readonly paletteIndex: number
	readonly yawRadians: number
	readonly shadeJitter: number
} {
	const hash = hashTreePosition(longitude, latitude)
	const aspect = height / Math.max(crownDiameter, 0.5)
	const u0 = (hash & 0xff) / 255
	const u1 = ((hash >>> 8) & 0xff) / 255
	const u2 = ((hash >>> 16) & 0xff) / 255
	const u3 = ((hash >>> 24) & 0xff) / 255

	let archetype: TreeArchetypeID
	let paletteIndex: number

	if (conifer) {
		archetype =
			aspect > CONIFER_CYPRESS_ASPECT || u0 < CONIFER_CYPRESS_SHARE
				? TreeArchetypeID.ConiferCypress
				: TreeArchetypeID.ConiferSpruce

		paletteIndex = u1 < CONIFER_BRIGHT_PALETTE_SHARE ? 4 : 5
	} else if (
		height >= WOODLAND_EVERGREEN_MIN_HEIGHT &&
		(aspect > WOODLAND_NARROW_ASPECT ? u0 < WOODLAND_NARROW_EVERGREEN_SHARE : u0 < WOODLAND_BROAD_EVERGREEN_SHARE)
	) {
		archetype = aspect > WOODLAND_CYPRESS_ASPECT ? TreeArchetypeID.ConiferCypress : TreeArchetypeID.ConiferSpruce
		paletteIndex = u1 < CONIFER_BRIGHT_PALETTE_SHARE ? 4 : 5
	} else if (crownDiameter >= SPREADING_MIN_CROWN && u0 < SPREADING_BIAS_SHARE) {
		archetype = TreeArchetypeID.BroadleafSpreading
		paletteIndex = Math.floor(u1 * 4)
	} else if (aspect >= ELM_MIN_ASPECT && u0 < ELM_BIAS_SHARE) {
		archetype = TreeArchetypeID.BroadleafElm
		paletteIndex = Math.floor(u1 * 4)
	} else {
		const broadleafRoll = hash % 4

		archetype =
			broadleafRoll === 0
				? TreeArchetypeID.BroadleafOak
				: broadleafRoll === 1
					? TreeArchetypeID.BroadleafElm
					: broadleafRoll === 2
						? TreeArchetypeID.BroadleafSpreading
						: TreeArchetypeID.BroadleafMound

		paletteIndex = Math.floor(u1 * 4)
	}

	return {
		archetype,
		paletteIndex,
		yawRadians: u2 * Math.PI * 2,
		shadeJitter: 0.91 + u3 * 0.18,
	}
}
