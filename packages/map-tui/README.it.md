<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
