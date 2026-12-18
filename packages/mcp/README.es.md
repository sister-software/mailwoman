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

# @mailwoman/mcp

Proporcione a Claude, Codex, Cursor o cualquier agente compatible con MCP análisis de direcciones sin conexión, geocodificación, búsqueda de POI, agregación espacial y exportación a OverpassQL mediante stdio.

`@mailwoman/mcp` se ejecuta como un subproceso local sin claves de API externas y carga los pesos del modelo y las bases de datos SQLite de forma diferida en la primera llamada a una herramienta.

## Inicio rápido

### Claude Code, Claude Desktop y Cursor (`mcpServers` JSON)

```json
{
	"mcpServers": {
		"mailwoman": {
			"command": "npx",
			"args": ["-y", "@mailwoman/mcp"],
			"env": {
				"MAILWOMAN_DATA_ROOT": "/path/to/mailwoman-data"
			}
		}
	}
}
```

### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.mailwoman]
command = "npx"
args = ["-y", "@mailwoman/mcp"]

[mcp_servers.mailwoman.env]
MAILWOMAN_DATA_ROOT = "/path/to/mailwoman-data"
```

O instale el paquete de forma global o local con npm:

```sh
npm install @mailwoman/mcp
```

Ejecute `npx -y @mailwoman/mcp --help` para consultar las opciones de la CLI (`--poi-db`, `--poi-rollups-db`, `--telecom`, `--all-tools`, `--version`).

## Herramientas predeterminadas

Cada herramienta declara las anotaciones MCP `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` y `openWorldHint: false`.

| Herramienta                 | Propósito                                                                                    | Bases de datos locales necesarias                                            |
| --------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `mailwoman_parse`           | Analiza una dirección postal en texto libre (o una consulta de POI con `poi: true`)          | Ninguna para análisis simple. Nomenclátor cuando `poi: true`                 |
| `mailwoman_geocode`         | Ejecuta la cascada de geocodificación a nivel de calle                                       | Nomenclátor (`candidate.db` o extractos de WOF)                              |
| `mailwoman_places_in_bbox`  | Enumera entidades administrativas que intersecan un cuadro delimitador WGS-84                | `admin-global-priority.db` (más `wof-polygons*.db` opcional)                 |
| `mailwoman_poi_search`      | Extrae la intención de POI y busca en `poi.db` con paginación por cuadro delimitador o radio | Nomenclátor y `poi.db` (detectado automáticamente en `$MAILWOMAN_DATA_ROOT`) |
| `mailwoman_poi_aggregate`   | Clasifica ciudades, regiones o países por recuento de POI, tasa per cápita y proporción      | `poi-rollups.db` y `admin-global-priority.db`                                |
| `mailwoman_overpass_export` | Convierte una consulta de POI en OverpassQL limitado al país sin realizar consultas de red   | Nomenclátor para resolución de anclas                                        |
| `mailwoman_layer_manifest`  | Lee el manifiesto de procedencia y el resumen de cobertura de una base de datos de capa      | Ruta al archivo `.db`                                                        |

Cuando `poi.db` o `poi-rollups.db` existe en `$MAILWOMAN_DATA_ROOT/db/poi/`, el servidor los detecta automáticamente. Genere `poi-rollups.db` localmente con `mailwoman gazetteer build poi rollups`.

## Herramientas opcionales de telecomunicaciones (`--telecom`)

Pase `--telecom` (o `--all-tools`) en `args` para registrar además cuatro herramientas de banda ancha y declarantes de la FCC de EE. UU.:

| Herramienta                      | Propósito                                                                                  | Bases de datos locales necesarias                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `mailwoman_bdc_filing_landscape` | Lee un censo de declaraciones de `bdc.db` sobre bloques censales o celdas H3               | `bdc.db`                                                                 |
| `mailwoman_plausibility_check`   | Evalúa una afirmación de servicio de banda ancha frente a registros de declaraciones y POI | Opcionalmente `bdc.db` y `poi.db`. Nomenclátor al geocodificar `address` |
| `mailwoman_filer_lookup`         | Lee la tabla de equivalencias de identidad de declarantes de la FCC en `filer.db`          | `filer.db`                                                               |
| `mailwoman_filer_family`         | Lee la pertenencia a grupos corporativos en `filer.db`                                     | `filer.db`                                                               |

## Ejemplos de indicaciones

Una vez conectados, los agentes responden preguntas espaciales directamente desde sus bases de datos locales:

- `"Find all Chinese restaurants in London"` — invoca `mailwoman_poi_search` con paginación por cuadro delimitador de área.
- `"Which cities in the UK have the most Chinese restaurants?"` — invoca `mailwoman_poi_aggregate` agrupado por localidad con procedencia de contención poligonal.
- `"Which European countries have the most Chinese restaurants per capita?"` — invoca `mailwoman_poi_aggregate` usando denominadores de población de Who's On First y diagnósticos de cobertura.
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — invoca `mailwoman_places_in_bbox` con cuotas de cobertura por polígono o cuadro delimitador.

Consulte la [guía de MCP](https://mailwoman.post/guides/use-mcp) y la [guía de agregación de POI](https://mailwoman.post/guides/aggregate-pois) para ver los esquemas completos de las herramientas.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
