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

# @mailwoman/mcp

Statten Sie Claude, Codex, Cursor oder beliebige MCP-kompatible Agenten über stdio mit Offline-Adressparsing, Geokodierung, POI-Suche, räumlicher Aggregation und OverpassQL-Export aus.

`@mailwoman/mcp` läuft als lokaler Unterprozess ohne externe API-Schlüssel und lädt Modellgewichte sowie SQLite-Datenbanken erst beim ersten Tool-Aufruf.

## Schnellstart

### Claude Code, Claude Desktop und Cursor (`mcpServers` JSON)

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

Oder installieren Sie das Paket global oder lokal mit npm:

```sh
npm install @mailwoman/mcp
```

Führen Sie `npx -y @mailwoman/mcp --help` aus, um die CLI-Flags (`--poi-db`, `--poi-rollups-db`, `--telecom`, `--all-tools`, `--version`) anzuzeigen.

## Standard-Tools

Jedes Tool deklariert die MCP-Hinweise `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` und `openWorldHint: false`.

| Tool                        | Zweck                                                                                              | Erforderliche lokale Datenbanken                                        |
| --------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `mailwoman_parse`           | Parst eine Freitext-Postadresse (oder eine POI-Abfrage mit `poi: true`)                            | Keine für reines Parsing. Gazetteer bei `poi: true`                     |
| `mailwoman_geocode`         | Führt die Geokodierungskaskade auf Straßenebene aus                                                | Gazetteer (`candidate.db` oder WOF-Extrakte)                            |
| `mailwoman_places_in_bbox`  | Listet Verwaltungseinheiten auf, die eine WGS-84-Bounding-Box schneiden                            | `admin-global-priority.db` (plus optional `wof-polygons*.db`)           |
| `mailwoman_poi_search`      | Extrahiert die POI-Intention und durchsucht `poi.db` mit Bounding-Box- oder radialer Paginierung   | Gazetteer und `poi.db` (automatisch aus `$MAILWOMAN_DATA_ROOT` erkannt) |
| `mailwoman_poi_aggregate`   | Erstellt Ranglisten von Städten, Regionen oder Ländern nach POI-Anzahl, Pro-Kopf-Rate und Anteil   | `poi-rollups.db` und `admin-global-priority.db`                         |
| `mailwoman_overpass_export` | Erzeugt länderspezifisches OverpassQL aus einer POI-Abfrage, ohne eine Netzwerkanfrage auszuführen | Gazetteer zur Ankerauflösung                                            |
| `mailwoman_layer_manifest`  | Liest das Herkunftsmanifest und die Abdeckungsübersicht einer räumlichen Layer-Datenbank           | Pfad zur `.db`-Datei                                                    |

Wenn `poi.db` oder `poi-rollups.db` unter `$MAILWOMAN_DATA_ROOT/db/poi/` liegt, erkennt der Server sie automatisch. Erstellen Sie `poi-rollups.db` lokal mit `mailwoman gazetteer build poi rollups`.

## Optionale Telekommunikations-Tools (`--telecom`)

Übergeben Sie `--telecom` (oder `--all-tools`) in `args`, um zusätzlich vier US-FCC-Breitband- und Melder-Tools zu registrieren:

| Tool                             | Zweck                                                                              | Erforderliche lokale Datenbanken                                     |
| -------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `mailwoman_bdc_filing_landscape` | Liest eine `bdc.db`-Meldungsstatistik über Census-Blöcke oder H3-Zellen            | `bdc.db`                                                             |
| `mailwoman_plausibility_check`   | Bewertet eine angegebene Breitbandverfügbarkeit anhand von Meldungs- und POI-Daten | Optional `bdc.db` und `poi.db`. Gazetteer bei Geokodierung `address` |
| `mailwoman_filer_lookup`         | Liest die FCC-Melder-Identitätszuordnung aus `filer.db`                            | `filer.db`                                                           |
| `mailwoman_filer_family`         | Liest die Konzernzugehörigkeit aus `filer.db`                                      | `filer.db`                                                           |

## Beispiel-Prompts

Sobald eine Verbindung besteht, beantworten Agenten räumliche Fragen direkt aus Ihren lokalen Datenbanken:

- `"Find all Chinese restaurants in London"` — ruft `mailwoman_poi_search` mit Flächen-Bounding-Box-Paginierung auf.
- `"Which cities in the UK have the most Chinese restaurants?"` — ruft `mailwoman_poi_aggregate` gruppiert nach Ort mit Polygon-Enthaltenseinsnachweis auf.
- `"Which European countries have the most Chinese restaurants per capita?"` — ruft `mailwoman_poi_aggregate` mit Who's-On-First-Bevölkerungsnennern und Abdeckungsdiagnostik auf.
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — ruft `mailwoman_places_in_bbox` mit Polygon- oder Bounding-Box-Abdeckungsanteilen auf.

Vollständige Tool-Schemas finden Sie im [MCP-Leitfaden](https://mailwoman.post/guides/use-mcp) und im [Leitfaden zur POI-Aggregation](https://mailwoman.post/guides/aggregate-pois).

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflicht zur Offenlegung des Quellcodes auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
