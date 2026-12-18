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

# @mailwoman/normalize

Normalización determinista de texto para direcciones postales. Limpia formas Unicode, puntuación, caracteres CJK, espaciado de comas y espacios en blanco manteniendo un `offsetMap` exacto hacia la cadena original.

## Instalación

```sh
npm install @mailwoman/normalize
```

## Inicio rápido

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

Cada transformación actualiza `offsetMap` para que los tokenizadores y analizadores posteriores informen siempre rangos referidos al texto original del llamador.

## Transformaciones

`normalize(raw, opts?)` compone pasadas puras y deterministas en orden:

| Pasada                                            | Por defecto | Qué hace                                                                                         |
| ------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------ |
| Unicode NFC (`applyNFC`)                          | Activada    | Composición canónica Unicode (`skipNFC: true` la desactiva)                                      |
| Normalización CJK (`applyCjkNormalization`)       | Activada    | Convierte ASCII de ancho completo y espacios ideográficos, y gestiona la marca postal `〒`       |
| Puntuación (`applyPunctuation`)                   | Activada    | Normaliza comillas tipográficas y guiones conservando los apóstrofos                             |
| Espaciado de comas                                | Activada    | Inserta un espacio después de una coma pegada directamente al texto                              |
| Espacios en blanco (`collapseWhitespace`)         | Activada    | Colapsa espacios repetidos, tabulaciones y espacios indivisibles, y recorta los extremos         |
| Expansión de abreviaturas (`expandAbbreviations`) | Opcional    | Expande abreviaturas estándar de calles y direcciones cardinales con `expandAbbreviations: true` |
| Conversión a minúsculas                           | Opcional    | Aplica conversión a minúsculas según la configuración regional con `caseFold: true`              |

También puedes importar transformaciones individuales (`applyNFC`, `applyCjkNormalization`, `applyPunctuation`, `collapseWhitespace`, `expandAbbreviations`) y utilidades de desplazamiento (`composeMaps`, `identityMap`) directamente desde `@mailwoman/normalize`.

## Relacionados

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — forma estructural de consultas y análisis de códigos postales
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinador de canalización en tiempo de ejecución por etapas
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación de código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
