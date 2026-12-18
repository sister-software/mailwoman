<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/cartographer/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
