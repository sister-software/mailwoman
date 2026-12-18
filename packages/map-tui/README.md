<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/map-tui/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/map-tui

Explore vector maps right in your terminal — or render braille `MapFrame` grids programmatically from any local or remote [PMTiles](https://protomaps.com/) archive.

`@mailwoman/map-tui` decodes Mapbox Vector Tiles, styles visible basemap layers, and outputs pure character-grid frames without writing directly to `stdout`. Use the interactive terminal browser out of the box or embed frames inside Ink and custom TUIs.

## Quick start

Launch the interactive terminal map browser against any local `.pmtiles` file or `https://` archive:

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

Or install it as a library:

```sh
npm install @mailwoman/map-tui
```

Requires Node.js 24+ (`^24.22.3 || >=26.13.1`).

## Programmatic usage

Open a local or remote PMTiles archive with `TileSource.open`, render a viewport with `MapRenderer`, and convert the returned `MapFrame` into ANSI lines (or read its `chars` and `colors` buffers directly):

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

## Interactive browser controls

The CLI opens on the alternate screen so your terminal scrollback stays intact and restores terminal state on exit.

### Keyboard

| Key                  | Action                        |
| -------------------- | ----------------------------- |
| `←` `↑` `↓` `→`      | Pan an eighth of the viewport |
| `h` `j` `k` `l`      | Pan (vim bindings)            |
| `+` `=` `a`          | Zoom in one level             |
| `-` `_` `z`          | Zoom out one level            |
| `q`, `Esc`, `Ctrl+C` | Quit                          |

### Mouse

In terminals that report mouse events, scroll the wheel to zoom toward the pointer, drag to pan, and click to center the viewport on a cell.

### CLI flags

| Flag                  | Purpose                                                                  |
| --------------------- | ------------------------------------------------------------------------ |
| `--tiles <path\|url>` | Local `.pmtiles` path or `https://` URL (defaults to `$MAILWOMAN_TILES`) |
| `--lat <deg>`         | Initial center latitude (default `0`)                                    |
| `--lon <deg>`         | Initial center longitude (default `0`)                                   |
| `--zoom <level>`      | Initial zoom, `0`–`24` (default `2`)                                     |
| `--help`, `-h`        | Print flags and key bindings                                             |
| `--version`, `-v`     | Print package version                                                    |

## Tile archives

This package bundles zero map tiles so you control your own coverage and hosting. Download daily planet or regional builds from [protomaps.com/downloads](https://protomaps.com/downloads). Any archive matching the [protomaps-basemap](https://github.com/protomaps/basemaps) layer schema (`earth`, `water`, `roads`, `boundaries`, `places`, …) renders automatically.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
