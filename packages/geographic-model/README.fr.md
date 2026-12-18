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

# @mailwoman/geographic-model

Modélisez des concepts géographiques stables, des affordances d'activité et des correspondances de vocabulaires externes avec une provenance vérifiable — compilés en artefacts de recherche déterministes en O(1) qui n'introduisent jamais de poids de classement dans votre sémantique.

## Installation

```sh
npm install @mailwoman/geographic-model
```

## Démarrage rapide

Chargez le modèle compilé inclus dans le paquet et interrogez directement les concepts, les ancêtres et les correspondances externes :

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## Schéma et compilateur

Validez et compilez vos propres documents de modèle géographique sans parcours de graphe au moment de la requête :

- `validateGeographicModelDocument(input)` et `parseGeographicModelDocument(input)` vérifient la structure, les références inter-tables, les cycles `isA` et la réciprocité inverse, en signalant chaque anomalie avec son emplacement JSONPath.
- `compileGeographicModel(input)` matérialise les clôtures transitives d'héritage `isA` et enregistre chaque entrée ayant produit chaque fait dérivé.
- `serializeCompiledModel(model)` émet un JSON canonique identique octet par octet, avec des clés triées par ordre de points de code.
- `loadGeographicModelDirectory(root)` depuis `@mailwoman/geographic-model/load` fusionne un répertoire de fichiers source JSON en un seul document validé.

Les concepts rédigés, les observations source et les faits dérivés utilisent des types d'identifiants nominaux distincts et excluent tout champ de score numérique, ce qui maintient la connaissance du monde séparée des modèles de classement appris.

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
