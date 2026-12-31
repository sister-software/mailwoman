<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-en-us

Poids de base de l'analyseur neuronal d'adresses pour [Mailwoman](https://mailwoman.post). Ce paquet contenant uniquement des données fournit le modèle ONNX multi-locales partagé, le tokenizer SentencePiece, les artefacts de codes postaux et de paires de types de lieux pour les États-Unis, ainsi que des lexiques d'indices pour l'anglais américain (`en-US`) et les locales en écriture latine. `@mailwoman/neural` le charge automatiquement à l'exécution.

## Installation

`mailwoman` installe `@mailwoman/neural-weights-en-us` par défaut. Installez directement les deux paquets lorsque vous ajoutez Mailwoman à un projet :

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

## Utilisation

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-US" })
const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043" --locale en-US
```

## Contenu de ce paquet

- **Modèle de base et tokenizer :** `model.onnx` (étiqueteur de séquences ONNX quantifié) et `tokenizer.model` (vocabulaire unigramme SentencePiece), partagés par toutes les couches de poids des locales en écriture latine.
- **Transitions d'inférence et calibration :** `crf-transitions.json`, `semi-crf-transitions.json`, `grammar-families.json`, `calibration.json` et `calibration-per-locale.json`.
- **Artefacts de recherche et d'autocomplétion pour les États-Unis :** `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin`, `fst-en-us.bin` et `fst-street-morphology.bin`.
- **Lexiques d'indices partagés :** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` et `street-type-lexicon-v4.json`.
- **Métadonnées et provenance :** `model-card.json`, `PROVENANCE.json` et `LICENSE.md`.

## Attribution

Ce modèle a été entraîné sur des lignes d'adresses dérivées d'OpenStreetMap ainsi que sur des sources gouvernementales publiques et des gazetteers ouverts :

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` énumère chaque source dont les lignes ont été fournies à l'entraîneur ainsi que son attribution requise, et `PROVENANCE.json` consigne les sources d'entraînement effectives avec leurs nombres de lignes. Les extraits d'entraînement OpenStreetMap sont publiés séparément sous licence ODbL 1.0 à l'adresse https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract. Consultez https://mailwoman.post/resources/osm/attribution pour la déclaration de conformité ODbL de Mailwoman.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
