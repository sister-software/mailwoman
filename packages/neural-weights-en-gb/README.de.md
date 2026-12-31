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
