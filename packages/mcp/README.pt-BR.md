<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/mcp

Forneça ao Claude, Codex, Cursor ou a qualquer agente compatível com MCP análise de endereços offline, geocodificação, busca de POI, agregação espacial e exportação em OverpassQL via stdio.

`@mailwoman/mcp` é executado como um subprocesso local sem chaves de API externas e carrega os pesos do modelo e os bancos de dados SQLite sob demanda na primeira chamada de ferramenta.

## Início rápido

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

Ou instale global ou localmente com o npm:

```sh
npm install @mailwoman/mcp
```

Execute `npx -y @mailwoman/mcp --help` para inspecionar as flags da CLI (`--poi-db`, `--poi-rollups-db`, `--telecom`, `--all-tools`, `--version`).

## Ferramentas padrão

Cada ferramenta declara os indicadores MCP `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` e `openWorldHint: false`.

| Ferramenta                  | Finalidade                                                                                    | Bancos de dados locais necessários                                          |
| --------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `mailwoman_parse`           | Analisa um endereço postal em texto livre (ou uma consulta de POI com `poi: true`)            | Nenhum para análise simples. Gazetteer quando `poi: true`                   |
| `mailwoman_geocode`         | Executa a cascata de geocodificação em nível de logradouro                                    | Gazetteer (`candidate.db` ou extrações WOF)                                 |
| `mailwoman_places_in_bbox`  | Lista entidades administrativas que intersectam uma caixa delimitadora WGS-84                 | `admin-global-priority.db` (mais `wof-polygons*.db` opcional)               |
| `mailwoman_poi_search`      | Extrai a intenção de POI e pesquisa em `poi.db` com paginação por caixa delimitadora ou raio  | Gazetteer e `poi.db` (descoberto automaticamente em `$MAILWOMAN_DATA_ROOT`) |
| `mailwoman_poi_aggregate`   | Classifica cidades, regiões ou países por contagem de POI, taxa per capita e participação     | `poi-rollups.db` e `admin-global-priority.db`                               |
| `mailwoman_overpass_export` | Gera OverpassQL com escopo de país a partir de uma consulta de POI sem fazer chamadas de rede | Gazetteer para resolução de âncora                                          |
| `mailwoman_layer_manifest`  | Lê o manifesto de proveniência e o resumo de cobertura de um banco de camada espacial         | Caminho para o arquivo `.db`                                                |

Quando `poi.db` ou `poi-rollups.db` existe em `$MAILWOMAN_DATA_ROOT/db/poi/`, o servidor os detecta automaticamente. Construa `poi-rollups.db` localmente com `mailwoman gazetteer build poi rollups`.

## Ferramentas opcionais de telecomunicações (`--telecom`)

Passe `--telecom` (ou `--all-tools`) em `args` para registrar também quatro ferramentas da FCC dos EUA para banda larga e declarantes:

| Ferramenta                       | Finalidade                                                                            | Bancos de dados locais necessários                                 |
| -------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `mailwoman_bdc_filing_landscape` | Lê um censo de registros `bdc.db` sobre blocos censitários ou células H3              | `bdc.db`                                                           |
| `mailwoman_plausibility_check`   | Avalia uma alegação de serviço de banda larga frente a registros de declarações e POI | `bdc.db` e `poi.db` opcionais. Gazetteer ao geocodificar `address` |
| `mailwoman_filer_lookup`         | Lê a tabela de correspondência de identidade de declarantes da FCC em `filer.db`      | `filer.db`                                                         |
| `mailwoman_filer_family`         | Lê a participação em grupos corporativos em `filer.db`                                | `filer.db`                                                         |

## Exemplos de prompts

Depois de conectados, os agentes respondem a perguntas espaciais diretamente a partir dos seus bancos de dados locais:

- `"Find all Chinese restaurants in London"` — chama `mailwoman_poi_search` com paginação por caixa delimitadora de área.
- `"Which cities in the UK have the most Chinese restaurants?"` — chama `mailwoman_poi_aggregate` agrupado por localidade com proveniência de contenção por polígono.
- `"Which European countries have the most Chinese restaurants per capita?"` — chama `mailwoman_poi_aggregate` usando denominadores populacionais do Who's On First e diagnósticos de cobertura.
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — chama `mailwoman_places_in_bbox` com frações de cobertura por polígono ou caixa delimitadora.

Consulte o [guia de MCP](https://mailwoman.post/guides/use-mcp) e o [guia de agregação de POI](https://mailwoman.post/guides/aggregate-pois) para os esquemas completos das ferramentas.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
