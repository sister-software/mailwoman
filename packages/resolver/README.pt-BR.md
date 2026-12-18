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

# @mailwoman/resolver

Resolva trechos analisados de uma `AddressTree` para lugares reais, coordenadas e hierarquia administrativa. `@mailwoman/resolver` gerencia a classificação de candidatos, as verificações de coerência geográfica e a ordenação por especificidade, mantendo-se independente de qualquer banco de dados ou camada de transporte específica.

## Instalação

```sh
npm install @mailwoman/resolver
```

## Início rápido

Combine `createWOFResolver` com qualquer `ResolverBackend`, como [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) no Node ou [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) no navegador:

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFSQLitePlaceLookup({ databasePath: "/path/to/admin.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

`resolveTree` retorna uma nova `AddressTree` na qual os nós correspondidos incluem `lat`, `lon`, um `placeID` com prefixo da fonte (como `wof:85940195`) e metadados do resolvedor. Trechos sem correspondência permanecem inalterados.

## Design independente de backend

`createWOFResolver` aceita qualquer objeto que implemente `ResolverBackend` de `@mailwoman/core/resolver`. Use `RemoteResolver` de `@mailwoman/resolver` para delegar a resolução da árvore via HTTP quando um gazetteer local não estiver disponível.

Duas invariantes valem para todos os backends:

- **Coordenadas ausentes permanecem ausentes.** Registros sem localização no gazetteer (`0, 0`) nunca preenchem `lat` ou `lon`, portanto `node.lat != null` sempre indica uma posição real.
- **Trechos não resolvidos permanecem não resolvidos.** O resolvedor nunca inventa um centroide nem descarta um trecho analisado cuja consulta falhou.

## Coerência e classificação

A resolução independente por trecho produz inconsistências geográficas entre homônimos. O resolvedor executa passagens em toda a árvore para manter as respostas coerentes:

| Subcaminho                                       | Função                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------ |
| `@mailwoman/resolver/resolve`                    | Percurso de cima para baixo da árvore com `createWOFResolver`                  |
| `@mailwoman/resolver/admin/winner`               | `adminLadderForNodes` e `resolvedSpecificity` para selecionar o lugar vencedor |
| `@mailwoman/resolver/admin/containment`          | Particionar candidatos por contenção administrativa                            |
| `@mailwoman/resolver/postcode/country-coherence` | Verificar a concordância do formato do código postal com o país inferido       |
| `@mailwoman/resolver/postcode/shape-coherence`   | Excluir trechos de código postal implausíveis conforme a sintaxe do país       |
| `@mailwoman/resolver/span-rescore`               | Usar vizinhos resolvidos como evidência para trechos ambíguos                  |
| `@mailwoman/resolver/street/evidence`            | Classificar localidades usando correspondências em nível de logradouro         |
| `@mailwoman/resolver/plausibility`               | Detectar coordenadas resolvidas fora do país esperado                          |
| `@mailwoman/resolver/remote-resolver`            | Cliente HTTP `RemoteResolver`                                                  |

A especificidade dos códigos postais se adapta ao sistema postal de cada país: códigos postais de nível unitário (como os códigos unitários do Reino Unido, o PC6 neerlandês e os LDUs urbanos canadenses) e códigos postais alemães detalhados ficam à frente de localidades, enquanto códigos postais de área mais amplos ficam abaixo delas.

## Relacionados

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — backend SQLite Who's On First para Node.js
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — backend Who's On First para navegador via WebAssembly e intervalos HTTP
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — tipos `AddressTree` e `ResolverBackend`
- [Documentação da Mailwoman](https://mailwoman.post)

## Licença

Sob licença dupla `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
