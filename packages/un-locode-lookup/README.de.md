<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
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

Löst Orte und Koordinaten offline mit `node:sqlite` in UN/LOCODE-Handels- und Transportkennungen (`US NYC`, `NL RTM`) auf. Vergleicht anhand diakritikbereinigter Länder- und Ortsnamen oder anhand der nächstgelegenen Koordinate und lässt sich direkt in [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations) einbinden.

## Installation

```sh
npm install @mailwoman/un-locode-lookup
```

## Schnellstart

Erstellen Sie eine SQLite-Datenbank aus der UNECE-UN/LOCODE-CSV-Codeliste und führen Sie Abfragen über die CLI oder Node aus:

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

Der Namensabgleich berücksichtigt weder Groß-/Kleinschreibung noch diakritische Zeichen. `makeUNLocodeAnnotator()` versucht zuerst `byName()`, wenn Land und Ortsname vorhanden sind, und greift andernfalls innerhalb von `maxKm` (Standard: 25 km) auf `nearest()` zurück.

## Datenherkunft und Bedingungen

Die Codeliste stammt aus der Veröffentlichung [UNECE UN/LOCODE](https://unece.org/trade/cefact/unlocode-code-list-country-and-territory). Dieses Paket enthält keine Kopie des UN/LOCODE-Datensatzes. Prüfen Sie die Veröffentlichungsbedingungen der UNECE, bevor Sie eine erstellte Datenbank weitergeben oder kommerziell nutzen.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
