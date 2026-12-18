<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
