<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# mailwoman

<p>
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="versão no npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Testes" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licença" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="versão do Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

Analise, geocodifique e associe endereços internacionais offline em Node.js, contêineres e navegadores.

`mailwoman` é distribuído em um único `npm install` com uma CLI, uma biblioteca TypeScript e o modelo neural global de ~22 MiB com cobertura de mais de 215 regiões nos alfabetos latino e CJK. Combine-o com camadas de dados SQLite locais para geocodificação do planeta inteiro em menos de 1 GB de RAM, com `@mailwoman/match` e `@mailwoman/entity-resolution` para correspondência de registros baseada em componentes, ou com servidores drop-in compatíveis com Nominatim, Photon, libpostal e OGC API.

## Início rápido

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

```sh
npm install mailwoman
```

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// {
//   house_number: "1600",
//   street: "Amphitheatre",
//   street_suffix: "Parkway",
//   locality: "Mountain View",
//   region: "CA",
//   postcode: "94043"
// }
```

Requer Node.js 24+ (`^24.24 || >=26.15.1`).

## Como funciona

O Mailwoman divide a compreensão de endereços em duas metades bem definidas:

- **Um codificador neural compacto aprende a gramática.** Um transformer byte-stem de 22,6M de parâmetros executa classificação de tokens BIO em um esquema postal de 49 rótulos. Ele é não generativo, determinístico e rápido em CPU.
- **Um gazetteer local conhece a geografia.** Um banco SQLite do Who's On First com rastreamento de proveniência resolve os componentes analisados em lugares reais e coordenadas.

O conhecimento geográfico chega na inferência como âncoras suaves de entrada — orientando a classificação sem sobrescrever o modelo. Cada nó analisado registra uma pontuação de confiança do decodificador, e uma tabela opcional de calibração isotônica pode mapear pontuações brutas para frequências observadas em uma versão correspondente do modelo.

## CLI

```sh
# Analisar um endereço
mailwoman parse "123 Main St, Springfield, IL 62701"

# Analisar com um locale explícito
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Baixar o gazetteer mundial de lugares e geocodificar localmente
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# Listar lugares administrativos dentro de uma caixa delimitadora
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Buscar pontos de interesse perto de um lugar âncora
mailwoman poi "Chinese restaurants in London"

# Remover duplicatas de registros entre conjuntos de dados
mailwoman registry run --sources config.json --out entities.geojson

# Inspecionar sua instalação local e ver correções em um comando
mailwoman doctor
```

## API da biblioteca

`createParser` carrega o modelo global incluído uma única vez e o mantém aquecido entre chamadas. Libere-o automaticamente com `await using`, ou mantenha uma instância em um servidor de longa duração e chame `await parser[Symbol.asyncDispose]()` ao encerrar.

```ts
import { createParser, decodeAsJSON, decodeAsTuples } from "mailwoman"

await using parser = await createParser({
	locale: "en-US",
	caseNormalization: "title-case",
})

const result = await parser.parse("350 5th Ave, New York, NY 10118", {
	locale: "en-US",
	placerCountryUse: "filter",
})

const json = decodeAsJSON(result.tree)
const tuples = decodeAsTuples(result.tree)

for (const root of result.tree.roots) {
	console.log(`${root.tag}: "${root.value}" (${root.confidence.toFixed(2)})`)
}
```

Cada chamada retorna um `PipelineResult` contendo:

- `tree` — `AddressTree` hierárquico com uma pontuação de confiança em cada nó
- `kind` — tipo de consulta detectado (`structured_address`, `postcode_only`, `locality_only`, …) e confiança
- `locale` — locale detectado ou informado
- `queryShape` — priors estruturais de entrada
- `timing` — detalhamento do tempo real por estágio

## Geocodificação de endereços e camadas espaciais

Baixe o gazetteer mundial com `mailwoman data pull places`, ou instale `@mailwoman/resolver-wof-sqlite` para resolução programática de coordenadas:

```sh
# Resolução de coordenadas (`mailwoman geocode` e `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

Programaticamente, combine `WOFCandidateTableLookup` (de `@mailwoman/resolver-wof-sqlite`) com `createWOFResolver` (de `@mailwoman/resolver`) e passe o resolver para `createRuntimePipeline` de `mailwoman/engine/runtime-pipeline`. As raízes resolvidas em `result.tree` passam então a conter `placeID` e coordenadas.

Quando nenhuma camada de pontos de endereço ou de interpolação de ruas corresponde, a resolução percorre uma hierarquia administrativa de coordenadas ajustada à geografia de cada país:

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Germany                            →   postcode, locality, dependent_locality, region, country
all other countries                →   locality, dependent_locality, postcode, region, country
```

Para implantações em navegador e Worker, consulte [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) para inferência WASM SIMD (`model.mwn1`) e um Parser Web Worker fora da thread principal.

## Agregação de pontos de interesse

Classifique cidades, regiões ou países a partir de `poi-rollups.db` e `admin-global-priority.db` com `mailwoman/poi/aggregate`:

```ts
import { wofExtractPathsByName } from "@mailwoman/resolver-wof-sqlite/paths"
import { poiRollupsDatabasePath, type POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { aggregatePOIs, POIAggregateGroupBy, POIAggregateMetric } from "mailwoman/poi/aggregate"

using rollupsDB = await openBuiltClient<POIRollupDatabase>(poiRollupsDatabasePath())
using adminDB = await openBuiltClient<PopulationDatabase>(wofExtractPathsByName().adminGlobalPriority)

const result = await aggregatePOIs(
	{
		category: "Chinese restaurants",
		groupBy: POIAggregateGroupBy.Country,
		grouping: "europe",
		metric: POIAggregateMetric.PerCapita,
		limit: 10,
	},
	{ rollupsDB, adminDB }
)
```

## Pacotes do ecossistema

Cada estágio do pipeline e cada superfície de execução é publicado como um pacote próprio. `mailwoman` conecta a stack principal pronta para uso.

| Pacote                                                                                             | Papel                                                                                                                               |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | CLI principal e biblioteca `createParser`                                                                                           |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | Gerador de projetos para fluxos de navegador, Docker, proxy, deduplicação e BYOD                                                    |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | Tipos centrais, coordenador de pipeline, decodificador e dicionários                                                                |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | Runtime de inferência neural (Rust N-API `NativeNeuralRunner` padrão no Node com fallback ONNX Runtime e WASM SIMD nos navegadores) |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | Pesos incluídos do modelo global byte-stem en-US                                                                                    |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | Tabelas postais de referência, regras por país e formatação de endereços                                                            |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | Carregador de releases para navegador, cliente parser Web Worker e pacotes offline                                                  |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | API unificada HTTP + OGC API (Common, Features, Search, DGGS) + OpenAPI 3.1                                                         |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | Servidor MCP local para agentes de IA                                                                                               |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | API HTTP drop-in compatível com Nominatim                                                                                           |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | API HTTP drop-in de preenchimento automático compatível com Photon                                                                  |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | API HTTP drop-in de análise e expansão compatível com libpostal                                                                     |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | Controle geocodificador MapLibre GL JS sem React e adaptador HTTP                                                                   |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | Componentes de exploração React e hooks headless                                                                                    |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | Deduplicação de endereços e correspondência de registros entre conjuntos de dados                                                   |

## Documentação

- [Documentação e guias](https://mailwoman.post)
- [Visão geral do produto](https://mailwoman.post/product)
- [Repositório no GitHub](https://github.com/sister-software/mailwoman)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
