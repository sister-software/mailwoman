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
