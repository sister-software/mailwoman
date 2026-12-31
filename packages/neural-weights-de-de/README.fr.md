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

# @mailwoman/neural-weights-de-de

Couche de poids uniquement composée de données pour l'allemand (`de-DE`) destinée à [Mailwoman](https://mailwoman.post). Elle active l'analyse des adresses d'Allemagne grâce aux ancres de codes postaux allemands, aux paires de types de lieux `Ortsteil` et `Gemeinde` et aux données d'autocomplétion, tout en partageant `model.onnx` et `tokenizer.model` de `@mailwoman/neural-weights-en-us` via `mailwoman.baseWeights`.

## Installation

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-de-de
```

## Utilisation

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "de-DE" })
const { tree } = await parser.parse("Neusser Str. 12, Nippes, 50733 Köln")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Neusser Str. 12, Nippes, 50733 Köln" --locale de-DE
```

## Contenu de ce paquet

- **Ancres de codes postaux allemands :** `postcode-de.bin` pour les codes postaux allemands à cinq chiffres.
- **Index allemand des paires de types de lieux :** `pair-index-de.bin`, fournissant les paires `Ortsteil` et `Gemeinde` issues de Who's On First pour la désambiguïsation des localités dépendantes.
- **Autocomplétion et morphologie des voies :** `fst-de-de.bin` et `fst-street-morphology.bin`.
- **Lexiques d'indices partagés :** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` et `street-type-lexicon-v4.json`.
- **Métadonnées et provenance :** `model-card.json`, `PROVENANCE.json` et `LICENSE.md`.

## Attribution

Cette couche de poids décode via le graphe du modèle `@mailwoman/neural-weights-en-us`. Ce graphe a été entraîné sur des lignes d'adresses dérivées d'OpenStreetMap :

> © OpenStreetMap contributors. Données sous licence Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/) ; voir https://www.openstreetmap.org/copyright.

L'index allemand des paires de types de lieux (`pair-index-de.bin`) utilise des données géographiques de Who's On First (https://whosonfirst.org/docs/licenses/). `LICENSE.md` et `PROVENANCE.json` dans ce paquet répertorient l'ensemble des attributions de sources, et https://mailwoman.post/resources/osm/attribution explique la déclaration de conformité ODbL de Mailwoman.

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
