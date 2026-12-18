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

# @mailwoman/neural-weights-en-us

Basisgewichte des neuronalen Adressparsers für [Mailwoman](https://mailwoman.post). Dieses reine Datenpaket enthält das gemeinsam genutzte mehrsprachige ONNX-Modell, den SentencePiece-Tokenizer, US-Postleitzahlen- und Ortstyppaar-Artefakte sowie Evidenzlexika für US-Englisch (`en-US`) und Locales mit lateinischer Schrift. `@mailwoman/neural` lädt es zur Laufzeit automatisch.

## Installation

`mailwoman` installiert `@mailwoman/neural-weights-en-us` standardmäßig. Installieren Sie beide Pakete direkt, wenn Sie Mailwoman einem Projekt hinzufügen:

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

## Verwendung

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-US" })
const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043" --locale en-US
```

## Inhalt dieses Pakets

- **Basismodell und Tokenizer:** `model.onnx` (quantisierter ONNX-Sequenz-Labeler) und `tokenizer.model` (SentencePiece-Unigram-Vokabular), gemeinsam genutzt von allen Gewichts-Overlays für Locales mit lateinischer Schrift.
- **Inferenzübergänge und Kalibrierung:** `crf-transitions.json`, `semi-crf-transitions.json`, `grammar-families.json`, `calibration.json` und `calibration-per-locale.json`.
- **US-Abruf- und Autovervollständigungs-Artefakte:** `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin`, `fst-en-us.bin` und `fst-street-morphology.bin`.
- **Gemeinsam genutzte Evidenzlexika:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` und `street-type-lexicon-v4.json`.
- **Metadaten und Herkunft:** `model-card.json`, `PROVENANCE.json` und `LICENSE.md`.

## Quellenangabe

Dieses Modell wurde auf Adresszeilen trainiert, die aus OpenStreetMap sowie aus öffentlichen Regierungsdaten und offenen Gazetteer-Quellen abgeleitet wurden:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` führt jede Quelle auf, deren Zeilen in den Trainer gelangt sind, zusammen mit der erforderlichen Quellenangabe, und `PROVENANCE.json` dokumentiert die effektiven Trainingsquellen mit ihren Zeilenzahlen. Die OpenStreetMap-Trainingsextrakte werden separat unter ODbL 1.0 unter https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract veröffentlicht. Die ODbL-Konformitätserklärung von Mailwoman finden Sie unter https://mailwoman.post/resources/osm/attribution.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
