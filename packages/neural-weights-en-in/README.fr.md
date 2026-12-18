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

# @mailwoman/neural-weights-en-in

Couche de poids composée uniquement de données en anglais indien (`en-IN`) pour [Mailwoman](https://mailwoman.post). Elle active l'analyse d'adresses indiennes avec des paires de types de lieux quartier-ville (y compris les formes anglaises historiques et renommées de villes telles que `Bangalore` et `Bengaluru`), tout en partageant `model.onnx` et `tokenizer.model` depuis `@mailwoman/neural-weights-en-us` via `mailwoman.baseWeights`.

## Installation

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-in
```

## Utilisation

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-IN" })
const { tree } = await parser.parse("12 MG Road, Indiranagar, Bengaluru, Karnataka 560038")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "12 MG Road, Indiranagar, Bengaluru, Karnataka 560038" --locale en-IN
```

## Contenu de ce paquet

- **Index de paires de types de lieux indiens :** `pair-index-in.bin`, indexant les paires quartier-ville actives de Who's On First et les variantes anglaises de villes renommées afin que les sous-localités soient résolues séparément de leur ville parente.
- **Morphologie des voies :** `fst-street-morphology.bin` pour l'analyse des types de voies.
- **Lexiques d'indices partagés :** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` et `street-type-lexicon-v4.json`.
- **Métadonnées et provenance :** `model-card.json`, `PROVENANCE.json` et `LICENSE.md`.

## Attribution

Cette couche de poids décode via le graphe de modèle `@mailwoman/neural-weights-en-us`. Ce graphe a été entraîné sur des lignes d'adresses dérivées d'OpenStreetMap :

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

L'index de paires de types de lieux indiens (`pair-index-in.bin`) utilise des données de lieux provenant de Who's On First (https://whosonfirst.org/docs/licenses/). `LICENSE.md` et `PROVENANCE.json` dans ce paquet listent l'ensemble des attributions des sources, et https://mailwoman.post/resources/osm/attribution explique la déclaration de conformité ODbL de Mailwoman.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
