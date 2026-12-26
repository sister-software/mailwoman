// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Earth-to-Blender marketing scene exporter CLI.
 *
 * Converts an Earth Screenshot Mode `.scene-request.json` spec, Earth permalink URL,
 * or explicit geographic coordinates into a local-metric ENU `.glb` scene
 * and companion `.scene.meta.json` sidecar with dynamic dataset attributions.
 *
 * Usage:
 *   node packages/earth/tools/scene-export/export-blender.run.ts \
 *     --spec earth-40.7527--73.9772-z16.5-widescreen.scene-request.json --out midtown
 */

import {
	DEFAULT_VERTICAL_FOV_DEG,
	LOOK_PRESETS,
	type LookBuildingsConfig,
	type LookConfig,
	LookPresetName,
} from "@mailwoman/cartographer/look"
import { parseLookConfigJSON } from "@mailwoman/cartographer/look/schema"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { writeLocalBuffer, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { parseJSONStrict, prettyJSON } from "@mailwoman/core/values/json"
import landmarksData from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import { isGLBLandmark, type Landmark, landmarkCovering, readLandmarkMesh } from "@mailwoman/structures/landmarks"

import type { EarthSceneRequestSpec } from "#panels/screenshot/scene-spec"
import {
	decodeBuildingTile,
	decodeOctahedralNormal,
	ROOF_STRIDE,
	TILE_EXTENT,
	TILE_ZOOM,
	WALL_STRIDE,
} from "#scene/compact-buildings/decode"

import {
	buildSceneMeta,
	computeDefaultExportRadius,
	computeEarthCameraGLTF,
	type EarthCameraInput,
	parseEarthPermalink,
} from "./camera.ts"
import {
	coveringTilesForRadius,
	createENUFrame,
	type ENUFrame,
	enuToGLTF,
	lngLatToENU,
	tileUnitToENU,
	tileUnitToLngLat,
} from "./enu.ts"
import { type GLBMaterialSpec, type GLBNodeSpec, type GLBPrimitiveSpec, writeGLB } from "./glb-writer.ts"
import { extractVectorSceneFromTiles } from "./mvt-extract.ts"
import {
	buildTerrainPrimitive,
	decodeTerrariumPNG,
	sampleTerrariumElevation,
	type TerrariumTileInput,
} from "./terrarium.ts"
import { SceneTilesetReader } from "./tileset-reader.ts"

const DEFAULT_MAX_TILES = 64
const DEFAULT_ASPECT_RATIO = 16 / 9
const DEFAULT_ZOOM = 16
const TERRAIN_TILE_ZOOM = 12
const VECTOR_TILE_ZOOM = 15
const OUTWARD_NORMAL_MIDPOINT = 128
const MIN_WALL_LENGTH_METERS = 0.05
const GROUND_CONTACT_BASE_THRESHOLD_METERS = 0.05
const FOUNDATION_SKIRT_METERS = 2
const MIN_LANDMARK_HEIGHT_METERS = 0.01
const TRIANGLE_VERTICES = 3
const DEG_TO_RAD = Math.PI / 180

interface RawTilePayload {
	readonly z: number
	readonly x: number
	readonly y: number
	readonly bytes: Uint8Array
}

const SCENE_MATERIALS: readonly GLBMaterialSpec[] = [
	{ name: "Terrain", baseColorFactor: [0.937, 0.929, 0.906, 1], roughnessFactor: 0.95 },
	{ name: "Ocean", baseColorFactor: [0.561, 0.855, 0.969, 1], roughnessFactor: 0.15 },
	{ name: "Coastline", baseColorFactor: [0.839, 0.957, 0.992, 1], roughnessFactor: 0.5, doubleSided: true },
	{ name: "Road_Expressway", baseColorFactor: [0.486, 0.514, 0.533, 1], roughnessFactor: 0.88, doubleSided: true },
	{ name: "Road_National", baseColorFactor: [0.486, 0.514, 0.533, 1], roughnessFactor: 0.88, doubleSided: true },
	{ name: "Road_Prefectural", baseColorFactor: [0.51, 0.537, 0.557, 1], roughnessFactor: 0.88, doubleSided: true },
	{ name: "Road_Local", baseColorFactor: [0.522, 0.549, 0.569, 1], roughnessFactor: 0.9, doubleSided: true },
	{ name: "Road_Service", baseColorFactor: [0.588, 0.612, 0.627, 1], roughnessFactor: 0.9, doubleSided: true },
	{ name: "Road_Bridge", baseColorFactor: [0.56, 0.58, 0.6, 1], roughnessFactor: 0.85, doubleSided: true },
	{ name: "Pier", baseColorFactor: [0.859, 0.859, 0.859, 1], roughnessFactor: 0.9, doubleSided: true },
	{ name: "Building_Wall", baseColorFactor: [1, 1, 1, 1], roughnessFactor: 0.9, doubleSided: true },
	{ name: "Building_Roof", baseColorFactor: [1, 1, 1, 1], roughnessFactor: 0.85, doubleSided: true },
	{ name: "Tree_Marker", baseColorFactor: [0.42, 0.65, 0.34, 1], roughnessFactor: 0.9, doubleSided: true },
	{ name: "Landmark", baseColorFactor: [0.88, 0.86, 0.82, 1], roughnessFactor: 0.7, doubleSided: true },
]

const MAT_INDEX = {
	terrain: 0,
	ocean: 1,
	coastline: 2,
	expressway: 3,
	national: 4,
	prefectural: 5,
	local: 6,
	service: 7,
	bridge: 8,
	pier: 9,
	buildingWall: 10,
	buildingRoof: 11,
	trees: 12,
	landmark: 13,
} as const

function buildBuildingsPrimitives(
	tiles: ReadonlyArray<{ readonly z: number; readonly x: number; readonly y: number; readonly bytes: Uint8Array }>,
	frame: ENUFrame,
	radiusMeters: number,
	activeLandmarks: readonly Landmark[],
	sampleElevation: (lonDeg: number, latDeg: number) => number,
	materialTones?: LookBuildingsConfig["materialTones"]
): readonly GLBPrimitiveSpec[] {
	const wallPos: number[] = []
	const wallNorm: number[] = []
	const wallCol: number[] = []
	const wallHeight: number[] = []
	const wallIdx: number[] = []
	const roofPos: number[] = []
	const roofNorm: number[] = []
	const roofCol: number[] = []
	const roofIdx: number[] = []

	for (const tile of tiles) {
		const decoded = decodeBuildingTile(tile.bytes.slice().buffer, tile.y, tile.z, materialTones, {
			includeBuildingSlices: true,
		})

		const wallsView = new DataView(decoded.walls)
		const roofView = new DataView(decoded.roofVertices)
		const slices = decoded.buildingSlices ?? []

		for (const slice of slices) {
			const [centroidLon, centroidLat] = tileUnitToLngLat(
				tile.z,
				tile.x,
				tile.y,
				slice.centroidX,
				slice.centroidY,
				TILE_EXTENT
			)

			// Seat every wall and roof of a building at one centroid ground elevation so hillsides never shear roofs.
			const groundElevM = sampleElevation(centroidLon, centroidLat)

			for (let i = slice.wallStart; i < slice.wallStart + slice.wallCount; i++) {
				const off = i * WALL_STRIDE
				const x0 = wallsView.getInt16(off, true)
				const y0 = wallsView.getInt16(off + 2, true)
				const x1 = wallsView.getInt16(off + 4, true)
				const y1 = wallsView.getInt16(off + 6, true)
				const rawBaseM = wallsView.getUint16(off + 8, true) * 0.1
				const rawTopM = wallsView.getUint16(off + 10, true) * 0.1

				const [midLon, midLat] = tileUnitToLngLat(tile.z, tile.x, tile.y, (x0 + x1) * 0.5, (y0 + y1) * 0.5, TILE_EXTENT)

				if (landmarkCovering(activeLandmarks, midLon, midLat)) continue

				// Add a downward foundation skirt only on ground-contacting walls so skybridges stay clean.
				const worldBaseM =
					groundElevM +
					(rawBaseM <= GROUND_CONTACT_BASE_THRESHOLD_METERS ? rawBaseM - FOUNDATION_SKIRT_METERS : rawBaseM)

				const worldTopM = groundElevM + rawTopM
				const p0Base = tileUnitToENU(tile.z, tile.x, tile.y, x0, y0, worldBaseM, frame, TILE_EXTENT)
				const p1Base = tileUnitToENU(tile.z, tile.x, tile.y, x1, y1, worldBaseM, frame, TILE_EXTENT)

				if (Math.hypot((p0Base[0] + p1Base[0]) * 0.5, (p0Base[1] + p1Base[1]) * 0.5) > radiusMeters) continue

				const dx = p1Base[0] - p0Base[0]
				const dy = p1Base[1] - p0Base[1]
				const len = Math.hypot(dx, dy)

				if (len < MIN_WALL_LENGTH_METERS || rawTopM <= rawBaseM) continue

				const p0Top = tileUnitToENU(tile.z, tile.x, tile.y, x0, y0, worldTopM, frame, TILE_EXTENT)
				const p1Top = tileUnitToENU(tile.z, tile.x, tile.y, x1, y1, worldTopM, frame, TILE_EXTENT)
				const sign = wallsView.getUint8(off + 39) < OUTWARD_NORMAL_MIDPOINT ? -1 : 1
				const nG = enuToGLTF((dy / len) * sign, (-dx / len) * sign, 0)
				const r = wallsView.getUint8(off + 12) / 255
				const g = wallsView.getUint8(off + 13) / 255
				const b = wallsView.getUint8(off + 14) / 255
				const base = wallPos.length / 3

				const corners = [
					enuToGLTF(p0Base[0], p0Base[1], p0Base[2]),
					enuToGLTF(p1Base[0], p1Base[1], p1Base[2]),
					enuToGLTF(p1Top[0], p1Top[1], p1Top[2]),
					enuToGLTF(p0Top[0], p0Top[1], p0Top[2]),
				]

				for (const c of corners) {
					wallPos.push(c[0], c[1], c[2])
					wallNorm.push(nG[0], nG[1], nG[2])
					wallCol.push(r, g, b, 1)
					wallHeight.push(rawTopM - rawBaseM)
				}

				wallIdx.push(base, base + 1, base + 2, base, base + 2, base + 3)
			}

			for (
				let tri = slice.roofIndexStart;
				tri < slice.roofIndexStart + slice.roofIndexCount;
				tri += TRIANGLE_VERTICES
			) {
				const verts = [decoded.roofIndices[tri]!, decoded.roofIndices[tri + 1]!, decoded.roofIndices[tri + 2]!]

				const pts = verts.map((v) => {
					const off = v * ROOF_STRIDE

					return tileUnitToENU(
						tile.z,
						tile.x,
						tile.y,
						roofView.getInt16(off, true),
						roofView.getInt16(off + 2, true),
						groundElevM + roofView.getUint16(off + 4, true) * 0.1,
						frame,
						TILE_EXTENT
					)
				})

				const cx = (pts[0]![0] + pts[1]![0] + pts[2]![0]) / 3
				const cy = (pts[0]![1] + pts[1]![1] + pts[2]![1]) / 3

				if (Math.hypot(cx, cy) > radiusMeters) continue

				const off0 = verts[0]! * ROOF_STRIDE

				const [lon0, lat0] = tileUnitToLngLat(
					tile.z,
					tile.x,
					tile.y,
					roofView.getInt16(off0, true),
					roofView.getInt16(off0 + 2, true),
					TILE_EXTENT
				)

				if (landmarkCovering(activeLandmarks, lon0, lat0)) continue

				const base = roofPos.length / 3

				for (let k = 0; k < TRIANGLE_VERTICES; k++) {
					const off = verts[k]! * ROOF_STRIDE
					const enu = pts[k]!
					const ptG = enuToGLTF(enu[0], enu[1], enu[2])
					const [nx, ny, nz] = decodeOctahedralNormal(roofView.getUint8(off + 11), roofView.getUint8(off + 15))
					const nG = enuToGLTF(nx, -ny, nz)

					roofPos.push(ptG[0], ptG[1], ptG[2])
					roofNorm.push(nG[0], nG[1], nG[2])

					roofCol.push(
						roofView.getUint8(off + 8) / 255,
						roofView.getUint8(off + 9) / 255,
						roofView.getUint8(off + 10) / 255,
						1
					)
				}

				roofIdx.push(base, base + 1, base + 2)
			}
		}
	}

	const primitives: GLBPrimitiveSpec[] = []

	if (wallIdx.length) {
		primitives.push({
			materialIndex: MAT_INDEX.buildingWall,
			positions: new Float32Array(wallPos),
			normals: new Float32Array(wallNorm),
			colors: new Float32Array(wallCol),
			indices: new Uint32Array(wallIdx),
			customAttributes: [{ name: "_HEIGHT_M", type: "SCALAR", values: new Float32Array(wallHeight) }],
		})
	}

	if (roofIdx.length) {
		primitives.push({
			materialIndex: MAT_INDEX.buildingRoof,
			positions: new Float32Array(roofPos),
			normals: new Float32Array(roofNorm),
			colors: new Float32Array(roofCol),
			indices: new Uint32Array(roofIdx),
		})
	}

	return primitives
}

function buildOceanPlanePrimitive(radiusMeters: number, originElevationM: number): GLBPrimitiveSpec {
	const span = radiusMeters * 1.4
	const seaLevelENU = -originElevationM
	const up = enuToGLTF(0, 0, 1)

	const pts = [
		enuToGLTF(-span, -span, seaLevelENU),
		enuToGLTF(span, -span, seaLevelENU),
		enuToGLTF(span, span, seaLevelENU),
		enuToGLTF(-span, span, seaLevelENU),
	]

	return {
		materialIndex: MAT_INDEX.ocean,
		positions: new Float32Array(pts.flat()),
		normals: new Float32Array([...up, ...up, ...up, ...up]),
		indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
	}
}

async function buildLandmarkNodes(
	reader: SceneTilesetReader,
	frame: ENUFrame,
	radiusMeters: number,
	sampleElevation: (lonDeg: number, latDeg: number) => number
): Promise<{ readonly nodes: GLBNodeSpec[]; readonly active: Landmark[] }> {
	const allLandmarks = landmarksData as Landmark[]
	const active: Landmark[] = []
	const nodes: GLBNodeSpec[] = []

	for (const lm of allLandmarks) {
		const groundElevM = sampleElevation(lm.anchor[0], lm.anchor[1])
		const [e, n, groundU] = lngLatToENU(lm.anchor[0], lm.anchor[1], groundElevM, frame)

		if (Math.hypot(e, n) > radiusMeters + lm.suppressRadius) continue

		active.push(lm)

		if (!isGLBLandmark(lm)) continue

		const glbBytes = await reader.readLandmarkGLB(lm.model.path)

		if (!glbBytes) continue

		const mesh = readLandmarkMesh(glbBytes)
		const vertCount = mesh.positions.length / 3
		let maxZ = 0

		for (let i = 2; i < mesh.positions.length; i += 3) {
			maxZ = Math.max(maxZ, mesh.positions[i]!)
		}

		const scale = maxZ > MIN_LANDMARK_HEIGHT_METERS ? lm.height / maxZ : 1
		const yawRad = -lm.yaw * DEG_TO_RAD
		const cosY = Math.cos(yawRad)
		const sinY = Math.sin(yawRad)
		const gltfPos = new Float32Array(mesh.positions.length)
		const gltfNorm = new Float32Array(mesh.positions.length)

		for (let v = 0; v < vertCount; v++) {
			const lx = mesh.positions[v * 3]! * scale
			const ly = mesh.positions[v * 3 + 1]! * scale
			const lz = mesh.positions[v * 3 + 2]! * scale
			const rx = lx * cosY - ly * sinY + e
			const ry = lx * sinY + ly * cosY + n
			const g = enuToGLTF(rx, ry, lz + groundU)
			gltfPos[v * 3] = g[0]
			gltfPos[v * 3 + 1] = g[1]
			gltfPos[v * 3 + 2] = g[2]
			gltfNorm[v * 3 + 1] = 1
		}

		nodes.push({
			name: `Landmark_${lm.id}`,
			primitives: [
				{
					materialIndex: MAT_INDEX.landmark,
					positions: gltfPos,
					normals: gltfNorm,
					indices: mesh.indices,
				},
			],
			extras: { id: lm.id, name: lm.name, wikidata: lm.wikidata, osm: lm.osm },
		})
	}

	return { nodes, active }
}

async function resolveInputs(): Promise<{
	readonly camera: EarthCameraInput
	readonly look: LookConfig
	readonly radiusMeters: number
	readonly maxTiles: number
	readonly tilesOrigin?: string
	readonly local: boolean
	readonly outPrefix: string
}> {
	const { values } = parseArguments({
		options: {
			spec: { type: "string" },
			url: { type: "string" },
			lat: { type: "string" },
			lon: { type: "string" },
			zoom: { type: "string" },
			pitch: { type: "string" },
			bearing: { type: "string" },
			fov: { type: "string" },
			"elevation-m": { type: "string" },
			"radius-m": { type: "string" },
			"tiles-origin": { type: "string" },
			look: { type: "string" },
			local: { type: "boolean" },
			"max-tiles": { type: "string" },
			out: { type: "string" },
		},
	})

	let lat = 40.7527
	let lon = -73.9772
	let zoom = DEFAULT_ZOOM
	let pitchDeg = 55
	let bearingDeg = 0
	let verticalFOVDeg = DEFAULT_VERTICAL_FOV_DEG
	let aspectRatio = DEFAULT_ASPECT_RATIO
	let elevationM = 0
	let viewportHeightPx: number | undefined
	let cropHeightPx: number | undefined
	let look: LookConfig = LOOK_PRESETS[LookPresetName.GuideDay]

	if (values.spec) {
		const rawSpec = parseJSONStrict(await readLocalTextFile(values.spec)) as EarthSceneRequestSpec
		lat = rawSpec.lat
		lon = rawSpec.lon
		zoom = rawSpec.zoom
		pitchDeg = rawSpec.pitch
		bearingDeg = rawSpec.bearing
		verticalFOVDeg = rawSpec.verticalFOVDeg
		aspectRatio = rawSpec.aspectRatio
		elevationM = rawSpec.elevationM ?? 0
		viewportHeightPx = rawSpec.viewportHeightPx
		cropHeightPx = rawSpec.cropHeightPx
		look = rawSpec.look
	} else if (values.url) {
		const parsed = parseEarthPermalink(values.url)

		if (!parsed) throw new Error(`Could not parse /@lat,lon,zoomz from --url ${values.url}`)

		lat = parsed.lat
		lon = parsed.lon
		zoom = parsed.zoom
	}

	if (values.lat != null) {
		lat = Number(values.lat)
	}

	if (values.lon != null) {
		lon = Number(values.lon)
	}

	if (values.zoom != null) {
		zoom = Number(values.zoom)
	}

	if (values.pitch != null) {
		pitchDeg = Number(values.pitch)
	}

	if (values.bearing != null) {
		bearingDeg = Number(values.bearing)
	}

	if (values.fov != null) {
		verticalFOVDeg = Number(values.fov)
	}

	if (values["elevation-m"] != null) {
		elevationM = Number(values["elevation-m"])
	}

	if (values.look) {
		look = parseLookConfigJSON(await readLocalTextFile(values.look))
	}

	const camera: EarthCameraInput = {
		lat,
		lon,
		zoom,
		pitchDeg,
		bearingDeg,
		verticalFOVDeg,
		aspectRatio,
		elevationM,
		...(viewportHeightPx != null ? { viewportHeightPx } : {}),
		...(cropHeightPx != null ? { cropHeightPx } : {}),
	}

	const radiusMeters = values["radius-m"] != null ? Number(values["radius-m"]) : computeDefaultExportRadius(camera)

	const maxTiles = Number(values["max-tiles"] ?? String(DEFAULT_MAX_TILES))
	const outPrefix = (values.out ?? `earth-${lat.toFixed(4)}-${lon.toFixed(4)}`).replace(/\.glb$/u, "")

	return {
		camera,
		look,
		radiusMeters,
		maxTiles,
		tilesOrigin: values["tiles-origin"],
		local: Boolean(values.local),
		outPrefix,
	}
}

async function main(): Promise<void> {
	const input = await resolveInputs()
	const reader = new SceneTilesetReader({ tilesOrigin: input.tilesOrigin, local: input.local })

	const terrainCoords = coveringTilesForRadius(
		input.camera.lon,
		input.camera.lat,
		input.radiusMeters,
		TERRAIN_TILE_ZOOM,
		input.maxTiles
	)

	const buildingCoords = coveringTilesForRadius(
		input.camera.lon,
		input.camera.lat,
		input.radiusMeters,
		TILE_ZOOM,
		input.maxTiles
	)

	const vectorCoords = coveringTilesForRadius(
		input.camera.lon,
		input.camera.lat,
		input.radiusMeters,
		VECTOR_TILE_ZOOM,
		input.maxTiles
	)

	const terrariumTiles: TerrariumTileInput[] = []

	for (const c of terrainCoords) {
		const png = await reader.readTerrariumPNG(c.z, c.x, c.y)

		if (png) {
			terrariumTiles.push({ z: c.z, x: c.x, y: c.y, decoded: await decodeTerrariumPNG(png) })
		}
	}

	const sampleElevation = (lonDeg: number, latDeg: number) => sampleTerrariumElevation(terrariumTiles, lonDeg, latDeg)
	const originElevationM = sampleElevation(input.camera.lon, input.camera.lat)

	// `createENUFrame` subtracts `originECEF` once so every feature passes world elevation.
	const frame = createENUFrame({
		latDeg: input.camera.lat,
		lonDeg: input.camera.lon,
		elevationMeters: originElevationM,
	})

	const mwb2Tiles: RawTilePayload[] = []

	for (const c of buildingCoords) {
		const bytes = await reader.readSplitTile("buildings3d", c.z, c.x, c.y, "bin")

		if (bytes) {
			mwb2Tiles.push({ ...c, bytes })
		}
	}

	const geographyTiles: RawTilePayload[] = []
	const streetsTiles: RawTilePayload[] = []
	const buildingsTiles: RawTilePayload[] = []
	const natureTiles: RawTilePayload[] = []
	const treesTiles: RawTilePayload[] = []

	for (const c of vectorCoords) {
		const [geo, st, bld, nat, tr] = await Promise.all([
			reader.readSplitTile("geography", c.z, c.x, c.y),
			reader.readSplitTile("streets", c.z, c.x, c.y),
			reader.readSplitTile("buildings", c.z, c.x, c.y),
			reader.readSplitTile("nature", c.z, c.x, c.y),
			reader.readSplitTile("trees", c.z, c.x, c.y),
		])

		if (geo) {
			geographyTiles.push({ ...c, bytes: geo })
		}

		if (st) {
			streetsTiles.push({ ...c, bytes: st })
		}

		if (bld) {
			buildingsTiles.push({ ...c, bytes: bld })
		}

		if (nat) {
			natureTiles.push({ ...c, bytes: nat })
		}

		if (tr) {
			treesTiles.push({ ...c, bytes: tr })
		}
	}

	const { nodes: landmarkNodes, active: activeLandmarks } = await buildLandmarkNodes(
		reader,
		frame,
		input.radiusMeters,
		sampleElevation
	)

	const terrainPrim = buildTerrainPrimitive(terrariumTiles, frame, input.radiusMeters, MAT_INDEX.terrain)

	const buildingPrims = buildBuildingsPrimitives(
		mwb2Tiles,
		frame,
		input.radiusMeters,
		activeLandmarks,
		sampleElevation,
		input.look.buildings?.materialTones
	)

	const vectorScene = extractVectorSceneFromTiles({
		frame,
		radiusMeters: input.radiusMeters,
		sampleElevation,
		materialIndices: {
			coastline: MAT_INDEX.coastline,
			expressway: MAT_INDEX.expressway,
			national: MAT_INDEX.national,
			prefectural: MAT_INDEX.prefectural,
			local: MAT_INDEX.local,
			service: MAT_INDEX.service,
			bridge: MAT_INDEX.bridge,
			pier: MAT_INDEX.pier,
			trees: MAT_INDEX.trees,
		},
		geographyTiles,
		streetsTiles,
		buildingsTiles,
		natureTiles,
		treesTiles,
	})

	const cameraWithOrigin: EarthCameraInput = { ...input.camera, originElevationM }
	const camGLTF = computeEarthCameraGLTF(cameraWithOrigin)

	const nodes: GLBNodeSpec[] = [
		...(terrainPrim ? [{ name: "Terrain", primitives: [terrainPrim] }] : []),
		{ name: "Ocean", primitives: [buildOceanPlanePrimitive(input.radiusMeters, originElevationM)] },
		...(vectorScene.coastline ? [{ name: "Coastline_Edges", primitives: [vectorScene.coastline] }] : []),
		...vectorScene.surfaceRoads.map(({ slot, primitive }) => ({
			name: `Roads_Surface_${slot}`,
			primitives: [primitive],
		})),
		...(vectorScene.bridges ? [{ name: "Roads_Bridges", primitives: [vectorScene.bridges] }] : []),
		...(vectorScene.piers ? [{ name: "Piers", primitives: [vectorScene.piers] }] : []),
		...(buildingPrims.length ? [{ name: "Buildings", primitives: buildingPrims }] : []),
		...(vectorScene.treesPrimitive ? [{ name: "Trees_Points", primitives: [vectorScene.treesPrimitive] }] : []),
		...landmarkNodes,
		{
			name: "Earth_Camera",
			translation: camGLTF.translation,
			rotation: camGLTF.rotation,
			camera: camGLTF.camera,
		},
	]

	const glbBytes = writeGLB({
		generator: "mailwoman-earth-blender-export",
		materials: SCENE_MATERIALS,
		nodes,
		extras: {
			originLat: input.camera.lat,
			originLon: input.camera.lon,
			originElevationM,
			frame: "ENU_Z_UP_METERS",
		},
	})

	const meta = buildSceneMeta({
		cameraInput: cameraWithOrigin,
		positionENU: camGLTF.positionENU,
		targetENU: camGLTF.targetENU,
		effectiveVerticalFOVDeg: camGLTF.effectiveVerticalFOVDeg,
		look: input.look,
		attributions: reader.buildAttributions(),
	})

	const glbPath = `${input.outPrefix}.glb`
	const metaPath = `${input.outPrefix}.scene.meta.json`
	await writeLocalBuffer(glbBytes, glbPath)
	await writeLocalTextFile(`${prettyJSON(meta)}\n`, metaPath)

	console.log(`Wrote ${glbPath} (${glbBytes.byteLength.toLocaleString()} bytes, ${nodes.length} nodes)`)
	console.log(`Wrote ${metaPath} (${meta.attributions.length} attributions, ${vectorScene.treeCount} tree instances)`)
}

await main()
