<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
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
