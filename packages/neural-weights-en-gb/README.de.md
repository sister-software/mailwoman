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

# @mailwoman/neural-weights-en-gb

Reines Daten-Gewichtsoverlay für britisches Englisch (`en-GB`) für [Mailwoman](https://mailwoman.post). Es ermöglicht die Analyse von Adressen im Vereinigten Königreich mit britischen Postleitzahlen-Ankern, Ortsarten-Paaren für abhängige Ortschaften und Autovervollständigungsdaten, während es `model.onnx` und `tokenizer.model` aus `@mailwoman/neural-weights-en-us` über `mailwoman.baseWeights` mitnutzt.

## Installation

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-gb
```

## Verwendung

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-GB" })
const { tree } = await parser.parse("10 Downing Street, Westminster, London SW1A 2AA")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "10 Downing Street, Westminster, London SW1A 2AA" --locale en-GB
```

## Inhalt dieses Pakets

- **Britische Postleitzahlen-Anker:** `postcode-gb.bin` und `postcode-prefix-gb-esw.bin` für vollständige Postleitzahlen und Outward-Distrikte.
- **Britischer Ortsarten-Paarindex:** `pair-index-gb.bin` mit Untergeordnet-zu-Übergeordnet-Paaren für Stadtteile, Wards und Boroughs (zum Beispiel `Didsbury` in `Manchester`).
- **Autovervollständigung und Straßenmorphologie:** `fst-en-gb.bin` und `fst-street-morphology.bin`.
- **Gemeinsame Evidenz-Lexika:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` und `street-type-lexicon-v4.json`.
- **Metadaten und Herkunftsnachweis:** `model-card.json`, `PROVENANCE.json` und `LICENSE.md`.

## Quellenangaben

Dieses Gewichtsoverlay dekodiert über den Modellgraphen von `@mailwoman/neural-weights-en-us`. Dieser Graph wurde auf Adresszeilen trainiert, die aus OpenStreetMap abgeleitet wurden:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

Der britische Ortsarten-Paarindex (`pair-index-gb.bin`) enthält Ortsnamenpaare aus Who's On First sowie Londoner Ward-Namen aus dem Office for National Statistics Postcode Directory:

> Data from Who's On First. License: https://whosonfirst.org/docs/licenses/. Contains Ordnance Survey data © Crown copyright and database right.
>
> Contains OS data © Crown copyright and database right 2026. Contains Royal Mail data © Royal Mail copyright and database right 2026. Source: Office for National Statistics licensed under the Open Government Licence v.3.0.

`LICENSE.md` und `PROVENANCE.json` in diesem Paket führen die vollständigen Quellenangaben auf, und https://mailwoman.post/resources/osm/attribution erläutert die ODbL-Konformitätserklärung von Mailwoman.

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Quellcode-Weitergabepflichten auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
