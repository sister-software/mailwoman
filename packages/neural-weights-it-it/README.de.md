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

# @mailwoman/neural-weights-it-it

Italienisches (`it-IT`) reines Daten-Gewichtsoverlay für [Mailwoman](https://mailwoman.post). Es schaltet das Parsen italienischer Adressen mit italienischen Postleitzahl-Ankern, Ortstyp-Paaren und Autovervollständigungsdaten frei und nutzt dabei `model.onnx` und `tokenizer.model` aus `@mailwoman/neural-weights-en-us` über `mailwoman.baseWeights` mit.

## Installation

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-it-it
```

## Verwendung

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "it-IT" })
const { tree } = await parser.parse("Via del Corso 18, 00186 Roma")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Via del Corso 18, 00186 Roma" --locale it-IT
```

## Inhalt dieses Pakets

- **Italienische Postleitzahl-Anker:** `postcode-it.bin` für fünfstellige italienische Postleitzahlen.
- **Italienischer Ortstyp-Paarindex:** `pair-index-it.bin` zur Disambiguierung abhängiger Ortschaften.
- **Autovervollständigung und Straßenmorphologie:** `fst-it-it.bin` und `fst-street-morphology.bin`.
- **Gemeinsame Evidenz-Lexika:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` und `street-type-lexicon-v4.json`.
- **Metadaten und Herkunftsnachweis:** `model-card.json`, `PROVENANCE.json` und `LICENSE.md`.

## Quellenangaben

Dieses Gewichtsoverlay dekodiert über den Modellgraphen von `@mailwoman/neural-weights-en-us`. Dieser Graph wurde auf Adresszeilen trainiert, die aus OpenStreetMap abgeleitet wurden:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` und `PROVENANCE.json` in diesem Paket wiederholen die erforderlichen Quellenangaben des Basismodells, und https://mailwoman.post/resources/osm/attribution erläutert Mailwomans ODbL-Konformitätserklärung.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
