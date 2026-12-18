<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/postcode

Validación de sintaxis de códigos postales internacionales, detección de segmentos, comprobación de completado parcial y lectores binarios de códigos postales sin copia (_zero-copy_). Todo opera en memoria sobre cadenas o búferes `Uint8Array` sin dependencias del sistema de archivos.

## Instalación

```sh
npm install @mailwoman/postcode
```

## Inicio rápido

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

Compruebe si un prefijo parcial de código postal puede completarse hasta formar un código válido, o detecte segmentos de códigos postales dentro de una línea de dirección completa:

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## Sintaxis, pertenencia y geografía

`@mailwoman/postcode` mantiene separadas tres cuestiones distintas:

- **Sintaxis (`acceptPostcode`, `hasPostcodeForm`, `countriesFromPostcodeFormat`, `canComplete`):** Comprueba si un valor completo o parcial coincide con la gramática de códigos postales de un país (incluidas variantes escritas habituales como el ZIP+4 estadounidense sin guion). Un formato compartido como cinco dígitos devuelve todos los países coincidentes.
- **Pertenencia (`PostcodeBinaryLookup`, `RangePostcodeBinaryLookup`, `PostcodePrefixIndexLookup`):** Lee binarios compactos `PCB1` de códigos exactos e índices de prefijos `PFX1` desde un `Uint8Array` o un rango de bytes HTTP para verificar códigos asignados sin cargar una tabla hash de JavaScript.
- **Geografía (`subregionsForPostcode`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality`):** Asigna prefijos a subregiones y expone niveles medidos de granularidad de los códigos postales (nivel de unidad frente a nivel de área).

## Exportaciones de subrutas

| Subruta                                      | Exportaciones principales                                                                                                                                                                                                    |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | Familia de gramáticas `postal`, `postalCandidates`, `acceptingCountries`, `splitPrintedPostcode`                                                                                                                             |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape` (combina los reconocedores `structure` y `postal`)                                                                                                                                                       |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`, `serializePostcodeBinary`, agregadores de sectores GB                                                                                                                                                |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## Paquetes relacionados

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — motor de gramática en WebAssembly que impulsa `postal` y `computeQueryShape`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — formato de direcciones por país y tablas postales
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — resolutor de árboles de direcciones que aplica coherencia de códigos postales
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
