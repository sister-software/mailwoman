<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/map-tui

Esplora mappe vettoriali direttamente nel terminale — oppure renderizza griglie braille `MapFrame` in modo programmatico da qualsiasi archivio [PMTiles](https://protomaps.com/) locale o remoto.

`@mailwoman/map-tui` decodifica i Mapbox Vector Tiles, applica gli stili ai layer visibili della mappa di base e produce frame puri a griglia di caratteri senza scrivere direttamente su `stdout`. Usa il browser interattivo da terminale pronto all'uso oppure incorpora i frame in Ink e in TUI personalizzate.

## Avvio rapido

Avvia il browser cartografico interattivo da terminale con qualsiasi file `.pmtiles` locale o archivio `https://`:

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

Oppure installalo come libreria:

```sh
npm install @mailwoman/map-tui
```

Richiede Node.js 24+ (`^24.22.3 || >=26.13.1`).

## Utilizzo programmatico

Apri un archivio PMTiles locale o remoto con `TileSource.open`, renderizza un viewport con `MapRenderer` e converti il `MapFrame` restituito in righe ANSI (oppure leggi direttamente i suoi buffer `chars` e `colors`):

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

## Controlli del browser interattivo

La CLI si apre sullo schermo alternativo per mantenere intatto lo scrollback del terminale e ripristina lo stato del terminale all'uscita.

### Tastiera

| Tasto                | Azione                           |
| -------------------- | -------------------------------- |
| `←` `↑` `↓` `→`      | Sposta di un ottavo del viewport |
| `h` `j` `k` `l`      | Sposta (scorciatoie Vim)         |
| `+` `=` `a`          | Aumenta lo zoom di un livello    |
| `-` `_` `z`          | Riduci lo zoom di un livello     |
| `q`, `Esc`, `Ctrl+C` | Esci                             |

### Mouse

Nei terminali che riportano gli eventi del mouse, scorri la rotellina per ingrandire verso il puntatore, trascina per spostare la mappa e fai clic per centrare il viewport su una cella.

### Flag CLI

| Flag                  | Scopo                                                                         |
| --------------------- | ----------------------------------------------------------------------------- |
| `--tiles <path\|url>` | Percorso locale `.pmtiles` o URL `https://` (predefinito: `$MAILWOMAN_TILES`) |
| `--lat <deg>`         | Latitudine centrale iniziale (predefinito `0`)                                |
| `--lon <deg>`         | Longitudine centrale iniziale (predefinito `0`)                               |
| `--zoom <level>`      | Livello di zoom iniziale, `0`–`24` (predefinito `2`)                          |
| `--help`, `-h`        | Stampa flag e scorciatoie da tastiera                                         |
| `--version`, `-v`     | Stampa la versione del pacchetto                                              |

## Archivi di tile

Questo pacchetto non include alcuna tile cartografica, così puoi gestire autonomamente copertura e hosting. Scarica build giornaliere globali o regionali da [protomaps.com/downloads](https://protomaps.com/downloads). Qualsiasi archivio conforme allo schema di layer [protomaps-basemap](https://github.com/protomaps/basemaps) (`earth`, `water`, `roads`, `boundaries`, `places`, …) viene renderizzato automaticamente.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dalla AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
