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
