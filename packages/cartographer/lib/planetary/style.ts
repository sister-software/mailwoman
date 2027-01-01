// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { SourceSpecification, StyleSpecification } from "@maplibre/maplibre-gl-style-spec"

import { createLightSpec, createSkySpec } from "#base/composition"
import {
	hillshadeLayer,
	labelLayer,
	PALETTES,
	type PlanetaryStyleBody,
	selectionLayer,
	spaceLayer,
} from "#planetary/layers"
import {
	hillshadeSource,
	nomenclatureSource,
	PlanetaryHillshadeSourceID,
	PlanetaryNomenclatureSourceID,
} from "#planetary/sources"
import { PROTOMAPS_GLYPHS_URL } from "#styles/assets"

/**
 * Options for {@link createPlanetaryStyle}.
 */
export interface PlanetaryStyleOptions {
	body: PlanetaryStyleBody
	/**
	 * TileJSON URL for the body's nomenclature tiles.
	 */
	nomenclatureTileJSONURL: string
	/**
	 * TileJSON URL for hillshade tiles.
	 * The style omits terrain shading when it is absent.
	 */
	hillshadeTileJSONURL?: string
}

/**
 * Creates a planetary-body style with space, optional hillshade, labels and selection layers.
 */
export function createPlanetaryStyle(options: PlanetaryStyleOptions): StyleSpecification {
	const palette = PALETTES[options.body]

	const sources: Record<string, SourceSpecification> = {
		[PlanetaryNomenclatureSourceID]: nomenclatureSource(options.nomenclatureTileJSONURL),
	}

	if (options.hillshadeTileJSONURL) {
		sources[PlanetaryHillshadeSourceID] = hillshadeSource(options.hillshadeTileJSONURL)
	}

	const layers = [
		spaceLayer(palette),
		...(options.hillshadeTileJSONURL ? [hillshadeLayer(palette)] : []),
		labelLayer(palette),
		selectionLayer(palette),
	]

	return {
		version: 8,
		glyphs: PROTOMAPS_GLYPHS_URL,
		light: createLightSpec(),
		sky: createSkySpec({ "sky-color": palette.space, "horizon-color": palette.space }),
		sources,
		layers,
		// MapLibre 6 reads the globe projection from the style.
		projection: { type: "globe" },
	}
}
