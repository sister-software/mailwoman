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

# @mailwoman/postcode

Validação de sintaxe de códigos postais internacionais, detecção de trechos (_spans_), verificação de preenchimento parcial e leitores binários de códigos postais sem cópia (_zero-copy_). Tudo opera em memória sobre strings ou buffers `Uint8Array`, sem dependências do sistema de arquivos.

## Instalação

```sh
npm install @mailwoman/postcode
```

## Início rápido

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

Verifique se um prefixo parcial de código postal pode ser completado até formar um código válido, ou detecte trechos de código postal dentro de uma linha de endereço completa:

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## Sintaxe, pertencimento e geografia

`@mailwoman/postcode` mantém três questões distintas separadas:

- **Sintaxe (`acceptPostcode`, `hasPostcodeForm`, `countriesFromPostcodeFormat`, `canComplete`):** Verifica se um valor completo ou parcial corresponde à gramática de código postal de um país (incluindo variantes escritas comuns, como o ZIP+4 dos EUA sem hífen). Um formato compartilhado, como cinco dígitos, retorna todos os países correspondentes.
- **Pertencimento (`PostcodeBinaryLookup`, `RangePostcodeBinaryLookup`, `PostcodePrefixIndexLookup`):** Lê binários compactos `PCB1` de códigos exatos e índices de prefixo `PFX1` a partir de um `Uint8Array` ou intervalo de bytes HTTP para verificar códigos alocados sem carregar uma tabela hash em JavaScript.
- **Geografia (`subregionsForPostcode`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality`):** Mapeia prefixos para sub-regiões e expõe níveis medidos de granularidade de códigos postais (nível de unidade vs. nível de área).

## Exportações de subcaminhos

| Subcaminho                                   | Principais exportações                                                                                                                                                                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | Família de gramáticas `postal`, `postalCandidates`, `acceptingCountries`, `splitPrintedPostcode`                                                                                                                             |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape` (compõe os reconhecedores `structure` e `postal`)                                                                                                                                                        |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`, `serializePostcodeBinary`, agregadores de setores GB                                                                                                                                                 |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## Relacionados

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — mecanismo de gramática em WebAssembly que alimenta `postal` e `computeQueryShape`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — formatação de endereços por país e tabelas postais
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — resolvedor de árvore de endereços que aplica coerência de códigos postais
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
