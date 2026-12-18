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
