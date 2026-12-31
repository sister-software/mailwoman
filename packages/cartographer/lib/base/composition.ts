// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	LayerSpecification,
	LightSpecification,
	SkySpecification,
	SourceSpecification,
	StyleSpecification,
	TerrainSpecification,
} from "@maplibre/maplibre-gl-style-spec"

import { BaseLayers, createBaseLayers } from "#base/layers"
import { createLandUnderlaySource, LandUnderlayTileSetID } from "#base/ocean"
import {
	BathymetryContoursTileSetID,
	BathymetryTileSetID,
	createBathymetryContoursSource,
	createBathymetrySource,
	createTerrainDEMSource,
	HillshadeCoarseZ4TileSetID,
	HillshadeCoarseZ5TileSetID,
	HillshadeTileSetID,
	TerrainTileSetID,
} from "#base/terrain"
import {
	MailwomanBaseCoarseTileSetID,
	MailwomanBaseGlobeTileSetID,
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanCommercialTileSetID,
	MailwomanDistrictsTileSetID,
	MailwomanLandTextureTileSetID,
	MailwomanNatureTileSetID,
	MailwomanNatureZ11TileSetID,
	MailwomanNatureZ12TileSetID,
	MailwomanStreetsTileSetID,
	MailwomanTreesTileSetID,
} from "#base/theme"
import {
	NATURE_LANDCOVER_CROSSFADE_OPACITY,
	NATURE_LANDCOVER_Z11_CROSSFADE_OPACITY,
	NATURE_LANDCOVER_Z13_OPACITY,
	NatureLandcoverLayer,
	NatureLandcoverZ11Layer,
} from "#base/trees"
import type { LookConfig } from "#look/types"
import { PROTOMAPS_GLYPHS_URL, PROTOMAPS_SPRITE_URL } from "#styles/assets"
import {
	LayerSpecificationList,
	type LayerSpecificationListInput,
	type LayerSpecificationListItem,
} from "#styles/layers"
import type { TileSetSourceRecord } from "#styles/sources"

// #endregion

// #region Spec Creators

export function createLightSpec(spec?: Partial<LightSpecification>): LightSpecification {
	return {
		color: "white",
		intensity: 0.85,
		anchor: "viewport",
		position: [
			10, // Radial
			20, // Azimuthal
			-5, // Polar
		],
		...spec,
	}
}

export function createSkySpec(spec?: Partial<SkySpecification>): SkySpecification {
	return {
		"sky-color": "#000535",
		"horizon-color": "hsl(54deg 100% 16%)",
		"fog-color": "hsl(54deg 100% 5%)",
		"sky-horizon-blend": 0.75,
		"horizon-fog-blend": 0.75,
		"fog-ground-blend": 0.1,
		...spec,
	}
}

// #endregion

// #region Style Composition

export interface StyleSpecificationComposition {
	sources: Record<string, SourceSpecification>
	layers?: LayerSpecificationListInput[]
	light?: Partial<LightSpecification>
	sky?: Partial<SkySpecification>
	terrain?: Partial<TerrainSpecification>
	/**
	 * The layer list every `layers` entry inserts into.
	 *
	 * Earth's basemap layers by default.
	 * A body with no roads, water or buildings brings its own.
	 */
	baseLayers?: LayerSpecification[]
	/**
	 * Language tag used for localized map labels when `baseLayers` is omitted.
	 */
	language?: string
	/**
	 * Optional Look Dev configuration applied to road colors and zoom transitions
	 * when `baseLayers` is omitted.
	 */
	look?: LookConfig
	/**
	 * The `hillshade` source.
	 *
	 * Earth's terrarium DEM by default; `null` adds no such source.
	 */
	hillshadeSource?: SourceSpecification | null
	/**
	 * The sprite URL.
	 *
	 * Earth's Protomaps v4 sprite by default; `null` omits the key, for a style with no icons.
	 */
	sprite?: string | null
	glyphs?: string
}

/**
 * A stateful class for composing a style specification.
 */
export class StyleSpecificationComposer {
	layersList: LayerSpecificationList
	light: LightSpecification
	sky: SkySpecification
	// terrain: TerrainSpecification
	sources: TileSetSourceRecord
	sprite: string | null
	glyphs: string

	constructor(spec: StyleSpecificationComposition) {
		this.light = createLightSpec(spec.light)
		this.sky = createSkySpec(spec.sky)
		this.sprite = spec.sprite === undefined ? PROTOMAPS_SPRITE_URL : spec.sprite
		this.glyphs = spec.glyphs ?? PROTOMAPS_GLYPHS_URL

		// this.terrain = {
		// 	source: TerrainTileSetID,
		// 	...spec.terrain,
		// }

		const hillshadeSource = spec.hillshadeSource === undefined ? createTerrainDEMSource() : spec.hillshadeSource

		// Cap 3D terrain mesh DEM zoom at z11 so pitched regional views sample one DEM level.
		// Hillshade keeps full z15 detail for close-up 2D slope shading.
		const terrainMeshSource =
			hillshadeSource && hillshadeSource.type === "raster-dem"
				? { ...hillshadeSource, maxzoom: Math.min(hillshadeSource.maxzoom ?? 15, 11) }
				: hillshadeSource

		// Cap low-zoom hillshade DEM clones at z4 and z5 so Terrarium pyramid steps crossfade
		// across 3.5z and 4.5z instead of snapping in a single frame.
		const hillshadeZ4Source =
			!spec.baseLayers && hillshadeSource && hillshadeSource.type === "raster-dem"
				? { ...hillshadeSource, maxzoom: Math.min(hillshadeSource.maxzoom ?? 15, 4) }
				: null

		const hillshadeZ5Source =
			!spec.baseLayers && hillshadeSource && hillshadeSource.type === "raster-dem"
				? { ...hillshadeSource, maxzoom: Math.min(hillshadeSource.maxzoom ?? 15, 5) }
				: null

		const baseSource = spec.sources[MailwomanBaseTileSetID]

		// Cap cloned geography sources at z1 and z5 so lower-zoom Natural Earth lakes stay
		// opaque underneath newly appearing lakes while z2 and z6 water polygons fade in.
		const globeBaseSource =
			!spec.baseLayers && baseSource && baseSource.type === "vector" && !(MailwomanBaseGlobeTileSetID in spec.sources)
				? { ...baseSource, maxzoom: Math.min(baseSource.maxzoom ?? 15, 1) }
				: null

		const coarseBaseSource =
			!spec.baseLayers && baseSource && baseSource.type === "vector" && !(MailwomanBaseCoarseTileSetID in spec.sources)
				? { ...baseSource, maxzoom: Math.min(baseSource.maxzoom ?? 15, 5) }
				: null

		const natureSource = spec.sources[MailwomanNatureTileSetID]

		// Cap cloned WorldCover sources at z11 and z12 so landcover detail crossfades smoothly
		// across the 12.0z and 13.0z tile switches rather than snapping in a single frame.
		const natureZ11Source =
			!spec.baseLayers &&
			natureSource &&
			natureSource.type === "vector" &&
			!(MailwomanNatureZ11TileSetID in spec.sources)
				? { ...natureSource, maxzoom: Math.min(natureSource.maxzoom ?? 13, 11) }
				: null

		const natureZ12Source =
			!spec.baseLayers &&
			natureSource &&
			natureSource.type === "vector" &&
			!(MailwomanNatureZ12TileSetID in spec.sources)
				? { ...natureSource, maxzoom: Math.min(natureSource.maxzoom ?? 13, 12) }
				: null

		this.sources = {
			...spec.sources,
			...(globeBaseSource ? { [MailwomanBaseGlobeTileSetID]: globeBaseSource } : {}),
			...(coarseBaseSource ? { [MailwomanBaseCoarseTileSetID]: coarseBaseSource } : {}),
			...(natureZ11Source ? { [MailwomanNatureZ11TileSetID]: natureZ11Source } : {}),
			...(natureZ12Source ? { [MailwomanNatureZ12TileSetID]: natureZ12Source } : {}),
			...(hillshadeSource && terrainMeshSource
				? {
						[HillshadeTileSetID]: hillshadeSource,
						[TerrainTileSetID]: terrainMeshSource,
						...(hillshadeZ4Source ? { [HillshadeCoarseZ4TileSetID]: hillshadeZ4Source } : {}),
						...(hillshadeZ5Source ? { [HillshadeCoarseZ5TileSetID]: hillshadeZ5Source } : {}),
					}
				: {}),
			// The default base layers include the ocean layers.
			// Those layers read the bathymetry and land-underlay sources.
			...(spec.baseLayers
				? {}
				: {
						[BathymetryTileSetID]: createBathymetrySource(),
						[BathymetryContoursTileSetID]: createBathymetryContoursSource(),
						[LandUnderlayTileSetID]: createLandUnderlaySource(),
					}),
		}

		this.layersList = new LayerSpecificationList(
			spec.baseLayers ?? (spec.language || spec.look ? createBaseLayers(spec.language ?? "en", spec.look) : BaseLayers)
		)

		for (const layer of spec.layers || []) {
			this.layersList.insert(layer)
		}
	}

	/**
	 * The composed layers.
	 *
	 * An omitted split source falls back to its combined parent tileset or the basemap.
	 */
	public get layers(): LayerSpecificationListItem[] {
		const hasGlobeBase = MailwomanBaseGlobeTileSetID in this.sources
		const hasCoarseBase = MailwomanBaseCoarseTileSetID in this.sources
		const hasNatureZ11 = MailwomanNatureZ11TileSetID in this.sources
		const hasNatureZ12 = MailwomanNatureZ12TileSetID in this.sources
		const hasNatureCrossfade = hasNatureZ11 && hasNatureZ12
		const hasHillshadeZ4 = HillshadeCoarseZ4TileSetID in this.sources
		const hasHillshadeZ5 = HillshadeCoarseZ5TileSetID in this.sources
		const hasLandTexture = MailwomanLandTextureTileSetID in this.sources
		const hasStreets = MailwomanStreetsTileSetID in this.sources
		const hasNature = MailwomanNatureTileSetID in this.sources

		const layers = Array.from(this.layersList)
			.filter(
				(layer) =>
					(hasLandTexture || !("source" in layer) || layer.source !== MailwomanLandTextureTileSetID) &&
					(hasGlobeBase || !("source" in layer) || layer.source !== MailwomanBaseGlobeTileSetID) &&
					(hasCoarseBase || !("source" in layer) || layer.source !== MailwomanBaseCoarseTileSetID) &&
					(hasNatureCrossfade ||
						!("source" in layer) ||
						(layer.source !== MailwomanNatureZ11TileSetID && layer.source !== MailwomanNatureZ12TileSetID)) &&
					(hasHillshadeZ4 || !("source" in layer) || layer.source !== HillshadeCoarseZ4TileSetID) &&
					(hasHillshadeZ5 || !("source" in layer) || layer.source !== HillshadeCoarseZ5TileSetID)
			)
			.map((layer) => {
				if (hasNatureCrossfade && layer.id === NatureLandcoverZ11Layer.id && layer.type === "fill" && hasLandTexture) {
					return {
						...layer,
						paint: {
							...layer.paint,
							"fill-opacity": NATURE_LANDCOVER_Z11_CROSSFADE_OPACITY,
						},
					}
				}

				if (layer.id === NatureLandcoverLayer.id && layer.type === "fill") {
					if (hasNatureCrossfade) {
						return {
							...layer,
							minzoom: 13,
							paint: {
								...layer.paint,
								"fill-opacity": NATURE_LANDCOVER_Z13_OPACITY,
							},
						}
					}

					if (hasLandTexture) {
						return {
							...layer,
							paint: {
								...layer.paint,
								"fill-opacity": NATURE_LANDCOVER_CROSSFADE_OPACITY,
							},
						}
					}
				}

				return layer
			})

		const fallbackSources = [
			MailwomanStreetsTileSetID,
			MailwomanBuildingsTileSetID,
			MailwomanCommercialTileSetID,
			MailwomanDistrictsTileSetID,
			MailwomanNatureTileSetID,
			MailwomanTreesTileSetID,
		].filter((id) => !(id in this.sources))

		if (!fallbackSources.length) return layers

		const fallbackSet = new Set<string>(fallbackSources)

		return layers.map((layer) => {
			if (!("source" in layer)) return layer

			if (fallbackSet.has(layer.source)) {
				let fallbackSource: string = MailwomanBaseTileSetID

				if (layer.source === MailwomanCommercialTileSetID && hasStreets) {
					fallbackSource = MailwomanStreetsTileSetID
				} else if (layer.source === MailwomanTreesTileSetID && hasNature) {
					fallbackSource = MailwomanNatureTileSetID
				}

				return { ...layer, source: fallbackSource }
			}

			return layer
		})
	}

	toJSON(): StyleSpecification {
		const styleSpec: StyleSpecification = {
			version: 8,
			glyphs: this.glyphs,
			...(this.sprite ? { sprite: this.sprite } : {}),
			light: createLightSpec(this.light),
			sky: createSkySpec(this.sky),
			// terrain: this.terrain,
			sources: this.sources,
			layers: this.layers,
		}

		return styleSpec
	}

	toJS(): StyleSpecification {
		return this.toJSON()
	}
}

// #endregion
