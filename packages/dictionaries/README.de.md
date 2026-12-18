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

# @mailwoman/dictionaries

Greifen Sie aus Node auf gebündelte mehrsprachige Adresswörterbücher und länderspezifische Post-Metadaten zu, ohne eigene Downloads aus Upstream-Quellen verwalten zu müssen. Lösen Sie Wörterbuch-Dateipfade direkt auf oder lesen Sie sprachspezifische Stoppwörter mit einem einzigen Funktionsaufruf.

## Installation

```sh
npm install @mailwoman/dictionaries
```

## Schnellstart

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## Gebündelte Daten

- **libpostal-Wörterbücher** — sprachspezifische Straßentypen, Richtungsangaben, Einheitsbegriffe und Stoppwörter unter `libpostal`.
- **Google-libaddressinput-Metadaten** — länderspezifische Adressformat- und Postleitzahlenspezifikationen über `sslAddressSpecsPath()`.
- **Kuratierte Referenztabellen** — ergänzende Post- und Ortsnamentabellen unter `internal`.

Alle Pfad-Hilfsfunktionen lösen über das Paketmanifest auf, sodass Pfade in lokalen Checkouts und in installierten `node_modules` identisch funktionieren.

## Datenquellen und Zuschreibung

- [libpostal](https://github.com/openvenues/libpostal)-Wörterbücher — MIT (© 2015 openvenues).
- Google-[libaddressinput](https://github.com/google/libaddressinput)-Adressmetadaten — Apache-2.0.
- Aus [Who's On First](https://whosonfirst.org/) abgeleitete Referenztabellen — siehe [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/).

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Offenlegung des Quellcodes — siehe [mailwoman.post/license](https://mailwoman.post/license).
