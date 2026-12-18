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
