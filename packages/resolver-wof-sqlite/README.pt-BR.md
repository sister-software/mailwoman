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

# @mailwoman/resolver-wof-sqlite

Um backend SQLite rápido do gazetteer [Who's On First](https://whosonfirst.org/) para Node.js. Ele resolve consultas de lugares com FTS5, caixas delimitadoras R*Tree e tabelas de candidatos, e inclui matchers de lugares FST v7, contenção em polígonos, geocodificação reversa e leitores de pontos de endereço com chave.

## Instalação

```sh
npm install @mailwoman/resolver-wof-sqlite
```

Requer Node.js 22 ou mais recente para o módulo integrado `node:sqlite`.

## Início rápido

```ts
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFCandidateTableLookup({
	databasePath: "/path/to/candidate.db",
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

## Filtros geográficos e recuperação de erros de digitação

`WOFCandidateTableLookup` resolve locais administrativos, exônimos, aliases de cidades postais e códigos postais a partir de um único arquivo `candidate.db`, com recuperação de erros de digitação `candidate_del1` e filtros opcionais `near` e `bbox`.

```ts
const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

## Construir o índice `place_bbox` para geocodificação reversa

As distribuições SQLite originais do Who's On First não incluem o índice R*Tree `place_bbox`. `mailwoman gazetteer build admin` cria esses índices automaticamente, ou você pode construí-los programaticamente:

```ts
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/admin-global-priority.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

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

Cada `WOFCandidateTableLookup` possui uma conexão `node:sqlite` serializada. Para servidores concorrentes, crie uma instância por worker ou slot do pool.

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
