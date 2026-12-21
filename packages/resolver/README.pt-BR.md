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
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFCandidateTableLookup({ databasePath: "/path/to/candidate.db" })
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
