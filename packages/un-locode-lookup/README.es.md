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

# @mailwoman/un-locode-lookup

Resuelve lugares y coordenadas a identificadores de comercio y transporte UN/LOCODE (`US NYC`, `NL RTM`) sin conexión mediante `node:sqlite`. Busca coincidencias por país y nombre de lugar normalizados sin signos diacríticos o por coordenada más cercana, y se conecta directamente con [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Instalación

```sh
npm install @mailwoman/un-locode-lookup
```

## Inicio rápido

Genere una base de datos SQLite a partir de la lista de códigos CSV de UNECE UN/LOCODE y realice consultas desde la CLI o Node:

```sh
npx @mailwoman/un-locode-lookup build --csv code-list.csv --out un-locode.db
npx @mailwoman/un-locode-lookup --db un-locode.db --country NL --name "Rotterdam"
# {"unLocode":"NL RTM"}

npx @mailwoman/un-locode-lookup --db un-locode.db -- 40.7128 -74.0060
# {"unLocode":"US NYC"}
```

```ts
import { UNLocodeLookup, makeUNLocodeAnnotator } from "@mailwoman/un-locode-lookup"

using lookup = new UNLocodeLookup({ databasePath: "un-locode.db" })
lookup.byName("US", "New York") // "US NYC"
lookup.nearest(51.92, 4.48) // "NL RTM"

const annotator = makeUNLocodeAnnotator(lookup)
```

La coincidencia por nombre no distingue entre mayúsculas y minúsculas e ignora los signos diacríticos. `makeUNLocodeAnnotator()` intenta primero `byName()` cuando el país y el nombre del lugar están presentes y recurre a `nearest()` dentro de `maxKm` (25 km por defecto).

## Atribución de datos y términos

La lista de códigos procede de la publicación [UNECE UN/LOCODE](https://unece.org/trade/cefact/unlocode-code-list-country-and-territory). Este paquete no distribuye ninguna copia del conjunto de datos UN/LOCODE. Revise los términos de publicación de UNECE antes de redistribuir o utilizar comercialmente una base de datos generada.

## Licencia

Licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de la AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
