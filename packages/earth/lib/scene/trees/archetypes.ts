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
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"

/**
 * Indexed geometry for one tree detail tier.
 *
 * `vertices` holds interleaved `[px, py, pz, nx, ny, nz, r, g, b, mask]` floats (40 bytes per vertex).
 */
export interface TreeDetailGeometry {
	readonly vertices: Float32Array
	readonly indices: Uint16Array
	readonly triangleCount: number
	readonly shadowIndexCount: number
	readonly bodyIndexOffset: number
	readonly bodyIndexCount: number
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
	BroadleafBirch: 3,
	BroadleafPoplar: 4,
	TropicalPalm: 5,
	ConiferSpruce: 6,
	ConiferCypress: 7,
} as const

type TreeArchetypeID = (typeof TreeArchetypeID)[keyof typeof TreeArchetypeID]

/**
 * Number of distinct tree silhouette archetypes built by {@link buildTreeArchetypes}.
 */
export const TREE_ARCHETYPE_COUNT = 8

/**
 * Tri-state OSM `leaf_type` value preserved so explicit `broadleaved` trees never turn into conifers.
 */
export type TreeLeafType = "needleleaved" | "broadleaved" | null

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
 * Eight botanical foliage tones derived from {@link TreePalette} for per-species canopy variety.
 *
 * Entries 0..4 cover temperate deciduous tones (oak, elm, sunlit maple/linden, bright birch, olive/poplar),
 * entry 5 covers warm palm frond green, and entries 6..7 cover deep evergreen conifers.
 */
export const TREE_FOLIAGE_PALETTE: ReadonlyArray<Vec3> = [
	hexToLinearRGB(TreePalette.crown),
	hexToLinearRGB("#73b058"),
	hexToLinearRGB("#9ecf74"),
	hexToLinearRGB("#a9d17b"),
	hexToLinearRGB("#6ca055"),
	hexToLinearRGB("#7cb85a"),
	hexToLinearRGB(TreePalette.needleCrown),
	hexToLinearRGB("#4c7d47"),
]

const TRUNK_RGB = hexToLinearRGB(TreePalette.trunk)
const BIRCH_TRUNK_RGB = hexToLinearRGB("#d6cfc2")
const SHADOW_RGB = hexToLinearRGB("#4a5c3c")

/**
 * Maximum absolute latitude below which warm/subtropical zones include palm trees.
 */
const SUBTROPICAL_MAX_LATITUDE = 32

/**
 * Fraction of untagged urban street trees in warm tropical/subtropical latitudes rendered as palms.
 */
const TROPICAL_PALM_SHARE = 0.22

/**
 * Fraction of procedurally scattered woodland trees in tropical/subtropical latitudes rendered as palms.
 */
const FOREST_TROPICAL_PALM_SHARE = 0.06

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
const GROUND_SHADOW_CENTER_OPACITY = 0.2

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
	#shadowIndices: number[] = []
	#bodyIndices: number[] = []

	#pushVertex(p: Vec3, n: Vec3, color: Vec3, mask: number): number {
		const index = this.#vertices.length / TREE_VERTEX_FLOATS
		this.#vertices.push(p[0], p[1], p[2], n[0], n[1], n[2], color[0], color[1], color[2], mask)

		return index
	}

	/**
	 * Adds a smooth-shaded tapered trunk cylinder from `z0` to `z1` without end caps.
	 */
	trunk(sides: number, rBottom: number, rTop: number, z0: number, z1: number, barkRGB: Vec3 = TRUNK_RGB): void {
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
				[barkRGB[0] * 0.78, barkRGB[1] * 0.78, barkRGB[2] * 0.78],
				0
			)

			this.#pushVertex(
				[rTop * cos, rTop * sin, z1],
				normal,
				[barkRGB[0] * 0.96, barkRGB[1] * 0.96, barkRGB[2] * 0.96],
				0
			)
		}

		for (let i = 0; i < sides; i++) {
			const next = (i + 1) % sides
			const b0 = base + i * 2
			const t0 = b0 + 1
			const b1 = base + next * 2
			const t1 = b1 + 1
			this.#bodyIndices.push(b0, b1, t1, b0, t1, t0)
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
			this.#bodyIndices.push(bottomIdx, ringStart + next, ringStart + s)
		}

		// Middle bands.
		for (let r = 0; r < rings - 2; r++) {
			const rowA = ringStart + r * segments
			const rowB = ringStart + (r + 1) * segments

			for (let s = 0; s < segments; s++) {
				const next = (s + 1) % segments
				this.#bodyIndices.push(rowA + s, rowA + next, rowB + next, rowA + s, rowB + next, rowB + s)
			}
		}

		// Top cap fan.
		const lastRow = ringStart + (rings - 2) * segments

		for (let s = 0; s < segments; s++) {
			const next = (s + 1) % segments
			this.#bodyIndices.push(topIdx, lastRow + s, lastRow + next)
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
			this.#bodyIndices.push(topIdx, ringStart + i, ringStart + next)
			this.#bodyIndices.push(bottomIdx, ringStart + next, ringStart + i)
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
			this.#shadowIndices.push(centerIdx, ringStart + i, ringStart + next)
		}
	}

	build(): TreeDetailGeometry {
		const shadowIndexCount = this.#shadowIndices.length
		const bodyIndexCount = this.#bodyIndices.length
		const indices = new Uint16Array(shadowIndexCount + bodyIndexCount)
		indices.set(this.#shadowIndices, 0)
		indices.set(this.#bodyIndices, shadowIndexCount)

		return {
			vertices: new Float32Array(this.#vertices),
			indices,
			triangleCount: indices.length / 3,
			shadowIndexCount,
			bodyIndexOffset: shadowIndexCount,
			bodyIndexCount,
		}
	}
}

function buildBroadleafOak(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.56, 8)
	high.trunk(6, 0.08, 0.052, 0, 0.42)
	// Three asymmetric smooth overlapping lobes form a plush deciduous oak canopy.
	high.smoothLobe({ cx: -0.14, cy: 0.06, cz: 0.57, rx: 0.39, ry: 0.37, rz: 0.28, segments: 8, rings: 4, shade: 0.96 })
	high.smoothLobe({ cx: 0.16, cy: -0.08, cz: 0.61, rx: 0.37, ry: 0.35, rz: 0.27, segments: 8, rings: 4, shade: 0.99 })
	high.smoothLobe({ cx: 0.01, cy: 0.02, cz: 0.76, rx: 0.35, ry: 0.33, rz: 0.24, segments: 8, rings: 3, shade: 1.04 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.54, 6)
	low.trunk(4, 0.075, 0.052, 0, 0.38)
	low.smoothLobe({ cx: 0, cy: 0, cz: 0.64, rx: 0.53, rz: 0.36, segments: 6, rings: 3, shade: 1 })

	return { id: TreeArchetypeID.BroadleafOak, low: low.build(), high: high.build() }
}

function buildBroadleafElm(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.52, 8)
	high.trunk(6, 0.065, 0.042, 0, 0.48)
	// Tall vase-shaped urban elm with a full rounded dome and side puff.
	high.smoothLobe({ cx: 0, cy: 0, cz: 0.68, rx: 0.48, ry: 0.46, rz: 0.3, segments: 8, rings: 4, shade: 0.99 })
	high.smoothLobe({ cx: 0.12, cy: 0.08, cz: 0.79, rx: 0.31, rz: 0.21, segments: 7, rings: 3, shade: 1.04 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.5, 6)
	low.trunk(4, 0.062, 0.042, 0, 0.46)
	low.smoothLobe({ cx: 0, cy: 0, cz: 0.7, rx: 0.5, rz: 0.3, segments: 6, rings: 3, shade: 1 })

	return { id: TreeArchetypeID.BroadleafElm, low: low.build(), high: high.build() }
}

function buildBroadleafSpreading(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.62, 8)
	high.trunk(6, 0.09, 0.058, 0, 0.36)
	// Wide, low-slung spreading canopy for mature park shade trees.
	high.smoothLobe({ cx: -0.2, cy: -0.05, cz: 0.54, rx: 0.4, ry: 0.38, rz: 0.26, segments: 8, rings: 4, shade: 0.95 })
	high.smoothLobe({ cx: 0.18, cy: 0.1, cz: 0.58, rx: 0.4, ry: 0.38, rz: 0.26, segments: 8, rings: 4, shade: 1 })
	high.smoothLobe({ cx: 0.02, cy: -0.09, cz: 0.73, rx: 0.37, ry: 0.35, rz: 0.24, segments: 8, rings: 3, shade: 1.04 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.6, 6)
	low.trunk(4, 0.085, 0.058, 0, 0.34)
	low.smoothLobe({ cx: 0, cy: 0, cz: 0.62, rx: 0.58, rz: 0.35, segments: 6, rings: 3, shade: 1 })

	return { id: TreeArchetypeID.BroadleafSpreading, low: low.build(), high: high.build() }
}

function buildBroadleafBirch(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.46, 8)
	// Slender silvery-white birch trunk with an airy two-tier oval crown.
	high.trunk(6, 0.052, 0.032, 0, 0.42, BIRCH_TRUNK_RGB)
	high.smoothLobe({ cx: -0.06, cy: 0.04, cz: 0.53, rx: 0.37, ry: 0.35, rz: 0.26, segments: 8, rings: 4, shade: 0.96 })
	high.smoothLobe({ cx: 0.05, cy: -0.04, cz: 0.77, rx: 0.3, ry: 0.29, rz: 0.23, segments: 8, rings: 3, shade: 1.05 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.44, 6)
	low.trunk(4, 0.05, 0.03, 0, 0.4, BIRCH_TRUNK_RGB)
	low.smoothLobe({ cx: 0, cy: 0, cz: 0.65, rx: 0.4, rz: 0.35, segments: 6, rings: 3, shade: 1.02 })

	return { id: TreeArchetypeID.BroadleafBirch, low: low.build(), high: high.build() }
}

function buildBroadleafPoplar(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.36, 8)
	high.trunk(6, 0.055, 0.035, 0, 0.28)
	// Tall columnar poplar silhouette distinct from wide oaks and elms.
	high.smoothLobe({ cx: 0, cy: 0, cz: 0.48, rx: 0.28, ry: 0.28, rz: 0.26, segments: 8, rings: 4, shade: 0.95 })
	high.smoothLobe({ cx: 0, cy: 0, cz: 0.74, rx: 0.23, ry: 0.23, rz: 0.26, segments: 8, rings: 4, shade: 1.03 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.34, 6)
	low.trunk(4, 0.05, 0.032, 0, 0.26)
	low.smoothLobe({ cx: 0, cy: 0, cz: 0.62, rx: 0.26, rz: 0.38, segments: 6, rings: 3, shade: 0.99 })

	return { id: TreeArchetypeID.BroadleafPoplar, low: low.build(), high: high.build() }
}

const PALM_FROND_COUNT = 5
const DEFAULT_SIZE_EPSILON = 0.05

const TEMPERATE_BROADLEAF_TABLE: ReadonlyArray<readonly [TreeArchetypeID, number]> = [
	[TreeArchetypeID.BroadleafOak, 0],
	[TreeArchetypeID.BroadleafOak, 1],
	[TreeArchetypeID.BroadleafOak, 1],
	[TreeArchetypeID.BroadleafElm, 1],
	[TreeArchetypeID.BroadleafElm, 2],
	[TreeArchetypeID.BroadleafSpreading, 2],
	[TreeArchetypeID.BroadleafSpreading, 2],
	[TreeArchetypeID.BroadleafBirch, 3],
	[TreeArchetypeID.BroadleafBirch, 3],
	[TreeArchetypeID.BroadleafPoplar, 4],
]

function buildTropicalPalm(): TreeArchetypePair {
	const high = new TreeMeshBuilder()
	high.groundShadow(0.48, 8)
	// Tall slender trunk topped by an umbrella cluster of radiating palm fronds.
	high.trunk(6, 0.052, 0.032, 0, 0.84)

	for (let i = 0; i < PALM_FROND_COUNT; i++) {
		const angle = (i / PALM_FROND_COUNT) * Math.PI * 2

		high.smoothLobe({
			cx: Math.cos(angle) * 0.24,
			cy: Math.sin(angle) * 0.24,
			cz: 0.88,
			rx: 0.26,
			ry: 0.16,
			rz: 0.1,
			segments: 6,
			rings: 3,
			shade: 0.96 + (i % 2) * 0.07,
		})
	}

	const low = new TreeMeshBuilder()
	low.groundShadow(0.46, 6)
	low.trunk(4, 0.05, 0.03, 0, 0.82)
	low.smoothLobe({ cx: 0, cy: 0, cz: 0.87, rx: 0.46, rz: 0.13, segments: 6, rings: 3, shade: 1.02 })

	return { id: TreeArchetypeID.TropicalPalm, low: low.build(), high: high.build() }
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
	high.smoothLobe({ cx: 0, cy: 0, cz: 0.58, rx: 0.24, rz: 0.42, segments: 8, rings: 4, shade: 0.98 })

	const low = new TreeMeshBuilder()
	low.groundShadow(0.34, 6)
	low.trunk(4, 0.052, 0.035, 0, 0.22)
	low.smoothCone(6, 0.16, 1, 0.26, 0.1, 0.98)

	return { id: TreeArchetypeID.ConiferCypress, low: low.build(), high: high.build() }
}

/**
 * Builds the ordered array of eight dual-detail tree archetypes (broadleafs 0..4, palm 5, conifers 6..7).
 */
export function buildTreeArchetypes(): readonly TreeArchetypePair[] {
	return [
		buildBroadleafOak(),
		buildBroadleafElm(),
		buildBroadleafSpreading(),
		buildBroadleafBirch(),
		buildBroadleafPoplar(),
		buildTropicalPalm(),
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
 * Deterministically assigns an archetype, natural scale adjustment, and botanical palette index to one tree.
 *
 * Preserves explicit `leafType` (`"needleleaved"` vs `"broadleaved"`) and uses latitude climate bands
 * when untagged so boreal forests skew coniferous, warm subtropical zones include palms,
 * and temperate streets/parks show diverse deciduous silhouettes rather than identical clones.
 */
export function classifyTreeInstance(
	longitude: number,
	latitude: number,
	height: number,
	crownDiameter: number,
	leafType: TreeLeafType,
	isForest = false,
	preserveMeasuredSize = false
): {
	readonly archetype: TreeArchetypeID
	readonly paletteIndex: number
	readonly yawRadians: number
	readonly shadeJitter: number
	readonly heightScale: number
	readonly crownScale: number
} {
	const hash = hashTreePosition(longitude, latitude)
	const aspect = height / Math.max(crownDiameter, 0.5)
	const absLat = Math.abs(latitude)
	const u0 = (hash & 0xff) / 255
	const u1 = ((hash >>> 8) & 0xff) / 255
	const u2 = ((hash >>> 16) & 0xff) / 255
	const u3 = ((hash >>> 24) & 0xff) / 255

	const explicitConifer = leafType === "needleleaved"
	const untagged = leafType === null

	const climateConifer =
		untagged &&
		((absLat >= BOREAL_MIN_LATITUDE && u0 < BOREAL_CONIFER_SHARE) ||
			(absLat >= MIXED_FOREST_MIN_LATITUDE && absLat < BOREAL_MIN_LATITUDE && u0 < MIXED_FOREST_CONIFER_SHARE))

	const palmShare = isForest ? FOREST_TROPICAL_PALM_SHARE : TROPICAL_PALM_SHARE
	const climatePalm = untagged && absLat < SUBTROPICAL_MAX_LATITUDE && u0 < palmShare

	let archetype: TreeArchetypeID
	let paletteIndex: number

	if (explicitConifer || climateConifer) {
		archetype =
			aspect > CONIFER_CYPRESS_ASPECT || u1 < CONIFER_CYPRESS_SHARE
				? TreeArchetypeID.ConiferCypress
				: TreeArchetypeID.ConiferSpruce

		paletteIndex = u1 < CONIFER_BRIGHT_PALETTE_SHARE ? 6 : 7
	} else if (climatePalm) {
		archetype = TreeArchetypeID.TropicalPalm
		paletteIndex = 5
	} else if (crownDiameter >= SPREADING_MIN_CROWN && u0 < SPREADING_BIAS_SHARE) {
		archetype = TreeArchetypeID.BroadleafSpreading
		paletteIndex = Math.floor(u1 * 4)
	} else if (aspect >= ELM_MIN_ASPECT && u0 < ELM_BIAS_SHARE) {
		archetype = TreeArchetypeID.BroadleafElm
		paletteIndex = Math.floor(u1 * 4)
	} else {
		const [pickedArchetype, pickedPalette] = TEMPERATE_BROADLEAF_TABLE[hash % TEMPERATE_BROADLEAF_TABLE.length]!
		archetype = pickedArchetype
		paletteIndex = pickedPalette
	}

	// OSM trees without explicit height/crown tags arrive at exact 8 m × 5 m defaults.
	// Scale them into mature street-canopy dimensions (8.4–13.2 m tall, 5.6–8.4 m crown),
	// while keeping CHM-measured heights and crowns verbatim.
	const isDefaultSize =
		!isForest &&
		!preserveMeasuredSize &&
		Math.abs(height - 8) < DEFAULT_SIZE_EPSILON &&
		Math.abs(crownDiameter - 5) < DEFAULT_SIZE_EPSILON

	const heightScale = isDefaultSize ? 1.05 + u1 * 0.6 : 1
	const crownScale = isDefaultSize ? 1.12 + u2 * 0.56 : 1

	return {
		archetype,
		paletteIndex,
		yawRadians: u2 * Math.PI * 2,
		shadeJitter: 0.91 + u3 * 0.18,
		heightScale,
		crownScale,
	}
}
