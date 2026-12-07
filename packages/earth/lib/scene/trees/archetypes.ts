// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Procedural multi-archetype tree geometries with paired low- and high-detail smooth-shaded meshes.
 *
 *   Every mesh stands in unit tree meters with ground at `z = 0`, apex near `z = 1`,
 *   and crown width near `1`.
 *   Each instance scales horizontally by `crownDiameter` and vertically by `height`.
 *
 *   Vertex colors store baked ambient occlusion in `rgb` and a surface mask in `a`: `0` for
 *   bark trunks, `1` for foliage crowns, and `2`..`3` for directional ground contact shadows
 *   (where `a - 2` encodes the radial shadow falloff weight for IGN screen-door shading).
 */

import { TreePalette } from "@mailwoman/cartographer/base/trees"

import { hexRGB } from "../meshes.ts"

/**
 * Indexed geometry for one tree detail tier.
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
const TreeArchetypeID = {
	BroadleafOak: 0,
	BroadleafElm: 1,
	BroadleafSpreading: 2,
	BroadleafMound: 3,
	ConiferSpruce: 4,
	ConiferCypress: 5,
} as const

type TreeArchetypeID = (typeof TreeArchetypeID)[keyof typeof TreeArchetypeID]

/**
 * Number of distinct tree silhouette archetypes built by {@link buildTreeArchetypes}.
 */
export const TREE_ARCHETYPE_COUNT = 6

/**
 * Interleaved float count per static tree mesh vertex: position (3), normal (3), color + surface mask (4).
 */
const TREE_VERTEX_FLOATS = 10

/**
 * Byte stride per static tree mesh vertex.
 */
export const TREE_VERTEX_STRIDE = TREE_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT

type Vec3 = readonly [number, number, number]

/**
 * Six botanical foliage tones derived from {@link TreePalette} for per-tree canopy variety.
 *
 * Entries 0..3 cover matte temperate/tropical broadleaf greens and entries 4..5 cover evergreen conifers.
 */
export const TREE_FOLIAGE_PALETTE: ReadonlyArray<Vec3> = [
	hexRGB(TreePalette.crown),
	hexRGB("#83bc64"),
	hexRGB("#99cc76"),
	hexRGB("#79b05d"),
	hexRGB(TreePalette.needleCrown),
	hexRGB("#5c8f52"),
]

const TRUNK_RGB = hexRGB(TreePalette.trunk)
const SHADOW_RGB = hexRGB("#303d2c")

/**
 * Height-to-crown ratio above which an explicit needle-leaved tree picks the narrow cypress spire.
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
 * Absolute latitude above which untagged forests belong to the boreal conifer belt.
 */
const BOREAL_MIN_LATITUDE = 54

/**
 * Fraction of untagged boreal canopy trees routed to evergreen conifer silhouettes.
 */
const BOREAL_CONIFER_SHARE = 0.7

/**
 * Absolute latitude above which untagged forests include a cool northern mixed-conifer share.
 */
const MIXED_FOREST_MIN_LATITUDE = 47

/**
 * Fraction of untagged cool-northern canopy trees routed to evergreen conifer silhouettes.
 */
const MIXED_FOREST_CONIFER_SHARE = 0.25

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

/**
 * Maximum screen-door shadow opacity at the center of each tree's directional ground contact shadow.
 */
const GROUND_SHADOW_CENTER_OPACITY = 0.34

interface SmoothLobeSpec {
	readonly cx: number
	readonly cy: number
	readonly cz: number
	readonly rx: number
	readonly ry?: number
	readonly rz: number
	readonly segments: number
	readonly rings: number
	readonly shade?: number
}

class TreeMeshBuilder {
	#vertices: number[] = []
	#indices: number[] = []

	#pushVertex(p: Vec3, n: Vec3, color: Vec3, mask: number): number {
		const index = this.#vertices.length / TREE_VERTEX_FLOATS
		this.#vertices.push(p[0], p[1], p[2], n[0], n[1], n[2], color[0], color[1], color[2], mask)

		return index
	}

	/**
	 * Adds a smooth-shaded tapered trunk cylinder from `z0` to `z1` without end caps.
	 */
	trunk(sides: number, rBottom: number, rTop: number, z0: number, z1: number): void {
		const base = this.#vertices.length / TREE_VERTEX_FLOATS
		const slopeZ = (rBottom - rTop) / Math.max(z1 - z0, 1e-4)

		for (let i = 0; i < sides; i++) {
			const angle = (2 * Math.PI * i) / sides
			const cos = Math.cos(angle)
			const sin = Math.sin(angle)
			const len = Math.hypot(cos, sin, slopeZ) || 1
			const normal: Vec3 = [cos / len, sin / len, slopeZ / len]

			this.#pushVertex(
				[rBottom * cos, rBottom * sin, z0],
				normal,
				[TRUNK_RGB[0] * 0.78, TRUNK_RGB[1] * 0.78, TRUNK_RGB[2] * 0.78],
				0
			)

			this.#pushVertex(
				[rTop * cos, rTop * sin, z1],
				normal,
				[TRUNK_RGB[0] * 0.96, TRUNK_RGB[1] * 0.96, TRUNK_RGB[2] * 0.96],
				0
			)
		}

		for (let i = 0; i < sides; i++) {
			const next = (i + 1) % sides
			const b0 = base + i * 2
			const t0 = b0 + 1
			const b1 = base + next * 2
			const t1 = b1 + 1
			this.#indices.push(b0, b1, t1, b0, t1, t0)
		}
	}

	/**
	 * Adds a smooth-shaded organic ellipsoid canopy lobe with shared vertices and vertical ambient occlusion.
	 */
	smoothLobe({ cx, cy, cz, rx, ry = rx, rz, segments, rings, shade = 1 }: SmoothLobeSpec): void {
		const bottomIdx = this.#pushVertex([cx, cy, cz - rz], [0, 0, -1], [shade * 0.76, shade * 0.76, shade * 0.76], 1)

		const ringStart = this.#vertices.length / TREE_VERTEX_FLOATS

		for (let r = 1; r < rings; r++) {
			const phi = -Math.PI / 2 + (Math.PI * r) / rings
			const cosPhi = Math.cos(phi)
			const sinPhi = Math.sin(phi)

			for (let s = 0; s < segments; s++) {
				const theta = (2 * Math.PI * s) / segments
				const cosT = Math.cos(theta)
				const sinT = Math.sin(theta)
				// Mild deterministic harmonic undulation breaks geometric spheroid uniformity.
				const wobble = 1 + 0.05 * Math.sin(theta * 3 + r * 1.4) * cosPhi
				const px = cx + rx * wobble * cosPhi * cosT
				const py = cy + ry * wobble * cosPhi * sinT
				const pz = cz + rz * sinPhi

				const nx = (cosPhi * cosT) / Math.max(rx, 1e-4)
				const ny = (cosPhi * sinT) / Math.max(ry, 1e-4)
				const nz = sinPhi / Math.max(rz, 1e-4)
				const nLen = Math.hypot(nx, ny, nz) || 1
				const uNz = nz / nLen
				const ao = Math.min(shade * (0.8 + 0.24 * (0.5 + 0.5 * uNz)), 1.08)

				this.#pushVertex([px, py, pz], [nx / nLen, ny / nLen, uNz], [ao, ao, ao], 1)
			}
		}

		const topIdx = this.#pushVertex(
			[cx, cy, cz + rz],
			[0, 0, 1],
			[Math.min(shade * 1.04, 1.08), Math.min(shade * 1.04, 1.08), Math.min(shade * 1.04, 1.08)],
			1
		)

		// Bottom cap fan.
		for (let s = 0; s < segments; s++) {
			const next = (s + 1) % segments
			this.#indices.push(bottomIdx, ringStart + next, ringStart + s)
		}

		// Middle bands.
		for (let r = 0; r < rings - 2; r++) {
			const rowA = ringStart + r * segments
			const rowB = ringStart + (r + 1) * segments

			for (let s = 0; s < segments; s++) {
				const next = (s + 1) % segments
				this.#indices.push(rowA + s, rowA + next, rowB + next, rowA + s, rowB + next, rowB + s)
			}
		}

		// Top cap fan.
		const lastRow = ringStart + (rings - 2) * segments

		for (let s = 0; s < segments; s++) {
			const next = (s + 1) % segments
			this.#indices.push(topIdx, lastRow + s, lastRow + next)
		}
	}

	/**
	 * Adds a smooth-shaded conical conifer tier from `zBase` (radius `rBase`) to apex `zTop`.
	 */
	smoothCone(sides: number, zBase: number, zTop: number, rBase: number, rotation = 0, shade = 1): void {
		const height = Math.max(zTop - zBase, 1e-4)
		const slopeZ = rBase / height

		const topIdx = this.#pushVertex(
			[0, 0, zTop],
			[0, 0, 1],
			[Math.min(shade * 1.04, 1.08), Math.min(shade * 1.04, 1.08), Math.min(shade * 1.04, 1.08)],
			1
		)

		const bottomIdx = this.#pushVertex([0, 0, zBase], [0, 0, -1], [shade * 0.72, shade * 0.72, shade * 0.72], 1)
		const ringStart = this.#vertices.length / TREE_VERTEX_FLOATS

		for (let i = 0; i < sides; i++) {
			const angle = rotation + (2 * Math.PI * i) / sides
			const cos = Math.cos(angle)
			const sin = Math.sin(angle)
			const len = Math.hypot(cos, sin, slopeZ) || 1
			const ao = shade * 0.86

			this.#pushVertex([rBase * cos, rBase * sin, zBase], [cos / len, sin / len, slopeZ / len], [ao, ao, ao], 1)
		}

		for (let i = 0; i < sides; i++) {
			const next = (i + 1) % sides
			this.#indices.push(topIdx, ringStart + i, ringStart + next)
			this.#indices.push(bottomIdx, ringStart + next, ringStart + i)
		}
	}

	/**
	 * Adds a soft directional ground contact shadow fan slightly offset south-east
	 * (opposite the north-west sun).
	 *
	 * Surface mask `2 + opacity` signals the vertex shader to anchor the disc at a fixed
	 * ground clearance and feather it out with IGN screen-door dithering.
	 */
	groundShadow(radius: number, sides = 8): void {
		const ox = radius * 0.22
		const oy = -radius * 0.22
		const centerIdx = this.#pushVertex([ox, oy, 0], [0, 0, 1], SHADOW_RGB, 2 + GROUND_SHADOW_CENTER_OPACITY)
		const ringStart = this.#vertices.length / TREE_VERTEX_FLOATS

		for (let i = 0; i < sides; i++) {
			const angle = (2 * Math.PI * i) / sides
			this.#pushVertex([ox + radius * Math.cos(angle), oy + radius * Math.sin(angle), 0], [0, 0, 1], SHADOW_RGB, 2)
		}

		for (let i = 0; i < sides; i++) {
			const next = (i + 1) % sides
			this.#indices.push(centerIdx, ringStart + i, ringStart + next)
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
	high.groundShadow(0.56, 8)
	high.trunk(6, 0.08, 0.052, 0, 0.45)
	// Three asymmetric smooth overlapping lobes form a plush deciduous oak canopy.
	high.smoothLobe({ cx: -0.14, cy: 0.06, cz: 0.62, rx: 0.35, ry: 0.33, rz: 0.26, segments: 8, rings: 4, shade: 0.96 })
	high.smoothLobe({ cx: 0.16, cy: -0.08, cz: 0.66, rx: 0.33, ry: 0.31, rz: 0.25, segments: 8, rings: 4, shade: 0.99 })
	high.smoothLobe({ cx: 0.01, cy: 0.02, cz: 0.78, rx: 0.32, ry: 0.3, rz: 0.22, segments: 8, rings: 3, shade: 1.04 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.54, 6)
	low.trunk(4, 0.075, 0.052, 0, 0.42)
	low.smoothLobe({ cx: 0, cy: 0, cz: 0.67, rx: 0.49, rz: 0.33, segments: 6, rings: 3, shade: 1 })

	return { id: TreeArchetypeID.BroadleafOak, low: low.build(), high: high.build() }
}

function buildBroadleafElm(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.52, 8)
	high.trunk(6, 0.065, 0.042, 0, 0.54)
	// Tall vase-shaped urban elm with a high rounded dome and side puff.
	high.smoothLobe({ cx: 0, cy: 0, cz: 0.73, rx: 0.45, ry: 0.43, rz: 0.27, segments: 8, rings: 4, shade: 0.99 })
	high.smoothLobe({ cx: 0.12, cy: 0.08, cz: 0.81, rx: 0.28, rz: 0.19, segments: 7, rings: 3, shade: 1.04 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.5, 6)
	low.trunk(4, 0.062, 0.042, 0, 0.52)
	low.smoothLobe({ cx: 0, cy: 0, cz: 0.74, rx: 0.46, rz: 0.26, segments: 6, rings: 3, shade: 1 })

	return { id: TreeArchetypeID.BroadleafElm, low: low.build(), high: high.build() }
}

function buildBroadleafSpreading(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.62, 8)
	high.trunk(6, 0.09, 0.058, 0, 0.4)
	// Wide, low-slung spreading canopy for mature park shade trees.
	high.smoothLobe({ cx: -0.2, cy: -0.05, cz: 0.58, rx: 0.36, ry: 0.34, rz: 0.23, segments: 8, rings: 4, shade: 0.95 })
	high.smoothLobe({ cx: 0.18, cy: 0.1, cz: 0.62, rx: 0.36, ry: 0.34, rz: 0.23, segments: 8, rings: 4, shade: 1 })
	high.smoothLobe({ cx: 0.02, cy: -0.09, cz: 0.74, rx: 0.34, ry: 0.32, rz: 0.22, segments: 8, rings: 3, shade: 1.04 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.6, 6)
	low.trunk(4, 0.085, 0.058, 0, 0.38)
	low.smoothLobe({ cx: 0, cy: 0, cz: 0.64, rx: 0.54, rz: 0.32, segments: 6, rings: 3, shade: 1 })

	return { id: TreeArchetypeID.BroadleafSpreading, low: low.build(), high: high.build() }
}

function buildBroadleafMound(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.54, 8)
	high.trunk(6, 0.06, 0.04, 0, 0.34)
	// Soft layered mound for weeping trees, birches, and lush park understory.
	high.smoothLobe({ cx: 0, cy: 0, cz: 0.53, rx: 0.49, ry: 0.46, rz: 0.28, segments: 8, rings: 4, shade: 0.96 })
	high.smoothLobe({ cx: 0.05, cy: -0.04, cz: 0.78, rx: 0.34, ry: 0.32, rz: 0.22, segments: 8, rings: 3, shade: 1.04 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.52, 6)
	low.trunk(4, 0.058, 0.04, 0, 0.32)
	low.smoothLobe({ cx: 0, cy: 0, cz: 0.62, rx: 0.48, rz: 0.38, segments: 6, rings: 3, shade: 0.98 })

	return { id: TreeArchetypeID.BroadleafMound, low: low.build(), high: high.build() }
}

function buildConiferSpruce(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.5, 8)
	high.trunk(6, 0.07, 0.046, 0, 0.28)
	high.smoothCone(8, 0.18, 0.58, 0.48, 0, 0.94)
	high.smoothCone(8, 0.42, 0.8, 0.37, 0.35, 0.99)
	high.smoothCone(8, 0.64, 1, 0.25, 0.7, 1.05)

	const low = new TreeMeshBuilder()
	low.groundShadow(0.48, 6)
	low.trunk(4, 0.065, 0.045, 0, 0.26)
	low.smoothCone(6, 0.18, 1, 0.46, 0, 0.98)

	return { id: TreeArchetypeID.ConiferSpruce, low: low.build(), high: high.build() }
}

function buildConiferCypress(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.36, 8)
	high.trunk(6, 0.058, 0.036, 0, 0.24)
	high.smoothLobe({ cx: 0, cy: 0, cz: 0.58, rx: 0.3, rz: 0.42, segments: 8, rings: 4, shade: 0.98 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.34, 6)
	low.trunk(4, 0.052, 0.035, 0, 0.22)
	low.smoothCone(6, 0.16, 1, 0.3, 0.1, 0.98)

	return { id: TreeArchetypeID.ConiferCypress, low: low.build(), high: high.build() }
}

/**
 * Builds the ordered array of six dual-detail tree archetypes (broadleafs 0..3, conifers 4..5).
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
 * Uses explicit `leaf_type` when tagged, and latitude climate bands when untagged so temperate
 * broadleaf parks (such as Brooklyn or Tokyo) stay broadleaf rather than spawning boreal conifers.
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
	const absLat = Math.abs(latitude)
	const u0 = (hash & 0xff) / 255
	const u1 = ((hash >>> 8) & 0xff) / 255
	const u2 = ((hash >>> 16) & 0xff) / 255
	const u3 = ((hash >>> 24) & 0xff) / 255

	const climateConifer =
		!conifer &&
		((absLat >= BOREAL_MIN_LATITUDE && u0 < BOREAL_CONIFER_SHARE) ||
			(absLat >= MIXED_FOREST_MIN_LATITUDE && absLat < BOREAL_MIN_LATITUDE && u0 < MIXED_FOREST_CONIFER_SHARE))

	let archetype: TreeArchetypeID
	let paletteIndex: number

	if (conifer || climateConifer) {
		archetype =
			aspect > CONIFER_CYPRESS_ASPECT || u0 < CONIFER_CYPRESS_SHARE
				? TreeArchetypeID.ConiferCypress
				: TreeArchetypeID.ConiferSpruce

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
		shadeJitter: 0.92 + u3 * 0.16,
	}
}
