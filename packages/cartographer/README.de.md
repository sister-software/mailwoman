<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/cartographer

Erstellen Sie MapLibre-GL-Vektorkartenstile auf Basis von Protomaps-Basiskarten, den hellen und dunklen Mailwoman-Themes sowie vorgefertigten Geodaten-Overlays.

## Installation

```sh
npm install @mailwoman/cartographer
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

Erzeugen Sie einen eigenständigen MapLibre-GL-Stil aus einem Protomaps-Planet-Tileset:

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

## Funktionen

- **Eigenständige Basiskartenstile (`createBasemapStyle`, `createNativeBasemapStyle`):** Erzeugt MapLibre-GL-`StyleSpecification`-Objekte aus einer einzelnen Quelle für die Protomaps-Standardvarianten (`light`, `dark`, `white`, `grayscale`, `black`) sowie die Mailwoman-Themes `mailwoman` und `mailwoman-dark` mit lokalisierten Beschriftungen.
- **Stilkomposition aus mehreren Quellen (`StyleSpecificationComposer`):** Kombiniert Basis-Vektorkacheln mit optionalen Quellen für Straßen, Gebäude, Landbedeckung, Bäume, Bathymetrie und Gelände-DEM und greift automatisch auf das Basis-Tileset zurück, wenn getrennte Tilesets fehlen.
- **Benutzerdefinierte Paletten und Themes (`MailwomanBaseFlavor`, `MailwomanDarkFlavor`, `GuideMapPalette`):** Stellt helle und dunkle, von japanischen Übersichtskarten inspirierte Varianten zusammen mit Hilfsfunktionen für Schriftarten, Sprites und Farben bereit.
- **Geodaten-Overlays:** Enthält vorgefertigte MapLibre-Layerdefinitionen für US-Census-TIGER-Zählbezirke und -Blöcke (`TIGERLayers`) sowie FCC-Breitbandverfügbarkeitsstufen (`BroadbandDataCollectionLayers`, `createBDCLayer`).
- **Kachel-Hilfsfunktionen:** Exportiert TileJSON-Schemas und Hilfsfunktionen für Kachelkoordinaten unter `@mailwoman/cartographer/tiles/*`.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflicht zur Offenlegung des Quellcodes auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
