<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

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
