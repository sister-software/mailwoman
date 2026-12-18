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

# @mailwoman/resolver-wof-sqlite

Um backend SQLite rápido do gazetteer [Who's On First](https://whosonfirst.org/) para Node.js. Ele resolve consultas de lugares com FTS5, caixas delimitadoras R*Tree e tabelas de candidatos, e inclui matchers de lugares FST v7, contenção em polígonos, geocodificação reversa e leitores de pontos de endereço com chave.

## Instalação

```sh
npm install @mailwoman/resolver-wof-sqlite
```

Requer Node.js 22 ou mais recente para o módulo integrado `node:sqlite`.

## Início rápido

```ts
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFSQLitePlaceLookup({
	databasePath: "/path/to/whosonfirst-data-admin-us-latest.db",
	buildFTS: true,
})

const candidates = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
})

for (const place of candidates) {
	console.log(place.id, place.name, place.lat, place.lon, place.score)
}
```

## Roteamento multi-banco e filtros geográficos

Passe um array de caminhos de banco de dados para anexar bancos administrativos e postais em uma única conexão. As consultas são roteadas automaticamente por tipo de lugar com base nos nomes de esquema derivados (`admin_*`, `postalcode_*`), ou você pode atribuir entradas explícitas de `schemaName` e `placetypes`.

```ts
using lookup = new WOFSQLitePlaceLookup({
	databasePath: ["/data/whosonfirst-data-admin-us-latest.db", "/data/whosonfirst-data-postalcode-us-latest.db"],
})

const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

Filtre resultados com `near` para priorização por distância e limite de raio opcional, ou passe `bbox` para interseção de caixas delimitadoras R*Tree. Tokens simples correspondem a frases, e um `*` ao final executa uma busca por prefixo FTS5 (como `"902*"`).

## Construir o índice FTS5

As distribuições SQLite originais do Who's On First não incluem um índice FTS5. Construa `place_search` e `place_bbox` uma vez com `mailwoman gazetteer build fts <path>` ou programaticamente:

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

`WOFSQLitePlaceLookup` verifica na construção que qualquer banco contendo uma tabela `spr` também possua uma tabela `place_search` e um nome de esquema roteável, falhando cedo em vez de retornar resultados vazios silenciosamente.

## Recursos adicionais

| Exportação / subcaminho                                    | Função                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `WOFCandidateTableLookup`                                  | Consulta em uma única etapa sobre tabelas de candidatos pré-construídas                           |
| `WOFReverseGeocoder`                                       | Geocodificação reversa de ponto em polígono e caixa delimitadora                                  |
| `WOFPolygonStore` (`./polygon-store`)                      | Consultas em cache de geometrias de polígonos GeoJSON e `containsPoint`                           |
| `placesIntersecting` (`./extent`)                          | Interseção de extensões de caixa delimitadora e polígono com frações de cobertura                 |
| `resolvePlacePopulations` (`./population`)                 | Consultas canônicas de população com procedência de safra                                         |
| `@mailwoman/resolver-wof-sqlite/fst`                       | Leitor e serializador FST v7 para preenchimento automático offline e priors do decodificador      |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | Leitor assíncrono de pontos de endereço com chave compartilhado entre Node, navegadores e Workers |

Cada `WOFSQLitePlaceLookup` possui uma conexão `node:sqlite` serializada. Para servidores concorrentes, crie uma instância por worker ou slot do pool.

## Atribuição de dados

Os dados do Who's On First são licenciados sob [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/). Aplicações que exibem resultados resolvidos do Who's On First devem incluir atribuição como:

> Dados de lugares do [Who's On First](https://whosonfirst.org/) © Mapzen e colaboradores, CC-BY 4.0.

## Relacionados

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — motor de classificação e coerência em nível de árvore
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — equivalente em WebAssembly para navegador
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — cliente SQLite tipado com Kysely
- [Documentação da Mailwoman](https://mailwoman.post)

## Licença

Sob licença dupla `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license). Os dados do Who's On First são licenciados separadamente sob CC-BY 4.0.
