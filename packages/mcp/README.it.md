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

# @mailwoman/mcp

Fornisci a Claude, Codex, Cursor o a qualsiasi agente compatibile con MCP il parsing di indirizzi offline, la geocodifica, la ricerca di POI, l'aggregazione spaziale e l'esportazione in OverpassQL tramite stdio.

`@mailwoman/mcp` viene eseguito come sottoprocesso locale senza chiavi API esterne e carica i pesi del modello e i database SQLite in modo differito alla prima chiamata di uno strumento.

## Avvio rapido

### Claude Code, Claude Desktop e Cursor (`mcpServers` JSON)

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

Oppure installa il pacchetto globalmente o localmente con npm:

```sh
npm install @mailwoman/mcp
```

Esegui `npx -y @mailwoman/mcp --help` per esaminare i flag CLI (`--poi-db`, `--poi-rollups-db`, `--telecom`, `--all-tools`, `--version`).

## Strumenti predefiniti

Ogni strumento dichiara i suggerimenti MCP `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` e `openWorldHint: false`.

| Strumento                   | Scopo                                                                                            | Database locali richiesti                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `mailwoman_parse`           | Analizza un indirizzo postale in testo libero (o una query POI con `poi: true`)                  | Nessuno per il parsing semplice. Gazetteer quando `poi: true`             |
| `mailwoman_geocode`         | Esegue la cascata di geocodifica a livello stradale                                              | Gazetteer (`candidate.db` o estratti WOF)                                 |
| `mailwoman_places_in_bbox`  | Elenca le entità amministrative che intersecano un riquadro di delimitazione WGS-84              | `admin-global-priority.db` (più `wof-polygons*.db` opzionale)             |
| `mailwoman_poi_search`      | Estrae l'intento POI e cerca in `poi.db` con paginazione per riquadro di delimitazione o radiale | Gazetteer e `poi.db` (rilevato automaticamente in `$MAILWOMAN_DATA_ROOT`) |
| `mailwoman_poi_aggregate`   | Classifica città, regioni o paesi per conteggio POI, tasso pro capite e quota                    | `poi-rollups.db` e `admin-global-priority.db`                             |
| `mailwoman_overpass_export` | Converte una query POI in OverpassQL con ambito nazionale senza eseguire richieste di rete       | Gazetteer per la risoluzione dell'ancora                                  |
| `mailwoman_layer_manifest`  | Legge il manifesto di provenienza e il riepilogo di copertura di un database di layer spaziale   | Percorso del file `.db`                                                   |

Quando `poi.db` o `poi-rollups.db` si trova in `$MAILWOMAN_DATA_ROOT/db/poi/`, il server li rileva automaticamente. Genera `poi-rollups.db` localmente con `mailwoman gazetteer build poi rollups`.

## Strumenti telecom opzionali (`--telecom`)

Passa `--telecom` (o `--all-tools`) in `args` per registrare anche quattro strumenti statunitensi FCC per banda larga e dichiaranti:

| Strumento                        | Scopo                                                                                             | Database locali richiesti                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `mailwoman_bdc_filing_landscape` | Legge un censimento delle dichiarazioni `bdc.db` su blocchi censuari o celle H3                   | `bdc.db`                                                                 |
| `mailwoman_plausibility_check`   | Valuta una dichiarazione di servizio a banda larga rispetto ai dati delle dichiarazioni e dei POI | `bdc.db` e `poi.db` opzionali. Gazetteer per la geocodifica di `address` |
| `mailwoman_filer_lookup`         | Legge la tabella di corrispondenza delle identità dei dichiaranti FCC da `filer.db`               | `filer.db`                                                               |
| `mailwoman_filer_family`         | Legge l'appartenenza ai gruppi societari da `filer.db`                                            | `filer.db`                                                               |

## Prompt di esempio

Una volta connessi, gli agenti rispondono a domande spaziali direttamente dai tuoi database locali:

- `"Find all Chinese restaurants in London"` — chiama `mailwoman_poi_search` con paginazione per riquadro di delimitazione dell'area.
- `"Which cities in the UK have the most Chinese restaurants?"` — chiama `mailwoman_poi_aggregate` raggruppato per località con provenienza di contenimento poligonale.
- `"Which European countries have the most Chinese restaurants per capita?"` — chiama `mailwoman_poi_aggregate` utilizzando i denominatori demografici di Who's On First e la diagnostica di copertura.
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — chiama `mailwoman_places_in_bbox` con quote di copertura per poligono o riquadro di delimitazione.

Consulta la [guida MCP](https://mailwoman.post/guides/use-mcp) e la [guida all'aggregazione POI](https://mailwoman.post/guides/aggregate-pois) per gli schemi completi degli strumenti.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esenta dagli obblighi AGPL di condivisione del codice sorgente — vedi [mailwoman.post/license](https://mailwoman.post/license).
