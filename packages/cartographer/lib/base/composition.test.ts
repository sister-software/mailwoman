// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { SourceSpecification } from "@maplibre/maplibre-gl-style-spec"
import { expect, test } from "vitest"

import { composeEarthStyle, createLightSpec, createSkySpec, StyleSpecificationComposer } from "#base/composition"
import { DERIVED_SOURCES, parentSourceOf } from "#base/derived-sources"
import { EARTH_SLOT_METADATA_KEY, EARTH_SLOTS, STANDARD_SLOT_ALIASES } from "#base/layers"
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
	NATURE_LANDCOVER_DEFAULT_OPACITY,
	NATURE_LANDCOVER_Z11_CROSSFADE_OPACITY,
	NATURE_LANDCOVER_Z13_OPACITY,
} from "#base/trees"

test("createLightSpec: an override shadows the matching default key", () => {
	const spec = createLightSpec({ intensity: 0.5 })

	expect(spec.intensity).toBe(0.5)

	expect(spec.color).toBe("white")
	expect(spec.anchor).toBe("viewport")
})

test("createLightSpec: overriding position replaces the whole tuple", () => {
	expect(createLightSpec({ position: [1, 2, 3] }).position).toEqual([1, 2, 3])
})

test("createSkySpec: an override shadows only the named key", () => {
	const spec = createSkySpec({ "sky-color": "#123456" })

	expect(spec["sky-color"]).toBe("#123456")
	expect(spec["fog-ground-blend"]).toBe(0.1)
})

test("Composer: light/sky default to the house specs when unset", () => {
	const composer = new StyleSpecificationComposer({ sources: {} })

	expect(composer.light).toEqual(createLightSpec())
	expect(composer.sky).toEqual(createSkySpec())
})

test("Composer: partial light/sky options merge over the defaults", () => {
	const composer = new StyleSpecificationComposer({
		sources: {},
		light: { intensity: 0.3 },
		sky: { "sky-color": "#abcdef" },
	})

	expect(composer.light.intensity).toBe(0.3)
	expect(composer.light.color).toBe("white")
	expect(composer.sky["sky-color"]).toBe("#abcdef")
})

/* oxlint-disable vitest/no-commented-out-tests -- parked deliberately. see the note above */

test("Composer.layers: an inserted layer is present in the composed list", () => {
	const composer = new StyleSpecificationComposer({ sources: {} })

	const anchorID = composer.layers[0]!.id

	const withCustom = new StyleSpecificationComposer({
		sources: {},
		layers: [
			{
				id: "mw-test-layer",
				type: "background",
				paint: { "background-color": "#ff0000" },
				afterID: anchorID,
			},
		],
	})

	const inserted = withCustom.layers.find((l) => l.id === "mw-test-layer")
	expect(inserted).toBeDefined()
	expect(inserted!.type).toBe("background")
})

test("Composer.layers: an inserted layer sits immediately after its anchor", () => {
	const composer = new StyleSpecificationComposer({ sources: {} })
	const anchorID = composer.layers[0]!.id

	const withCustom = new StyleSpecificationComposer({
		sources: {},
		layers: [{ id: "mw-anchored-layer", type: "background", paint: {}, afterID: anchorID }],
	})

	const ids = withCustom.layers.map((l) => l.id)
	const anchorIdx = ids.indexOf(anchorID)
	expect(anchorIdx).toBeGreaterThanOrEqual(0)
	expect(ids[anchorIdx + 1]).toBe("mw-anchored-layer")
})

test("Composer.toJSON: carries the composed light, sky, terrain, sources and layers through", () => {
	const composer = new StyleSpecificationComposer({ sources: {}, light: { intensity: 0.2 } })
	const style = composer.toJSON()

	expect(style.light).toEqual(createLightSpec(composer.light))
	expect(style.sky).toEqual(createSkySpec(composer.sky))

	expect(style.sources).toBe(composer.sources)
	expect(style.layers).toEqual(composer.layers)
})

test("Composer.toJS: is an alias of toJSON", () => {
	const composer = new StyleSpecificationComposer({ sources: {} })

	expect(composer.toJS()).toEqual(composer.toJSON())
})

test("Composer: a composition with no overrides is the Earth style: base layers, the terrarium hillshade source, the sprite", () => {
	const style = new StyleSpecificationComposer({ sources: {} }).toJSON()

	expect(style.sprite).toMatch(/protomaps\/sprites\/v4\/light$/u)
	expect(Object.keys(style.sources)).toContain("hillshade")

	// The ocean layers read pre-colored cubic-spline raster bathymetry through z9
	// and vector isobath contour lines from z4 through z10.
	expect(style.sources["bathymetry"]).toMatchObject({
		type: "raster",
		tileSize: 256,
		minzoom: 0,
		maxzoom: 9,
	})

	expect(style.sources["bathymetry-contours"]).toMatchObject({
		type: "vector",
		minzoom: 4,
		maxzoom: 10,
	})

	expect(style.layers.length).toBeGreaterThan(5)
})

test("Composer: a composition can bring its own base layers without hillshade source and no sprite", () => {
	const style = new StyleSpecificationComposer({
		sources: { moon: { type: "vector", url: "https://tiles.mailwoman.post/moon.json" } },
		baseLayers: [{ id: "space", type: "background", paint: { "background-color": "#000" } }],
		hillshadeSource: null,
		sprite: null,
	}).toJSON()

	expect(style.layers.map((layer) => layer.id)).toEqual(["space"])
	expect(Object.keys(style.sources)).toEqual(["moon"])
	expect("sprite" in style).toBe(false)
	expect(style.glyphs).toMatch(/protomaps\/fonts/u)
})

test("Composer: footprint layers read a separate buildings source when the style has one, else the basemap", () => {
	const base: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/planet.json" }
	const buildings: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/buildings.json" }

	const footprintSources = (sources: Record<string, SourceSpecification>): Set<string> =>
		new Set(
			new StyleSpecificationComposer({ sources })
				.toJSON()
				.layers.filter((layer) => "source-layer" in layer && layer["source-layer"] === "buildings")
				.filter((layer) => layer.type !== "symbol")
				.map((layer) => ("source" in layer ? String(layer.source) : ""))
		)

	expect(footprintSources({ [MailwomanBaseTileSetID]: base })).toEqual(new Set([MailwomanBaseTileSetID]))

	expect(footprintSources({ [MailwomanBaseTileSetID]: base, [MailwomanBuildingsTileSetID]: buildings })).toEqual(
		new Set([MailwomanBuildingsTileSetID])
	)
})

test("Composer: nature and trees layers resolve dedicated sources and fall back through nature to basemap", () => {
	const base: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/planet.json" }
	const nature: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/nature.json" }
	const trees: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/trees.json" }

	const sourcesFor = (
		sources: Record<string, SourceSpecification>,
		predicate: (layer: { id: string; "source-layer"?: string }) => boolean
	): Set<string> =>
		new Set(
			new StyleSpecificationComposer({ sources })
				.toJSON()
				.layers.filter((layer) => "source-layer" in layer && predicate(layer))
				.map((layer) => ("source" in layer ? String(layer.source) : ""))
		)

	const isLandcover = (layer: { id: string }) => layer.id === "landcover_nature_detail"
	const isTrees = (layer: { "source-layer"?: string }) => layer["source-layer"] === "trees"

	expect(sourcesFor({ [MailwomanBaseTileSetID]: base }, isLandcover)).toEqual(new Set([MailwomanBaseTileSetID]))
	expect(sourcesFor({ [MailwomanBaseTileSetID]: base }, isTrees)).toEqual(new Set([MailwomanBaseTileSetID]))

	expect(sourcesFor({ [MailwomanBaseTileSetID]: base, [MailwomanNatureTileSetID]: nature }, isLandcover)).toEqual(
		new Set([MailwomanNatureTileSetID])
	)

	expect(sourcesFor({ [MailwomanBaseTileSetID]: base, [MailwomanNatureTileSetID]: nature }, isTrees)).toEqual(
		new Set([MailwomanNatureTileSetID])
	)

	const splitSources = {
		[MailwomanBaseTileSetID]: base,
		[MailwomanNatureTileSetID]: nature,
		[MailwomanTreesTileSetID]: trees,
	}

	expect(sourcesFor(splitSources, isLandcover)).toEqual(new Set([MailwomanNatureTileSetID]))
	expect(sourcesFor(splitSources, isTrees)).toEqual(new Set([MailwomanTreesTileSetID]))
})

test("Composer: districts and commercial area layers read their separate sources when present, else the basemap", () => {
	const base: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/planet.json" }
	const districts: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/districts.json" }
	const commercial: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/commercial.json" }

	const sourcesOf = (sources: Record<string, SourceSpecification>, predicate: (id: string) => boolean): Set<string> =>
		new Set(
			new StyleSpecificationComposer({ sources })
				.toJSON()
				.layers.filter((layer) => predicate(layer.id))
				.map((layer) => ("source" in layer ? String(layer.source) : ""))
		)

	expect(sourcesOf({ [MailwomanBaseTileSetID]: base }, (id) => id.startsWith("districts_"))).toEqual(
		new Set([MailwomanBaseTileSetID])
	)

	expect(
		sourcesOf({ [MailwomanBaseTileSetID]: base, [MailwomanDistrictsTileSetID]: districts }, (id) =>
			id.startsWith("districts_")
		)
	).toEqual(new Set([MailwomanDistrictsTileSetID]))

	expect(sourcesOf({ [MailwomanBaseTileSetID]: base }, (id) => id === "landuse_commercial_area")).toEqual(
		new Set([MailwomanBaseTileSetID])
	)

	expect(
		sourcesOf(
			{ [MailwomanBaseTileSetID]: base, [MailwomanCommercialTileSetID]: commercial },
			(id) => id === "landuse_commercial_area"
		)
	).toEqual(new Set([MailwomanCommercialTileSetID]))
})

test("Composer: street-network layers read a separate streets source when present while geography stays on the base source", () => {
	const base: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/geography.json" }
	const streets: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/streets.json" }

	const sourcesOf = (sources: Record<string, SourceSpecification>, sourceLayers: ReadonlySet<string>): Set<string> =>
		new Set(
			new StyleSpecificationComposer({ sources })
				.toJSON()
				.layers.filter((layer) => "source-layer" in layer && sourceLayers.has(String(layer["source-layer"])))
				.filter((layer) => layer.id !== "landcover_nature_detail")
				.map((layer) => ("source" in layer ? String(layer.source) : ""))
		)

	const streetLayers = new Set(["roads", "places", "pois", "landuse", "infrastructure"])
	const geographyLayers = new Set(["earth", "water", "landcover", "boundaries"])

	expect(sourcesOf({ [MailwomanBaseTileSetID]: base }, streetLayers)).toEqual(new Set([MailwomanBaseTileSetID]))

	expect(sourcesOf({ [MailwomanBaseTileSetID]: base, [MailwomanStreetsTileSetID]: streets }, streetLayers)).toEqual(
		new Set([MailwomanStreetsTileSetID])
	)

	expect(sourcesOf({ [MailwomanBaseTileSetID]: base, [MailwomanStreetsTileSetID]: streets }, geographyLayers)).toEqual(
		new Set([MailwomanBaseTileSetID, MailwomanBaseCoarseTileSetID, MailwomanBaseGlobeTileSetID])
	)

	const addressSource = new StyleSpecificationComposer({
		sources: { [MailwomanBaseTileSetID]: base, [MailwomanStreetsTileSetID]: streets },
	})
		.toJSON()
		.layers.find((layer) => layer.id === "address_label")

	expect(addressSource && "source" in addressSource ? addressSource.source : null).toBe(MailwomanStreetsTileSetID)
})

test("composeEarthStyle: stamps mailwoman:slot metadata on every layer and supports slot insertions and Standard aliases", () => {
	const a = composeEarthStyle({
		sources: {},
		slots: {
			"undersea-labels": [{ id: "mw-undersea-slot", type: "background", paint: {} }],
			top: [{ id: "mw-top-alias-slot", type: "background", paint: {} }],
		},
	})

	const b = composeEarthStyle({ sources: {} })

	expect(a.layers.map((layer) => layer.id)).toContain("mw-undersea-slot")
	expect(a.layers.map((layer) => layer.id)).toContain("mw-top-alias-slot")
	expect(b.layers.map((layer) => layer.id)).not.toContain("mw-undersea-slot")

	const underseaIdx = a.layers.findIndex((layer) => layer.id === "mw-undersea-slot")
	const oceanLabelIdx = a.layers.findIndex((layer) => layer.id === "water_label_ocean")
	expect(underseaIdx).toBeGreaterThan(-1)
	expect(underseaIdx).toBeLessThan(oceanLabelIdx)

	for (const layer of a.layers) {
		const slot = (layer.metadata as Record<string, unknown> | undefined)?.[EARTH_SLOT_METADATA_KEY]

		expect(EARTH_SLOTS).toContain(slot)
	}

	const topLayer = a.layers.find((layer) => layer.id === "mw-top-alias-slot")
	expect((topLayer?.metadata as Record<string, unknown>)?.[EARTH_SLOT_METADATA_KEY]).toBe(STANDARD_SLOT_ALIASES.top)
	expect(DERIVED_SOURCES).toHaveLength(7)
	expect(parentSourceOf("mailwoman-base-globe")).toBe(MailwomanBaseTileSetID)
})

test("Composer: land-texture raster drops when absent and cross-fades NatureLandcoverLayer when mounted", () => {
	const base: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/planet.json" }

	const landTexture: SourceSpecification = {
		type: "raster",
		url: "https://tiles.mailwoman.post/land-texture.v1.json",
		tileSize: 256,
	}

	const withoutTexture = new StyleSpecificationComposer({ sources: { [MailwomanBaseTileSetID]: base } }).toJSON()
	expect(withoutTexture.layers.some((layer) => layer.id === "land_texture")).toBe(false)

	const defaultNature = withoutTexture.layers.find((layer) => layer.id === "landcover_nature_detail")

	expect(defaultNature?.type === "fill" ? defaultNature.paint?.["fill-opacity"] : null).toEqual(
		NATURE_LANDCOVER_DEFAULT_OPACITY
	)

	const withTexture = new StyleSpecificationComposer({
		sources: { [MailwomanBaseTileSetID]: base, [MailwomanLandTextureTileSetID]: landTexture },
	}).toJSON()

	const rasterLayer = withTexture.layers.find((layer) => layer.id === "land_texture")
	expect(rasterLayer?.type).toBe("raster")

	const crossfadeNature = withTexture.layers.find((layer) => layer.id === "landcover_nature_detail")

	expect(crossfadeNature?.type === "fill" ? crossfadeNature.paint?.["fill-opacity"] : null).toEqual(
		NATURE_LANDCOVER_CROSSFADE_OPACITY
	)

	const nature: SourceSpecification = { type: "vector", url: "https://tiles.mailwoman.post/nature.json" }

	const withNatureAndTexture = new StyleSpecificationComposer({
		sources: {
			[MailwomanBaseTileSetID]: base,
			[MailwomanNatureTileSetID]: nature,
			[MailwomanLandTextureTileSetID]: landTexture,
		},
	}).toJSON()

	expect(withNatureAndTexture.sources[MailwomanNatureZ11TileSetID]).toMatchObject({ maxzoom: 11 })
	expect(withNatureAndTexture.sources[MailwomanNatureZ12TileSetID]).toMatchObject({ maxzoom: 12 })

	const natureZ11 = withNatureAndTexture.layers.find((layer) => layer.id === "landcover_nature_detail_z11")
	const natureZ13 = withNatureAndTexture.layers.find((layer) => layer.id === "landcover_nature_detail")

	expect(natureZ11?.type === "fill" ? natureZ11.paint?.["fill-opacity"] : null).toEqual(
		NATURE_LANDCOVER_Z11_CROSSFADE_OPACITY
	)

	expect(natureZ13?.minzoom).toBe(13)

	expect(natureZ13?.type === "fill" ? natureZ13.paint?.["fill-opacity"] : null).toEqual(NATURE_LANDCOVER_Z13_OPACITY)
})
