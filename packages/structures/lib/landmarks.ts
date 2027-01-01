// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The landmarks the map draws from a model in place of their footprint.
 *
 *   `data/landmarks.json` lists them.
 *   Three readers share the list: hrt leaves each landmark's footprints out of the
 *   building tiles, Earth hides those footprints in tiles built before the landmark
 *   joined the list, and Earth draws the model at the landmark's anchor.
 */

import { readAccessor, readGLB, readGLTFPrimitiveColors } from "#glb"
import { AssetDistribution, type DepictedWorkRights, type EarthDeliveryCacheMode } from "#types"

/**
 * How Earth gets a landmark's mesh.
 */
export const LandmarkModelFormat = {
	/**
	 * A binary glTF the tile worker serves from the tiles bucket.
	 */
	GLB: "glb",
	/**
	 * A mesh Earth builds in code from the landmark's dimensions,
	 * in `packages/earth/lib/scene/meshes.ts`, keyed by the landmark's id.
	 */
	Procedural: "procedural",
} as const

export type LandmarkModelFormat = (typeof LandmarkModelFormat)[keyof typeof LandmarkModelFormat]

/**
 * One level-of-detail GLB variant for a landmark model, selected by projected screen size.
 */
export interface LandmarkLOD {
	/**
	 * Optional integer LOD index (`0` finest, increasing for coarser levels).
	 */
	lod?: number
	/**
	 * Minimum projected screen extent in CSS pixels at which this LOD activates.
	 */
	minPixels?: number
	/**
	 * Maximum projected screen extent in CSS pixels before switching to a finer LOD.
	 */
	maxPixels?: number
	/**
	 * Content-addressed R2 key under `landmarks/`, such as `landmarks/brooklyn-bridge/a1b2c3d4-lod1.glb`.
	 */
	path: string
	/**
	 * Lowercase hex SHA-256 digest of the uncompressed GLB bytes.
	 */
	sha256?: string
	/**
	 * Triangle count recorded at build time for budget audits.
	 */
	triangles?: number
	/**
	 * Uncompressed GLB byte length recorded at build time.
	 */
	bytes?: number
}

/**
 * One centerline elevation control point along a modeled bridge deck, in meters above sea level.
 */
export interface DeckProfilePoint {
	/**
	 * Human-readable structural reference label, such as `anchorage.manhattan` or `midspan`.
	 */
	label: string
	lon: number
	lat: number
	elevationM: number
}

/**
 * A model converted from a published file or local authoring build.
 */
export interface LandmarkGLBModel {
	format: typeof LandmarkModelFormat.GLB
	/**
	 * Contract version: `1` for legacy single-color GLBs, `2` for multi-material metric GLBs.
	 */
	version?: 1 | 2
	/**
	 * The structure register source whose license decision covers the model.
	 */
	source: string
	/**
	 * The file the converter reads, pinned to one revision.
	 */
	sourceURL: string
	/**
	 * The model's key in the tiles bucket and its path on the tile worker.
	 */
	path: string
	/**
	 * Optional SHA-256 digest of the default GLB payload.
	 */
	sha256?: string
	/**
	 * When `true`, authoring coordinates stay anchored at `[0, 0, 0]` without bbox recentering.
	 */
	preserveOrigin?: boolean
	/**
	 * When `true`, authoring metric scale stays at `1.0` without uniform height rescaling.
	 */
	preserveScale?: boolean
	/**
	 * When `true`, vertex and material colors encoded in the GLB v2 payload render directly.
	 */
	preserveMaterials?: boolean
	/**
	 * Optional multi-LOD GLB variants ordered from coarsest to finest.
	 */
	lods?: readonly LandmarkLOD[]
}

export interface LandmarkProceduralModel {
	format: typeof LandmarkModelFormat.Procedural
}

export type LandmarkModel = LandmarkGLBModel | LandmarkProceduralModel

/**
 * Credit and rights notice metadata rendered in Earth's footer when a landmark is active.
 */
export interface LandmarkCredit {
	readonly text: string
	readonly url?: string
	readonly termsSummary?: string
}

/**
 * Vertical datum against which a landmark's {@link Landmark.elevationOffsetM} is measured,
 * matching Mapbox Standard's `model-elevation-reference`.
 */
export type LandmarkElevationReference = "ground" | "sea"

/**
 * One landmark.
 */
export interface Landmark {
	/**
	 * A lowercase hyphenated name, stable across releases.
	 */
	id: string
	name: string
	/**
	 * The Wikidata item, such as `Q243`.
	 */
	wikidata: string
	/**
	 * The OpenStreetMap element, such as `way/5013364`.
	 */
	osm: string
	/**
	 * Longitude and latitude of the model's origin, the center of its base.
	 */
	anchor: [number, number]
	/**
	 * The height in meters the map draws the model at.
	 *
	 * A converted model is scaled uniformly to this height.
	 * It can differ from the structure's tagged height when the model omits antennas.
	 */
	height: number
	/**
	 * Degrees clockwise, seen from above, that the model turns about its origin.
	 */
	yaw: number
	/**
	 * The color the map draws a converted model in, as `#rrggbb`.
	 */
	color?: string
	/**
	 * The radius in meters around the anchor inside which a building footprint's centroid
	 * marks it as part of the landmark when exact feature IDs are unavailable.
	 */
	suppressRadius: number
	/**
	 * Vertical offset in meters above active terrain or sea-level ground.
	 */
	elevationOffsetM?: number
	/**
	 * Vertical datum for {@link Landmark.elevationOffsetM} (`"ground"` terrain surface or `"sea"` level).
	 * Defaults to `"ground"` when omitted.
	 */
	elevationReference?: LandmarkElevationReference
	/**
	 * Optional downward foundation skirt height in meters for sloped hillside sites.
	 */
	foundationSkirtM?: number
	/**
	 * Exact 52-bit Overture GERS or compact assembly IDs suppressed once the model loads.
	 */
	suppressFeatureIDs?: readonly number[]
	/**
	 * Optional `[longitude, latitude]` polygon ring suppressing footprints once loaded.
	 */
	suppressPolygon?: readonly (readonly [number, number])[]
	/**
	 * Optional `[longitude, latitude]` corridor polygon suppressing 2D bridge roads once loaded.
	 */
	suppressBridgeCorridor?: readonly (readonly [number, number])[]
	/**
	 * Optional ordered centerline elevation points for bespoke bridge deck interpolation and ramp handoff.
	 */
	deckProfile?: readonly DeckProfilePoint[]
	/**
	 * Distribution class governing where and how this landmark may be served.
	 *
	 * Entries in public `data/landmarks.json` default to `public-redistribution`.
	 */
	distribution?: AssetDistribution
	/**
	 * Browser and edge cache policy required for this landmark's geometry.
	 */
	cacheMode?: EarthDeliveryCacheMode
	/**
	 * Policy and generator revision tag for runtime catalog staleness and withdrawal checks.
	 */
	policyRevision?: string
	/**
	 * Visible attribution and terms summary surfaced in Earth's footer while loaded.
	 */
	credit?: LandmarkCredit
	/**
	 * When a service-runtime landmark supersedes a public placeholder or procedural entry,
	 * names the public landmark id replaced only while the runtime entry is active.
	 */
	replacesPublicID?: string
	/**
	 * Separate copyright and freedom-of-panorama posture for the depicted physical structure.
	 */
	depictedWorkRights?: DepictedWorkRights
	model: LandmarkModel
}

/**
 * Resolves a landmark's vertical datum, defaulting omitted entries to `"ground"`.
 */
export function resolveLandmarkElevationReference(
	landmark: Pick<Landmark, "elevationReference">
): LandmarkElevationReference {
	return landmark.elevationReference ?? "ground"
}

/**
 * Whether a landmark's model is a converted glTF.
 */
export function isGLBLandmark(landmark: Landmark): landmark is Landmark & { model: LandmarkGLBModel } {
	return landmark.model.format === LandmarkModelFormat.GLB
}

/**
 * Whether a landmark is classified for public redistribution (the default for `data/landmarks.json`).
 */
export function isPublicLandmark(landmark: Landmark): boolean {
	return (landmark.distribution ?? AssetDistribution.PublicRedistribution) === AssetDistribution.PublicRedistribution
}

/**
 * Whether a landmark is restricted to first-party Mailwoman Earth service-runtime delivery.
 */
export function isServiceRuntimeLandmark(landmark: Landmark): boolean {
	return landmark.distribution === AssetDistribution.ServiceRuntime
}

const DOWNLOADABLE_MODEL_URL_PATTERN = /\.(?:glb|gltf|zip)(?:$|\?)/iu

/**
 * Whether a public GLB landmark's `sourceURL` points at a downloadable 3D model source
 * (Sketchfab model page or direct `.glb`/`.gltf`/`.zip` download) rather than a reference webpage.
 */
export function isDownloadableModelSourceURL(url: string): boolean {
	try {
		const parsed = new URL(url)

		if (parsed.hostname === "sketchfab.com" || parsed.hostname.endsWith(".sketchfab.com")) {
			return parsed.pathname.includes("/3d-models/")
		}

		if (parsed.hostname === "3dmr.eu" && parsed.pathname.startsWith("/api/model/")) {
			return true
		}

		return DOWNLOADABLE_MODEL_URL_PATTERN.test(parsed.pathname)
	} catch {
		return false
	}
}

/**
 * Filters `landmarks` to explicitly public, downloadable v1 GLB entries suitable for
 * the legacy third-party model converter (`sdk/landmarks/convert.run.ts`).
 *
 * Refuses explicitly requested IDs that are restricted (`service-runtime`, `customer-deployment`, `private`),
 * FFS v2 authored meshes, or reference webpages rather than downloadable model assets.
 */
export function selectConvertiblePublicLandmarks(
	landmarks: readonly Landmark[],
	requestedIDs?: readonly string[]
): Array<Landmark & { model: LandmarkGLBModel }> {
	const requested = requestedIDs?.length ? new Set(requestedIDs) : null
	const selected: Array<Landmark & { model: LandmarkGLBModel }> = []

	for (const landmark of landmarks) {
		if (requested && !requested.has(landmark.id)) continue

		if (!isGLBLandmark(landmark)) {
			if (requested) {
				throw new Error(`${landmark.id}: procedural landmarks are not converted by convert.run.ts`)
			}

			continue
		}

		if (!isPublicLandmark(landmark)) {
			if (requested) {
				throw new Error(
					`${landmark.id}: refusing convert.run.ts for non-public distribution "${landmark.distribution ?? "unknown"}"`
				)
			}

			continue
		}

		if (landmark.model.version === 2 || !isDownloadableModelSourceURL(landmark.model.sourceURL)) {
			if (requested) {
				throw new Error(
					`${landmark.id}: sourceURL "${landmark.model.sourceURL}" is a reference webpage or FFS v2 build, not a downloadable model asset`
				)
			}

			continue
		}

		selected.push(landmark)
	}

	return selected
}

/**
 * A converted landmark model's triangles in the map's axes: x east, y north
 * and z up, in meters from the anchor.
 *
 * GLB v2 models also supply per-vertex unit `normals` (ENU) and sRGB `colors` (RGBA bytes).
 */
export interface LandmarkMesh {
	positions: Float32Array
	indices: Uint32Array
	normals?: Float32Array
	colors?: Uint8Array
}

const COLOR_BYTE_MAX = 255

/**
 * Reads a v1 or v2 landmark GLB into MapLibre's local metric ENU axes (x east, y north, z up).
 *
 * glTF's x east, y up and z south rotate to x east, y north and z up, preserving triangle winding.
 *
 * @throws When the GLB holds no indexed triangle primitives.
 */
export function readLandmarkMesh(glb: Uint8Array): LandmarkMesh {
	const { document, binary } = readGLB(glb)
	const primitives = document.meshes?.flatMap((mesh) => mesh.primitives) ?? []

	if (!primitives.length) {
		throw new Error("a converted landmark model holds at least one triangle primitive, not 0")
	}

	// Fast path for legacy v1 single-primitive POSITION-only GLBs.
	if (
		primitives.length === 1 &&
		primitives[0]!.attributes["NORMAL"] == null &&
		primitives[0]!.attributes["COLOR_0"] == null &&
		primitives[0]!.material == null
	) {
		const [primitive] = primitives as [(typeof primitives)[number]]

		if (primitive.indices == null) {
			throw new Error("a converted landmark model holds indexed primitives")
		}

		const source = readAccessor(document, binary, primitive.attributes["POSITION"]!, 3)
		const positions = new Float32Array(source.length)

		for (let i = 0; i < source.length; i += 3) {
			positions[i] = source[i]!
			positions[i + 1] = -source[i + 2]!
			positions[i + 2] = source[i + 1]!
		}

		return { positions, indices: Uint32Array.from(readAccessor(document, binary, primitive.indices, 1)) }
	}

	let totalVertices = 0
	let totalIndices = 0
	let anyNormals = false
	let anyColors = false

	const decoded = primitives.map((primitive) => {
		const pos = readAccessor(document, binary, primitive.attributes["POSITION"]!, 3)
		const vertexCount = pos.length / 3

		const idx =
			primitive.indices == null
				? Array.from({ length: vertexCount }, (_, i) => i)
				: readAccessor(document, binary, primitive.indices, 1)

		const norm =
			primitive.attributes["NORMAL"] != null ? readAccessor(document, binary, primitive.attributes["NORMAL"]!, 3) : null

		const col = readGLTFPrimitiveColors(document, binary, primitive, vertexCount)

		if (norm) {
			anyNormals = true
		}

		if (col) {
			anyColors = true
		}

		totalVertices += vertexCount
		totalIndices += idx.length

		return { pos, vertexCount, idx, norm, col }
	})

	const positions = new Float32Array(totalVertices * 3)
	const indices = new Uint32Array(totalIndices)
	const normals = anyNormals ? new Float32Array(totalVertices * 3) : undefined
	const colors = anyColors ? new Uint8Array(totalVertices * 4) : undefined

	let vertexOffset = 0
	let indexOffset = 0

	for (const part of decoded) {
		for (let i = 0; i < part.vertexCount; i++) {
			const dst = (vertexOffset + i) * 3
			positions[dst] = part.pos[i * 3]!
			positions[dst + 1] = -part.pos[i * 3 + 2]!
			positions[dst + 2] = part.pos[i * 3 + 1]!

			if (normals) {
				if (part.norm) {
					normals[dst] = part.norm[i * 3]!
					normals[dst + 1] = -part.norm[i * 3 + 2]!
					normals[dst + 2] = part.norm[i * 3 + 1]!
				} else {
					normals[dst + 2] = 1
				}
			}

			if (colors) {
				const cDst = (vertexOffset + i) * 4

				if (part.col) {
					colors.set(part.col.subarray(i * 4, i * 4 + 4), cDst)
				} else {
					colors[cDst] = COLOR_BYTE_MAX
					colors[cDst + 1] = COLOR_BYTE_MAX
					colors[cDst + 2] = COLOR_BYTE_MAX
					colors[cDst + 3] = COLOR_BYTE_MAX
				}
			}
		}

		for (const idx of part.idx) {
			indices[indexOffset++] = vertexOffset + idx
		}

		vertexOffset += part.vertexCount
	}

	return {
		positions,
		indices,
		...(normals ? { normals } : {}),
		...(colors ? { colors } : {}),
	}
}

/**
 * Meters per degree of latitude and, at the equator, of longitude, as hrt's footprint test uses them.
 */
const METERS_PER_DEGREE_LATITUDE = 110_540
const METERS_PER_DEGREE_LONGITUDE = 111_320

/**
 * The `[west, south, east, north]` square that encloses a landmark's suppression circle.
 */
export function landmarkBounds({
	anchor: [longitude, latitude],
	suppressRadius,
}: Landmark): [number, number, number, number] {
	const dLongitude = suppressRadius / (METERS_PER_DEGREE_LONGITUDE * Math.cos((latitude * Math.PI) / 180))
	const dLatitude = suppressRadius / METERS_PER_DEGREE_LATITUDE

	return [longitude - dLongitude, latitude - dLatitude, longitude + dLongitude, latitude + dLatitude]
}

/**
 * The landmark whose suppression radius contains a point, or `null` when none does.
 *
 * hrt's `is_modeled_landmark` applies the same test to a footprint's centroid.
 */
export function landmarkCovering(landmarks: readonly Landmark[], longitude: number, latitude: number): Landmark | null {
	for (const landmark of landmarks) {
		const [anchorLongitude, anchorLatitude] = landmark.anchor
		const dx = (longitude - anchorLongitude) * METERS_PER_DEGREE_LONGITUDE * Math.cos((anchorLatitude * Math.PI) / 180)
		const dy = (latitude - anchorLatitude) * METERS_PER_DEGREE_LATITUDE

		if (Math.hypot(dx, dy) <= landmark.suppressRadius) return landmark
	}

	return null
}
