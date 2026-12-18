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
