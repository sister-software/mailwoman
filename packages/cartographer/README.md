# @mailwoman/cartographer

Build MapLibre GL vector map styles powered by Protomaps basemaps, Mailwoman light and dark themes, and ready-made geospatial overlays.

## Install

```sh
npm install @mailwoman/cartographer
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

Create a self-contained MapLibre GL style from a Protomaps planet tileset:

```ts
import { createBasemapStyle, createNativeBasemapStyle } from "@mailwoman/cartographer"

const standalone = createBasemapStyle({
	style: "mailwoman",
	lang: "en",
	tileJSON: {
		tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
		minzoom: 0,
		maxzoom: 15,
	},
})

const mapStyle = createNativeBasemapStyle({
	tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
	colorMode: "dark",
	variant: "street",
	lang: "ja",
})
```

## Capabilities

- **Standalone basemap styles (`createBasemapStyle`, `createNativeBasemapStyle`):** Generates single-source MapLibre GL `StyleSpecification` objects for Protomaps stock flavors (`light`, `dark`, `white`, `grayscale`, `black`) and Mailwoman's `mailwoman` and `mailwoman-dark` themes with localized labels.
- **Multi-source style composition (`StyleSpecificationComposer`):** Combines base vector tiles with optional streets, buildings, landcover, trees, bathymetry, and terrain DEM sources, falling back to the base tileset when split tilesets are omitted.
- **Custom palettes and themes (`MailwomanBaseFlavor`, `MailwomanDarkFlavor`, `GuideMapPalette`):** Exposes Japanese guide-map inspired light and dark flavors alongside font, sprite, and color helpers.
- **Geospatial overlays:** Includes prebuilt MapLibre layer definitions for US Census TIGER tracts and blocks (`TIGERLayers`) and FCC broadband availability tiers (`BroadbandDataCollectionLayers`, `createBDCLayer`).
- **Tile helpers:** Exports TileJSON schemas and tile coordinate utilities under `@mailwoman/cartographer/tiles/*`.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
