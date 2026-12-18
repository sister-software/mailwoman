<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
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

Explora mapas vectoriales directamente en tu terminal — o renderiza cuadrículas braille `MapFrame` de forma programática desde cualquier archivo [PMTiles](https://protomaps.com/) local o remoto.

`@mailwoman/map-tui` decodifica Mapbox Vector Tiles, aplica estilos a las capas visibles del mapa base y genera fotogramas puros de cuadrícula de caracteres sin escribir directamente en `stdout`. Usa el navegador interactivo de terminal listo para usar o integra fotogramas dentro de Ink y TUIs personalizadas.

## Inicio rápido

Inicia el navegador interactivo de mapas en terminal con cualquier archivo `.pmtiles` local o archivo `https://`:

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

O instálalo como biblioteca:

```sh
npm install @mailwoman/map-tui
```

Requiere Node.js 24+ (`^24.22.3 || >=26.13.1`).

## Uso programático

Abre un archivo PMTiles local o remoto con `TileSource.open`, renderiza una vista con `MapRenderer` y convierte el `MapFrame` devuelto en líneas ANSI (o lee directamente sus búferes `chars` y `colors`):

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

## Controles del navegador interactivo

La CLI se abre en la pantalla alternativa para que el historial de desplazamiento de tu terminal permanezca intacto y restaura el estado de la terminal al salir.

### Teclado

| Tecla                | Acción                                 |
| -------------------- | -------------------------------------- |
| `←` `↑` `↓` `→`      | Desplazar una octava parte de la vista |
| `h` `j` `k` `l`      | Desplazar (atajos de Vim)              |
| `+` `=` `a`          | Acercar un nivel                       |
| `-` `_` `z`          | Alejar un nivel                        |
| `q`, `Esc`, `Ctrl+C` | Salir                                  |

### Ratón

En terminales que informan eventos de ratón, gira la rueda para hacer zoom hacia el puntero, arrastra para desplazar y haz clic para centrar la vista en una celda.

### Opciones de CLI

| Opción                | Propósito                                                               |
| --------------------- | ----------------------------------------------------------------------- |
| `--tiles <path\|url>` | Ruta local `.pmtiles` o URL `https://` (por defecto `$MAILWOMAN_TILES`) |
| `--lat <deg>`         | Latitud central inicial (por defecto `0`)                               |
| `--lon <deg>`         | Longitud central inicial (por defecto `0`)                              |
| `--zoom <level>`      | Nivel de zoom inicial, `0`–`24` (por defecto `2`)                       |
| `--help`, `-h`        | Mostrar opciones y atajos de teclado                                    |
| `--version`, `-v`     | Mostrar versión del paquete                                             |

## Archivos de teselas

Este paquete no incluye ninguna tesela de mapa para que controles tu propia cobertura y alojamiento. Descarga compilaciones diarias globales o regionales desde [protomaps.com/downloads](https://protomaps.com/downloads). Cualquier archivo compatible con el esquema de capas de [protomaps-basemap](https://github.com/protomaps/basemaps) (`earth`, `water`, `roads`, `boundaries`, `places`, …) se renderiza automáticamente.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
