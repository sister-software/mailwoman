<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
