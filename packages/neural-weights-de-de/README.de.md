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

# @mailwoman/neural-weights-de-de

Deutsches (`de-DE`) reines Daten-Overlay-Gewichtspaket für [Mailwoman](https://mailwoman.post). Es schaltet das Parsen deutscher Adressen mit deutschen Postleitzahlen-Ankern, `Ortsteil`- und `Gemeinde`-Ortstyp-Paaren sowie Autovervollständigungsdaten frei und nutzt dabei `model.onnx` und `tokenizer.model` aus `@mailwoman/neural-weights-en-us` über `mailwoman.baseWeights` mit.

## Installation

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-de-de
```

## Verwendung

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "de-DE" })
const { tree } = await parser.parse("Neusser Str. 12, Nippes, 50733 Köln")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Neusser Str. 12, Nippes, 50733 Köln" --locale de-DE
```

## Inhalt dieses Pakets

- **Deutsche Postleitzahlen-Anker:** `postcode-de.bin` für fünfstellige deutsche Postleitzahlen.
- **Deutscher Ortstyp-Paar-Index:** `pair-index-de.bin`, der `Ortsteil`- und `Gemeinde`-Paare aus Who's On First zur Disambiguierung abhängiger Ortsteile bereitstellt.
- **Autovervollständigung und Straßenmorphologie:** `fst-de-de.bin` und `fst-street-morphology.bin`.
- **Gemeinsame Evidenzlexika:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` und `street-type-lexicon-v4.json`.
- **Metadaten und Herkunftsnachweise:** `model-card.json`, `PROVENANCE.json` und `LICENSE.md`.

## Quellenangaben

Dieses Gewichts-Overlay dekodiert über den Modellgraphen von `@mailwoman/neural-weights-en-us`. Dieser Graph wurde auf Adresszeilen trainiert, die von OpenStreetMap abgeleitet wurden:

> © OpenStreetMap contributors. Daten lizenziert unter der Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); siehe https://www.openstreetmap.org/copyright.

Der deutsche Ortstyp-Paar-Index (`pair-index-de.bin`) verwendet Ortsdaten aus Who's On First (https://whosonfirst.org/docs/licenses/). `LICENSE.md` und `PROVENANCE.json` in diesem Paket führen die vollständigen Quellenangaben auf, und https://mailwoman.post/resources/osm/attribution erläutert die ODbL-Konformitätserklärung von Mailwoman.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Quelltextweitergabepflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
