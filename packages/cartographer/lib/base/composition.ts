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

import { applyAsphaltModeToLayers, DEFAULT_ASPHALT_TRANSITION_MS, EARTH_INITIAL_STYLE_STATE } from "#base/asphalt-mode"
import { deriveCompanionSources, DERIVED_SOURCES } from "#base/derived-sources"
import {
	createBaseLayerBands,
	EARTH_SLOTS,
	type EarthSlot,
	type EarthSlotKey,
	resolveEarthSlot,
	stampSlotMetadata,
} from "#base/layers"
import { createLandUnderlaySource, LandUnderlayTileSetID } from "#base/ocean"
import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM } from "#base/road-width"
import {
	BathymetryContoursTileSetID,
	BathymetryTileSetID,
	createBathymetryContoursSource,
	createBathymetrySource,
	createTerrainDEMSource,
	HillshadeTileSetID,
} from "#base/terrain"
import {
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
import { LayerSpecificationList, type LayerSpecificationListInput } from "#styles/layers"
import type { TileSetSourceRecord } from "#styles/sources"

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

// #region Pure Slot-Based Composition

/**
 * Input options for {@linkcode composeEarthStyle}.
 */
export interface EarthStyleOptions {
	sources: Record<string, SourceSpecification>
	/**
	 * Slot-targeted layer insertions appended at the end of each {@linkcode EARTH_SLOTS} band
	 * (or Mapbox Standard slot alias `"bottom" | "middle" | "top"`).
	 */
	slots?: Partial<Record<EarthSlotKey, readonly LayerSpecification[]>>
	/**
	 * Optional legacy `beforeID`/`afterID` insertions kept for compatibility callers.
	 */
	layers?: LayerSpecificationListInput[]
	light?: Partial<LightSpecification>
	sky?: Partial<SkySpecification>
	terrain?: Partial<TerrainSpecification>
	/**
	 * Custom base layer list replacing Earth's native bands.
	 */
	baseLayers?: LayerSpecification[]
	/**
	 * Language tag used for localized map labels when `baseLayers` is omitted.
	 */
	language?: string
	/**
	 * Optional Look Dev configuration applied to road colors and zoom transitions.
	 */
	look?: LookConfig
	/**
	 * Transition duration in milliseconds for `global-state` asphalt paint switches.
	 */
	asphaltTransitionMs?: number
	/**
	 * Whether to run the compile-time `global-state` asphalt pass and emit root `state`.
	 *
	 * Defaults to `true` for native Earth styles and `false` when `baseLayers` is provided.
	 */
	asphaltMode?: boolean
	/**
	 * The `hillshade` source.
	 *
	 * Earth's Terrarium DEM by default; `null` adds no such source.
	 */
	hillshadeSource?: SourceSpecification | null
	/**
	 * The sprite URL.
	 *
	 * Earth's Protomaps v4 sprite by default; `null` omits the key.
	 */
	sprite?: string | null
	glyphs?: string
}

const DERIVED_SOURCE_IDS: ReadonlySet<string> = new Set(DERIVED_SOURCES.map((entry) => entry.id))

function buildSources(options: EarthStyleOptions): TileSetSourceRecord {
	const hillshadeSource = options.hillshadeSource === undefined ? createTerrainDEMSource() : options.hillshadeSource

	const primarySources: Record<string, SourceSpecification> = {
		...options.sources,
		...(hillshadeSource ? { [HillshadeTileSetID]: hillshadeSource } : {}),
		...(options.baseLayers
			? {}
			: {
					[BathymetryTileSetID]: createBathymetrySource(),
					[BathymetryContoursTileSetID]: createBathymetryContoursSource(),
					[LandUnderlayTileSetID]: createLandUnderlaySource(),
				}),
	}

	const companionSources = deriveCompanionSources(primarySources, {
		includeLodClones: !options.baseLayers,
	})

	return {
		...primarySources,
		...companionSources,
	}
}

function finalizeEarthLayers(
	rawLayers: readonly LayerSpecification[],
	sources: Readonly<Record<string, SourceSpecification>>
): LayerSpecification[] {
	const hasNatureZ11 = MailwomanNatureZ11TileSetID in sources
	const hasNatureZ12 = MailwomanNatureZ12TileSetID in sources
	const hasNatureCrossfade = hasNatureZ11 && hasNatureZ12
	const hasLandTexture = MailwomanLandTextureTileSetID in sources
	const hasStreets = MailwomanStreetsTileSetID in sources
	const hasNature = MailwomanNatureTileSetID in sources

	const filtered = rawLayers
		.filter((layer) => {
			if (!("source" in layer)) return true

			if (layer.source === MailwomanLandTextureTileSetID && !hasLandTexture) return false

			if (
				(layer.source === MailwomanNatureZ11TileSetID || layer.source === MailwomanNatureZ12TileSetID) &&
				!hasNatureCrossfade
			) {
				return false
			}

			if (DERIVED_SOURCE_IDS.has(layer.source) && !(layer.source in sources)) return false

			return true
		})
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
	].filter((id) => !(id in sources))

	if (!fallbackSources.length) return filtered

	const fallbackSet = new Set<string>(fallbackSources)

	return filtered.map((layer) => {
		if (!("source" in layer) || !fallbackSet.has(layer.source)) return layer

		let fallbackSource: string = MailwomanBaseTileSetID

		if (layer.source === MailwomanCommercialTileSetID && hasStreets) {
			fallbackSource = MailwomanStreetsTileSetID
		} else if (layer.source === MailwomanTreesTileSetID && hasNature) {
			fallbackSource = MailwomanNatureTileSetID
		}

		return { ...layer, source: fallbackSource }
	})
}

function assembleSlotLayers(options: EarthStyleOptions): LayerSpecification[] {
	if (options.baseLayers) {
		const list = [...options.baseLayers]

		if (options.slots) {
			for (const [key, extra] of Object.entries(options.slots) as Array<
				[EarthSlotKey, readonly LayerSpecification[] | undefined]
			>) {
				if (!extra?.length) continue

				const slot = resolveEarthSlot(key)

				list.push(...extra.map((layer) => stampSlotMetadata(layer, slot)))
			}
		}

		if (options.layers?.length) {
			const legacyList = new LayerSpecificationList(list)

			for (const layer of options.layers) {
				legacyList.insert(layer)
			}

			return Array.from(legacyList)
		}

		return list
	}

	const bands = createBaseLayerBands(options.language ?? "en", options.look)

	if (options.slots) {
		for (const [key, extra] of Object.entries(options.slots) as Array<
			[EarthSlotKey, readonly LayerSpecification[] | undefined]
		>) {
			if (!extra?.length) continue

			const slot: EarthSlot = resolveEarthSlot(key)

			bands[slot].push(...extra.map((layer) => stampSlotMetadata(layer, slot)))
		}
	}

	const assembled = EARTH_SLOTS.flatMap((slot) => bands[slot])

	if (options.layers?.length) {
		const legacyList = new LayerSpecificationList(assembled)

		for (const layer of options.layers) {
			legacyList.insert(layer)
		}

		return Array.from(legacyList)
	}

	return assembled
}

/**
 * Pure declarative composer for Mailwoman Earth styles.
 *
 * Derives `maxzoom`-capped LOD companion sources from {@linkcode DERIVED_SOURCES},
 * assembles layers in canonical {@linkcode EARTH_SLOTS} order with `metadata["mailwoman:slot"]`,
 * and falls back split sources to their parent tileset when omitted.
 */
export function composeEarthStyle(options: EarthStyleOptions): StyleSpecification {
	const sources = buildSources(options)
	const sprite = options.sprite === undefined ? PROTOMAPS_SPRITE_URL : options.sprite
	const glyphs = options.glyphs ?? PROTOMAPS_GLYPHS_URL
	const rawLayers = assembleSlotLayers(options)
	const finalizedLayers = finalizeEarthLayers(rawLayers, sources)
	const enableAsphaltMode = options.asphaltMode ?? !options.baseLayers

	const crossfade = options.look?.transitions?.zoom?.roadAsphaltCrossfade
	const asphaltStart = crossfade ? crossfade[0] : ASPHALT_START_ZOOM
	const asphaltEnd = crossfade ? Math.max(asphaltStart + 0.05, crossfade[1]) : ASPHALT_END_ZOOM

	const layers = enableAsphaltMode
		? applyAsphaltModeToLayers(finalizedLayers, {
				asphaltStart,
				asphaltEnd,
				transitionMs: options.asphaltTransitionMs ?? DEFAULT_ASPHALT_TRANSITION_MS,
			})
		: finalizedLayers

	return {
		version: 8,
		...(enableAsphaltMode ? { state: { ...EARTH_INITIAL_STYLE_STATE } } : {}),
		glyphs,
		...(sprite ? { sprite } : {}),
		light: createLightSpec(options.light),
		sky: createSkySpec(options.sky),
		sources,
		layers,
	}
}

// #endregion

// #region Deprecated Compatibility Shim

/**
 * @deprecated Use {@linkcode EarthStyleOptions} and {@linkcode composeEarthStyle}.
 */
export type StyleSpecificationComposition = EarthStyleOptions

/**
 * @deprecated Use {@linkcode composeEarthStyle} directly.
 */
export class StyleSpecificationComposer {
	light: LightSpecification
	sky: SkySpecification
	sources: TileSetSourceRecord
	sprite: string | null
	glyphs: string
	#composed: StyleSpecification

	constructor(spec: StyleSpecificationComposition) {
		this.#composed = composeEarthStyle(spec)
		this.light = this.#composed.light ?? createLightSpec(spec.light)
		this.sky = this.#composed.sky ?? createSkySpec(spec.sky)
		this.sprite = spec.sprite === undefined ? PROTOMAPS_SPRITE_URL : spec.sprite
		this.glyphs = spec.glyphs ?? PROTOMAPS_GLYPHS_URL
		this.sources = this.#composed.sources as TileSetSourceRecord
	}

	public get layers(): LayerSpecification[] {
		return this.#composed.layers
	}

	toJSON(): StyleSpecification {
		return {
			...this.#composed,
			light: createLightSpec(this.light),
			sky: createSkySpec(this.sky),
			...(this.sprite ? { sprite: this.sprite } : {}),
			glyphs: this.glyphs,
			sources: this.sources,
		}
	}

	toJS(): StyleSpecification {
		return this.toJSON()
	}
}

// #endregion
