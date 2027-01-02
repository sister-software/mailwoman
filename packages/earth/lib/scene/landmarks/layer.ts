// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Dedicated WebGL2 custom layer drawing procedural and GLB v1/v2 landmark meshes with
 * terrain-aware elevation seating, horizon mist, solar lighting, pitch-accordion sync,
 * byte-budgeted LRU caching, LOD hysteresis, and loaded-only suppression callbacks.
 */

import type { ResolvedSceneLook } from "@mailwoman/cartographer/look"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"
import type { LandmarkDropResult } from "@mailwoman/maplibre-scene-controls/landmarks-control"
import { type LatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { mercatorMetersPerWorldUnit } from "@mailwoman/spatial/projection/web-mercator"
import {
	isGLBLandmark,
	type Landmark,
	type LandmarkMesh,
	LandmarkModelFormat,
	readLandmarkMesh,
} from "@mailwoman/structures/landmarks"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl"

import type { BridgeHeightSampler } from "../bridges/height-sampler.ts"
import {
	applyResolvedLookToCompactBuildings,
	createDefaultCompactBuildingLook,
} from "../compact-buildings/look-uniforms.ts"
import { computeMapSceneHorizon } from "../horizon-haze/pitch.ts"
import { DEFAULT_LANDMARK_GPU_BUDGET_BYTES, LandmarkModelCache } from "../landmark-cache.ts"
import { cameraMercatorPosition, mercatorWorld } from "../mercator-world.ts"
import { type SceneMesh, tokyoSkytreeMesh, tokyoTowerMesh } from "../meshes.ts"
import { pitchAccordionFactor } from "../vector-buildings/occlusion.ts"
import { estimateLandmarkProjectedPixels, resolveLandmarkElevationM, selectLandmarkLOD } from "./placement.ts"
import { type ResolvedLandmarkRequest, shouldSuppressRetryAfterFailure } from "./runtime-catalog.ts"
import { type LandmarkProgram, linkLandmarkProgram } from "./shader.ts"

/**
 * MapLibre style layer ID for the WebGL2 landmarks custom layer.
 */
export const LANDMARKS_LAYER_ID = "earth-landmarks"

const LANDMARK_MIN_ZOOM = 12
const MAX_PROJECTION_TRANSITION = 0.01
const MAX_RESIDENT_LANDMARKS = 64
const MAX_CONCURRENT_GLB_FETCHES = 6
const DEG_TO_RAD = Math.PI / 180
const FULL_ALPHA = 255
const HTTP_GONE = 410
const POSITION_COMPONENTS = 3
const COLOR_COMPONENTS = 4
const BYTES_PER_FLOAT = 4
const MONUMENT_TRIANGLE_WARN_BUDGET = 15_000
const FLOATING_BASE_WARN_M = 0.25

function measureLandmarkMesh(mesh: LandmarkMesh): LandmarkDropResult {
	let minX = Infinity
	let maxX = -Infinity
	let minY = Infinity
	let maxY = -Infinity
	let minZ = Infinity
	let maxZ = -Infinity

	for (let i = 0; i < mesh.positions.length; i += 3) {
		const x = mesh.positions[i]!
		const y = mesh.positions[i + 1]!
		const z = mesh.positions[i + 2]!
		minX = Math.min(minX, x)
		maxX = Math.max(maxX, x)
		minY = Math.min(minY, y)
		maxY = Math.max(maxY, y)
		minZ = Math.min(minZ, z)
		maxZ = Math.max(maxZ, z)
	}

	const triangleCount = Math.floor(mesh.indices.length / 3)
	const vertexCount = Math.floor(mesh.positions.length / 3)
	const widthM = Number.isFinite(minX) ? maxX - minX : 0
	const depthM = Number.isFinite(minY) ? maxY - minY : 0
	const heightM = Number.isFinite(minZ) ? maxZ - minZ : 0
	const minZM = Number.isFinite(minZ) ? minZ : 0
	const warnings: string[] = []

	if (!mesh.colors) {
		warnings.push("Missing COLOR_0 vertex colors.")
	}

	if (triangleCount > MONUMENT_TRIANGLE_WARN_BUDGET) {
		warnings.push(`Triangle count (${triangleCount}) exceeds ${MONUMENT_TRIANGLE_WARN_BUDGET}.`)
	}

	if (minZM > FLOATING_BASE_WARN_M) {
		warnings.push(`Base sits ${minZM.toFixed(2)} m above ground (add foundation skirt <= 0 m).`)
	}

	return {
		triangleCount,
		vertexCount,
		widthM,
		depthM,
		heightM,
		minZM,
		hasVertexColor: mesh.colors !== null,
		warnings,
	}
}

const PROCEDURAL_MESH_BUILDERS: Readonly<Record<string, () => SceneMesh>> = {
	"tokyo-tower": tokyoTowerMesh,
	"tokyo-skytree": tokyoSkytreeMesh,
}

interface GPULandmarkMesh {
	readonly vao: WebGLVertexArrayObject
	readonly buffers: WebGLBuffer[]
	readonly indexCount: number
	readonly hasVertexColor: boolean
	readonly bytes: number
	readonly path: string
}

/**
 * Multiplies `mercatorToClip` (float64) by the local ENU-to-Mercator matrix into `out`.
 */
function composeENUToClip(
	mercatorToClip: ArrayLike<number>,
	anchorMercX: number,
	anchorMercY: number,
	baseElevM: number,
	metersToMerc: number,
	out: Float32Array
): void {
	const m0 = mercatorToClip[0]!
	const m1 = mercatorToClip[1]!
	const m2 = mercatorToClip[2]!
	const m3 = mercatorToClip[3]!
	const m4 = mercatorToClip[4]!
	const m5 = mercatorToClip[5]!
	const m6 = mercatorToClip[6]!
	const m7 = mercatorToClip[7]!
	const m8 = mercatorToClip[8]!
	const m9 = mercatorToClip[9]!
	const m10 = mercatorToClip[10]!
	const m11 = mercatorToClip[11]!
	const m12 = mercatorToClip[12]!
	const m13 = mercatorToClip[13]!
	const m14 = mercatorToClip[14]!
	const m15 = mercatorToClip[15]!

	const az = baseElevM * metersToMerc

	// Column 0: +east (+x in Mercator)
	out[0] = m0 * metersToMerc
	out[1] = m1 * metersToMerc
	out[2] = m2 * metersToMerc
	out[3] = m3 * metersToMerc
	// Column 1: +north (-y in Mercator)
	out[4] = -m4 * metersToMerc
	out[5] = -m5 * metersToMerc
	out[6] = -m6 * metersToMerc
	out[7] = -m7 * metersToMerc
	// Column 2: +up (+z in Mercator)
	out[8] = m8 * metersToMerc
	out[9] = m9 * metersToMerc
	out[10] = m10 * metersToMerc
	out[11] = m11 * metersToMerc
	// Column 3: anchor translation in float64
	out[12] = m0 * anchorMercX + m4 * anchorMercY + m8 * az + m12
	out[13] = m1 * anchorMercX + m5 * anchorMercY + m9 * az + m13
	out[14] = m2 * anchorMercX + m6 * anchorMercY + m10 * az + m14
	out[15] = m3 * anchorMercX + m7 * anchorMercY + m11 * az + m15
}

function uploadLandmarkMesh(gl: WebGL2RenderingContext, mesh: LandmarkMesh, path: string): GPULandmarkMesh {
	const vertexCount = mesh.positions.length / POSITION_COMPONENTS
	const normals = mesh.normals ?? new Float32Array(vertexCount * POSITION_COMPONENTS)
	const hasVertexColor = mesh.colors != null
	const colors = mesh.colors ?? new Uint8Array(vertexCount * COLOR_COMPONENTS).fill(FULL_ALPHA)

	const vao = gl.createVertexArray()!
	gl.bindVertexArray(vao)

	const posBuf = gl.createBuffer()!
	gl.bindBuffer(gl.ARRAY_BUFFER, posBuf)
	gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW)
	gl.enableVertexAttribArray(0)
	gl.vertexAttribPointer(0, POSITION_COMPONENTS, gl.FLOAT, false, 0, 0)

	const normBuf = gl.createBuffer()!
	gl.bindBuffer(gl.ARRAY_BUFFER, normBuf)
	gl.bufferData(gl.ARRAY_BUFFER, normals, gl.STATIC_DRAW)
	gl.enableVertexAttribArray(1)
	gl.vertexAttribPointer(1, POSITION_COMPONENTS, gl.FLOAT, false, 0, 0)

	const colBuf = gl.createBuffer()!
	gl.bindBuffer(gl.ARRAY_BUFFER, colBuf)
	gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW)
	gl.enableVertexAttribArray(2)
	gl.vertexAttribPointer(2, COLOR_COMPONENTS, gl.UNSIGNED_BYTE, true, 0, 0)

	const idxBuf = gl.createBuffer()!
	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf)
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW)

	gl.bindVertexArray(null)

	const bytes =
		mesh.positions.byteLength +
		normals.byteLength +
		colors.byteLength +
		mesh.indices.byteLength +
		vertexCount * BYTES_PER_FLOAT

	return {
		vao,
		buffers: [posBuf, normBuf, colBuf, idxBuf],
		indexCount: mesh.indices.length,
		hasVertexColor,
		bytes,
		path,
	}
}

function sceneMeshToLandmarkMesh(sceneMesh: SceneMesh): LandmarkMesh {
	const positions = sceneMesh.attributes.positions.value
	const normals = sceneMesh.attributes.normals.value
	const rgb = sceneMesh.attributes.colors.value
	const count = positions.length / POSITION_COMPONENTS
	const colors = new Uint8Array(count * COLOR_COMPONENTS)

	for (let i = 0; i < count; i++) {
		colors[i * 4] = Math.round(Math.max(0, Math.min(1, rgb[i * 3] ?? 1)) * FULL_ALPHA)
		colors[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, rgb[i * 3 + 1] ?? 1)) * FULL_ALPHA)
		colors[i * 4 + 2] = Math.round(Math.max(0, Math.min(1, rgb[i * 3 + 2] ?? 1)) * FULL_ALPHA)
		colors[i * 4 + 3] = FULL_ALPHA
	}

	return {
		positions,
		normals,
		colors,
		indices: sceneMesh.indices.value,
	}
}

function landmarkPriorityScore(landmark: Landmark, rawBounds: LatLonBounds): number {
	const centerLon = (rawBounds.minLon + rawBounds.maxLon) * 0.5
	const centerLat = (rawBounds.minLat + rawBounds.maxLat) * 0.5
	const ring = landmark.suppressBridgeCorridor?.length ? landmark.suppressBridgeCorridor : landmark.suppressPolygon
	let minLon = landmark.anchor[0]
	let maxLon = landmark.anchor[0]
	let minLat = landmark.anchor[1]
	let maxLat = landmark.anchor[1]

	if (ring?.length) {
		for (const [lon, lat] of ring) {
			minLon = Math.min(minLon, lon)
			maxLon = Math.max(maxLon, lon)
			minLat = Math.min(minLat, lat)
			maxLat = Math.max(maxLat, lat)
		}
	}

	const dx = centerLon < minLon ? minLon - centerLon : centerLon > maxLon ? centerLon - maxLon : 0
	const dy = centerLat < minLat ? minLat - centerLat : centerLat > maxLat ? centerLat - maxLat : 0
	const distDeg = Math.hypot(dx, dy)

	const inViewport =
		maxLon >= rawBounds.minLon &&
		minLon <= rawBounds.maxLon &&
		maxLat >= rawBounds.minLat &&
		minLat <= rawBounds.maxLat

	const isBridge = Boolean(landmark.suppressBridgeCorridor?.length)

	return (inViewport ? 0 : 10) + (isBridge ? 0 : 1) + distDeg
}

const MIN_VIEW_PADDING_DEG = 0.012

function expandedBounds(map: MapLibreMap): LatLonBounds {
	const bounds = map.getBounds()
	const dLon = Math.max((bounds.getEast() - bounds.getWest()) * 0.5, MIN_VIEW_PADDING_DEG)
	const dLat = Math.max((bounds.getNorth() - bounds.getSouth()) * 0.5, MIN_VIEW_PADDING_DEG)

	return {
		minLon: bounds.getWest() - dLon,
		maxLon: bounds.getEast() + dLon,
		minLat: bounds.getSouth() - dLat,
		maxLat: bounds.getNorth() + dLat,
	}
}

export interface LandmarksLayerOptions {
	readonly landmarks: readonly Landmark[]
	readonly resolveModelURL: (path: string) => string
	readonly resolveModelRequest?: (landmark: Landmark, path: string) => Promise<ResolvedLandmarkRequest>
	readonly onLoadedChange: (loaded: readonly Landmark[], viewBounds: LatLonBounds) => void
	readonly heightSampler?: BridgeHeightSampler
	readonly gpuBudgetBytes?: number
	readonly fetchImpl?: typeof fetch
}

export class LandmarksLayer implements CustomLayerInterface {
	readonly id = LANDMARKS_LAYER_ID
	readonly type = "custom"
	readonly renderingMode = "3d"

	#landmarks: readonly Landmark[]
	readonly #resolveModelURL: (path: string) => string
	readonly #resolveModelRequest: ((landmark: Landmark, path: string) => Promise<ResolvedLandmarkRequest>) | null
	readonly #onLoadedChange: (loaded: readonly Landmark[], viewBounds: LatLonBounds) => void
	readonly #heightSampler: BridgeHeightSampler | null
	readonly #fetchImpl: typeof fetch
	readonly #cache: LandmarkModelCache<GPULandmarkMesh>
	readonly #procedural = new Map<string, GPULandmarkMesh>()
	readonly #previewOverrides = new Map<string, { readonly gpu: GPULandmarkMesh; visible: boolean }>()
	readonly #forcedLODByID = new Map<string, number>()
	readonly #inFlight = new Map<string, { readonly path: string; readonly generation: number }>()
	readonly #failedPaths = new Set<string>()
	readonly #mvp = new Float32Array(16)
	#generation = 0
	#look = createDefaultCompactBuildingLook()
	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#program: LandmarkProgram | null = null
	#lastReportedKey: string | null = null

	constructor(options: LandmarksLayerOptions) {
		this.#landmarks = options.landmarks
		this.#resolveModelURL = options.resolveModelURL
		this.#resolveModelRequest = options.resolveModelRequest ?? null
		this.#onLoadedChange = options.onLoadedChange
		this.#heightSampler = options.heightSampler ?? null
		this.#fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis)

		this.#cache = new LandmarkModelCache<GPULandmarkMesh>(
			MAX_RESIDENT_LANDMARKS,
			options.gpuBudgetBytes ?? DEFAULT_LANDMARK_GPU_BUDGET_BYTES,
			(_id, gpu) => {
				if (this.#gl) {
					this.#disposeGPU(this.#gl, gpu)
				}
			}
		)
	}

	/**
	 * Uploads a local Look Dev preview `.glb` override for `landmarkID`, disposing any prior preview mesh.
	 */
	setPreviewOverride(landmarkID: string, glbBytes: Uint8Array): LandmarkDropResult {
		const mesh = readLandmarkMesh(glbBytes)
		const metrics = measureLandmarkMesh(mesh)
		const gl = this.#gl

		if (!gl) {
			throw new Error("Landmarks layer is not attached to a WebGL2 context.")
		}

		const existing = this.#previewOverrides.get(landmarkID)

		if (existing) {
			this.#disposeGPU(gl, existing.gpu)
		}

		const gpu = uploadLandmarkMesh(gl, mesh, `preview://${landmarkID}`)
		this.#previewOverrides.set(landmarkID, { gpu, visible: true })
		this.#map?.triggerRepaint()

		return metrics
	}

	/**
	 * Toggles visibility of an uploaded Look Dev preview override for instant before/after comparison.
	 */
	setPreviewOverrideVisible(landmarkID: string, visible: boolean): void {
		const entry = this.#previewOverrides.get(landmarkID)

		if (!entry) return
		entry.visible = visible
		this.#map?.triggerRepaint()
	}

	/**
	 * Removes and disposes a Look Dev preview override, restoring the catalog landmark mesh.
	 */
	clearPreviewOverride(landmarkID: string): void {
		const entry = this.#previewOverrides.get(landmarkID)

		if (!entry) return

		if (this.#gl) {
			this.#disposeGPU(this.#gl, entry.gpu)
		}

		this.#previewOverrides.delete(landmarkID)
		this.#map?.triggerRepaint()
	}

	/**
	 * Forces a specific LOD index for `landmarkID`, or restores auto selection when `null`.
	 */
	setForcedLOD(landmarkID: string, lodIndex: number | null): void {
		if (lodIndex === null) {
			this.#forcedLODByID.delete(landmarkID)
		} else {
			this.#forcedLODByID.set(landmarkID, lodIndex)
		}

		this.#map?.triggerRepaint()
	}

	/**
	 * Replaces the active landmark set under a new generation token.
	 *
	 * Immediately disposes GPU geometry for any removed, withdrawn, or revised landmark,
	 * ignores stale in-flight fetches from prior generations, resets generation-scoped failure
	 * records, and triggers a repaint so building suppressions and credits update immediately.
	 */
	setLandmarks(nextLandmarks: readonly Landmark[]): void {
		const previousByID = new Map(this.#landmarks.map((entry) => [entry.id, entry]))
		const nextByID = new Map(nextLandmarks.map((entry) => [entry.id, entry]))
		const gl = this.#gl

		this.#generation += 1
		this.#failedPaths.clear()

		for (const [id, prev] of previousByID) {
			const next = nextByID.get(id)

			const changed =
				!next ||
				next.policyRevision !== prev.policyRevision ||
				next.distribution !== prev.distribution ||
				next.model.format !== prev.model.format ||
				(isGLBLandmark(prev) && isGLBLandmark(next) && prev.model.path !== next.model.path)

			if (!changed) continue

			this.#inFlight.delete(id)
			const gpu = this.#cache.delete(id)

			if (gpu && gl) {
				this.#disposeGPU(gl, gpu)
			}

			const proceduralGPU = this.#procedural.get(id)

			if (proceduralGPU) {
				if (gl) {
					this.#disposeGPU(gl, proceduralGPU)
				}

				this.#procedural.delete(id)
			}
		}

		this.#landmarks = nextLandmarks

		if (gl) {
			for (const landmark of this.#landmarks) {
				if (landmark.model.format !== LandmarkModelFormat.Procedural) continue

				if (this.#procedural.has(landmark.id)) continue
				const builder = PROCEDURAL_MESH_BUILDERS[landmark.id]

				if (!builder) continue
				this.#procedural.set(landmark.id, uploadLandmarkMesh(gl, sceneMeshToLandmarkMesh(builder()), landmark.id))
			}
		}

		this.#lastReportedKey = null

		if (this.#map) {
			const viewBounds = expandedBounds(this.#map)

			const stillLoaded = this.#landmarks.filter((entry) =>
				entry.model.format === LandmarkModelFormat.Procedural
					? this.#procedural.has(entry.id)
					: this.#cache.get(entry.id) != null
			)

			this.#reportLoaded(stillLoaded, viewBounds)
			this.#map.triggerRepaint()
		}
	}

	/**
	 * Current catalog generation number, exposed for deterministic unit tests.
	 */
	get generation(): number {
		return this.#generation
	}

	setSceneLook(look: ResolvedSceneLook): void {
		applyResolvedLookToCompactBuildings(this.#look, look)
		this.#map?.triggerRepaint()
	}

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
		if (!(gl instanceof WebGL2RenderingContext)) return
		this.#map = map
		this.#gl = gl
		this.#program = linkLandmarkProgram(gl)

		for (const landmark of this.#landmarks) {
			if (landmark.model.format !== LandmarkModelFormat.Procedural) continue
			const builder = PROCEDURAL_MESH_BUILDERS[landmark.id]

			if (!builder) continue
			this.#procedural.set(landmark.id, uploadLandmarkMesh(gl, sceneMeshToLandmarkMesh(builder()), landmark.id))
		}
	}

	onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
		if (gl instanceof WebGL2RenderingContext) {
			for (const gpu of this.#procedural.values()) {
				this.#disposeGPU(gl, gpu)
			}

			for (const landmark of this.#landmarks) {
				const gpu = this.#cache.delete(landmark.id)

				if (gpu) {
					this.#disposeGPU(gl, gpu)
				}
			}

			for (const entry of this.#previewOverrides.values()) {
				this.#disposeGPU(gl, entry.gpu)
			}

			if (this.#program) {
				gl.deleteProgram(this.#program.program)
			}
		}

		this.#generation += 1
		this.#procedural.clear()
		this.#previewOverrides.clear()
		this.#forcedLODByID.clear()
		this.#cache.clear()
		this.#inFlight.clear()
		this.#failedPaths.clear()
		this.#lastReportedKey = null
		this.#program = null
		this.#gl = null
		this.#map = null
	}

	#disposeGPU(gl: WebGL2RenderingContext, gpu: GPULandmarkMesh): void {
		gl.deleteVertexArray(gpu.vao)

		for (const buffer of gpu.buffers) {
			gl.deleteBuffer(buffer)
		}
	}

	#loadGLB(landmark: Landmark, path: string, protectedIDs: ReadonlySet<string>): void {
		const generation = this.#generation
		const active = this.#inFlight.get(landmark.id)

		if (
			(active && active.path === path && active.generation === generation) ||
			this.#failedPaths.has(path) ||
			this.#inFlight.size >= MAX_CONCURRENT_GLB_FETCHES
		) {
			return
		}

		this.#inFlight.set(landmark.id, { path, generation })

		if (!this.#cache.has(landmark.id)) {
			this.#cache.markLoading(landmark.id)
		}

		const requestPromise: Promise<ResolvedLandmarkRequest> = this.#resolveModelRequest
			? this.#resolveModelRequest(landmark, path)
			: Promise.resolve({ url: this.#resolveModelURL(path) })

		let failureStatus: number | null = null

		void requestPromise
			.then((request) => this.#fetchImpl(request.url, request.init))
			.then((response) => {
				if (!response.ok) {
					failureStatus = response.status
					throw new Error(`${path} answered ${response.status}`)
				}

				return response.arrayBuffer()
			})
			.then((buffer) => {
				// Discard stale responses if the landmark was withdrawn or catalog generation changed mid-flight.
				if (this.#generation !== generation) return

				const gl = this.#gl

				if (!gl || !this.#landmarks.some((entry) => entry.id === landmark.id)) return

				const mesh = readLandmarkMesh(new Uint8Array(buffer))
				const uploaded = uploadLandmarkMesh(gl, mesh, path)
				const previous = this.#cache.get(landmark.id)
				this.#cache.setLoaded(landmark.id, uploaded, protectedIDs, uploaded.bytes)

				if (previous) {
					this.#disposeGPU(gl, previous)
				}

				this.#map?.triggerRepaint()
			})
			.catch((error: unknown) => {
				if (this.#generation !== generation) return

				if (shouldSuppressRetryAfterFailure(failureStatus)) {
					this.#failedPaths.add(path)
				}

				// On 410 Gone withdrawal, immediately dispose any resident GPU mesh for this landmark.
				if (failureStatus === HTTP_GONE) {
					const resident = this.#cache.delete(landmark.id)

					if (resident && this.#gl) {
						this.#disposeGPU(this.#gl, resident)
					}
				} else if (this.#cache.get(landmark.id) === null) {
					// Ensure a failed fetch doesn't leave a stale slot blocking base-footprint fallback.
					this.#cache.delete(landmark.id)
				}

				console.warn(`[mailwoman earth] landmark ${landmark.id} (${path}) failed to load`, error)

				this.#map?.triggerRepaint()
			})
			.finally(() => {
				const current = this.#inFlight.get(landmark.id)

				if (current && current.path === path && current.generation === generation) {
					this.#inFlight.delete(landmark.id)
				}
			})
	}

	render(gl: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput): void {
		const map = this.#map
		const program = this.#program

		if (!map || !program || !(gl instanceof WebGL2RenderingContext)) return

		const projection = args.defaultProjectionData
		const zoom = map.getZoom()
		const viewBounds = expandedBounds(map)

		if (zoom < LANDMARK_MIN_ZOOM || projection.projectionTransition > MAX_PROJECTION_TRANSITION) {
			this.#reportLoaded([], viewBounds)

			return
		}

		const bounds = map.getBounds()

		const rawBounds: LatLonBounds = {
			minLon: bounds.getWest(),
			maxLon: bounds.getEast(),
			minLat: bounds.getSouth(),
			maxLat: bounds.getNorth(),
		}

		// Prioritize in-viewport and bridge landmarks by bbox distance before loading or evicting.
		const nearLandmarks = this.#landmarks
			.filter((landmark) => latLonBoundsContain(viewBounds, landmark.anchor[1], landmark.anchor[0]))
			.toSorted((a, b) => landmarkPriorityScore(a, rawBounds) - landmarkPriorityScore(b, rawBounds))
			.slice(0, MAX_RESIDENT_LANDMARKS)

		const nearIDs = new Set(nearLandmarks.map((entry) => entry.id))
		const drawable: Array<{ readonly landmark: Landmark; readonly gpu: GPULandmarkMesh }> = []

		for (const landmark of nearLandmarks) {
			const preview = this.#previewOverrides.get(landmark.id)

			if (preview?.visible) {
				drawable.push({ landmark, gpu: preview.gpu })

				continue
			}

			if (landmark.model.format === LandmarkModelFormat.Procedural) {
				const gpu = this.#procedural.get(landmark.id)

				if (gpu) {
					drawable.push({ landmark, gpu })
				}

				continue
			}

			if (!isGLBLandmark(landmark)) continue

			const resident = this.#cache.get(landmark.id) ?? null
			const forcedLOD = this.#forcedLODByID.get(landmark.id)

			const forcedPath =
				forcedLOD !== undefined && landmark.model.lods?.length
					? (landmark.model.lods[Math.max(0, Math.min(forcedLOD, landmark.model.lods.length - 1))]?.path ??
						landmark.model.path)
					: null

			const projectedPx = estimateLandmarkProjectedPixels(landmark, zoom)
			const desiredPath = forcedPath ?? selectLandmarkLOD(landmark, projectedPx, resident?.path ?? null)

			if (resident) {
				this.#cache.touch(landmark.id)
				drawable.push({ landmark, gpu: resident })
			}

			if (desiredPath && resident?.path !== desiredPath) {
				this.#loadGLB(landmark, desiredPath, nearIDs)
			}
		}

		this.#cache.evictOverflow(nearIDs)

		this.#reportLoaded(
			drawable.map((entry) => entry.landmark),
			viewBounds
		)

		if (!drawable.length) return

		const pitchDeg = map.getPitch()
		const pitchExpand = pitchAccordionFactor(pitchDeg, this.#look.pitchAccordion)
		this.#heightSampler?.setPitchExpand(pitchExpand)

		const fog = computeMapSceneHorizon(map, {
			hazeStartRatio: this.#look.hazeStartRatio,
			hazeStrength: this.#look.hazeStrength,
		})

		const cam = cameraMercatorPosition(map, args.fov)
		const camMercX = cam.x
		const camMercY = cam.y
		const camAltM = cam.altitudeMeters
		const uniform = (name: string) => program.uniforms.get(name) ?? null

		gl.useProgram(program.program)
		gl.enable(gl.DEPTH_TEST)
		gl.depthFunc(gl.LEQUAL)
		gl.depthMask(true)
		gl.disable(gl.BLEND)
		gl.enable(gl.CULL_FACE)
		gl.cullFace(gl.BACK)
		gl.frontFace(gl.CCW)

		gl.uniform1f(uniform("u_pitch_expand"), pitchExpand)
		gl.uniform1f(uniform("u_height_scale"), 1)
		gl.uniform3fv(uniform("u_sun_dir"), this.#look.sunDir)
		gl.uniform3fv(uniform("u_shadow_color"), this.#look.shadowColor)
		gl.uniform3fv(uniform("u_midtone_color"), this.#look.midtoneColor)
		gl.uniform3fv(uniform("u_key_color"), this.#look.keyColor)
		gl.uniform1f(uniform("u_wrap_bias"), this.#look.wrapBias)
		gl.uniform1f(uniform("u_wrap_scale"), this.#look.wrapScale)
		gl.uniform1f(uniform("u_fog_start_m"), fog.fogStartM)
		gl.uniform1f(uniform("u_fog_end_m"), fog.fogEndM)
		gl.uniform1f(uniform("u_fog_power"), fog.fogPower)
		gl.uniform1f(uniform("u_fog_strength"), fog.fogStrength)
		gl.uniform3fv(uniform("u_haze_color"), this.#look.hazeRGB)

		for (const { landmark, gpu } of drawable) {
			const [anchorX, anchorY] = mercatorWorld(landmark.anchor[0], landmark.anchor[1])
			const metersPerWorld = mercatorMetersPerWorldUnit(landmark.anchor[1])
			const metersToMerc = 1 / metersPerWorld

			const baseElevM = resolveLandmarkElevationM(
				map,
				landmark.anchor,
				landmark.elevationOffsetM ?? 0,
				landmark.elevationReference
			)

			composeENUToClip(projection.fallbackMatrix, anchorX, anchorY, baseElevM, metersToMerc, this.#mvp)

			const yawRad = landmark.yaw * DEG_TO_RAD
			const fallbackRGB = hexToLinearRGB(landmark.color ?? "#d8d4cc")
			const camRelEastM = (camMercX - anchorX) * metersPerWorld
			const camRelNorthM = -(camMercY - anchorY) * metersPerWorld
			const camRelUpM = camAltM - baseElevM

			gl.uniformMatrix4fv(uniform("u_mvp"), false, this.#mvp)
			gl.uniform2f(uniform("u_yaw_sin_cos"), Math.sin(yawRad), Math.cos(yawRad))
			gl.uniform3fv(uniform("u_fallback_color"), fallbackRGB)
			gl.uniform1f(uniform("u_use_vertex_color"), gpu.hasVertexColor ? 1 : 0)
			gl.uniform3f(uniform("u_camera_rel_m"), camRelEastM, camRelNorthM, camRelUpM)

			gl.bindVertexArray(gpu.vao)
			gl.drawElements(gl.TRIANGLES, gpu.indexCount, gl.UNSIGNED_INT, 0)
		}

		gl.disable(gl.CULL_FACE)
		gl.bindVertexArray(null)
	}

	#reportLoaded(loaded: readonly Landmark[], viewBounds: LatLonBounds): void {
		const key = loaded
			.map((entry) => entry.id)
			.toSorted()
			.join(",")

		if (key === this.#lastReportedKey) return
		this.#lastReportedKey = key
		this.#onLoadedChange(loaded, viewBounds)
	}
}
