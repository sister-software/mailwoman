<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
