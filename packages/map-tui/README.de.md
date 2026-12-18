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

# @mailwoman/map-tui

Erkunden Sie Vektorkarten direkt im Terminal — oder rendern Sie Braille-`MapFrame`-Raster programmatisch aus jedem lokalen oder entfernten [PMTiles](https://protomaps.com/)-Archiv.

`@mailwoman/map-tui` dekodiert Mapbox Vector Tiles, gestaltet sichtbare Basiskarten-Ebenen und gibt reine Zeichengitter-Frames aus, ohne direkt nach `stdout` zu schreiben. Nutzen Sie den interaktiven Terminal-Browser direkt out of the box oder betten Sie Frames in Ink und eigene TUIs ein.

## Schnellstart

Starten Sie den interaktiven Terminal-Kartenbrowser gegen eine beliebige lokale `.pmtiles`-Datei oder ein `https://`-Archiv:

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

Oder installieren Sie das Paket als Bibliothek:

```sh
npm install @mailwoman/map-tui
```

Erfordert Node.js 24+ (`^24.22.3 || >=26.13.1`).

## Programmatische Verwendung

Öffnen Sie ein lokales oder entferntes PMTiles-Archiv mit `TileSource.open`, rendern Sie einen Ausschnitt mit `MapRenderer` und wandeln Sie den zurückgegebenen `MapFrame` in ANSI-Zeilen um (oder lesen Sie seine `chars`- und `colors`-Puffer direkt aus):

```ts
import { frameToANSILines, MapRenderer, TileSource } from "@mailwoman/map-tui"

await using source = await TileSource.open("planet.pmtiles")
const renderer = new MapRenderer(source)

const frame = await renderer.renderFrame(
	{
		centerLon: -122.6023,
		centerLat: 45.5034,
		zoom: 12,
		columns: 80,
		rows: 24,
	},
	{
		markers: [{ lon: -122.6023, lat: 45.5034, char: "●" }],
	}
)

for (const line of frameToANSILines(frame)) {
	console.log(line)
}
```

## Interaktive Browser-Steuerung

Die CLI öffnet sich im alternativen Bildschirmpuffer, sodass Ihr Terminal-Scrollback erhalten bleibt, und stellt den Terminalzustand beim Beenden wieder her.

### Tastatur

| Taste                | Aktion                                    |
| -------------------- | ----------------------------------------- |
| `←` `↑` `↓` `→`      | Um ein Achtel des Ausschnitts verschieben |
| `h` `j` `k` `l`      | Verschieben (Vim-Tastenbelegung)          |
| `+` `=` `a`          | Eine Stufe hineinzoomen                   |
| `-` `_` `z`          | Eine Stufe herauszoomen                   |
| `q`, `Esc`, `Ctrl+C` | Beenden                                   |

### Maus

In Terminals, die Mausereignisse melden, zoomen Sie mit dem Mausrad zum Zeiger, verschieben Sie die Ansicht per Ziehen und zentrieren Sie den Ausschnitt per Klick auf eine Zelle.

### CLI-Flags

| Flag                  | Zweck                                                                      |
| --------------------- | -------------------------------------------------------------------------- |
| `--tiles <path\|url>` | Lokaler `.pmtiles`-Pfad oder `https://`-URL (Standard: `$MAILWOMAN_TILES`) |
| `--lat <deg>`         | Anfänglicher Breitengrad der Mitte (Standard `0`)                          |
| `--lon <deg>`         | Anfänglicher Längengrad der Mitte (Standard `0`)                           |
| `--zoom <level>`      | Anfängliche Zoomstufe, `0`–`24` (Standard `2`)                             |
| `--help`, `-h`        | Flags und Tastenbelegung ausgeben                                          |
| `--version`, `-v`     | Paketversion ausgeben                                                      |

## Kachelarchive

Dieses Paket bündelt keinerlei Kartenkacheln, sodass Sie selbst über Abdeckung und Hosting bestimmen. Laden Sie tägliche Welt- oder Regional-Builds von [protomaps.com/downloads](https://protomaps.com/downloads) herunter. Jedes Archiv, das dem [protomaps-basemap](https://github.com/protomaps/basemaps)-Ebenenschema (`earth`, `water`, `roads`, `boundaries`, `places`, …) entspricht, wird automatisch gerendert.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Verpflichtungen zur Offenlegung des Quellcodes — siehe [mailwoman.post/license](https://mailwoman.post/license).
