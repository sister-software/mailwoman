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

# @mailwoman/kind-classifier

Classe les entrées géographiques par type de requête avant de lancer l'analyse complète d'adresse. Identifie les adresses structurées, les codes postaux seuls, les localités seules, les intersections, les boîtes postales, les lieux emblématiques et l'intention de recherche avec des alternatives classées.

## Installation

```sh
npm install @mailwoman/kind-classifier @mailwoman/normalize @mailwoman/postcode
```

## Démarrage rapide

```ts
import { classifyKindSync } from "@mailwoman/kind-classifier"
import { normalize } from "@mailwoman/normalize"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Pkwy, Mountain View, CA 94043")
const shape = computeQueryShape(input)
const result = classifyKindSync(input, shape)

console.log(result.kind, result.confidence) // "structured_address"
console.log(result.alternatives)
```

## Types de requêtes

| Type                                    | Exemple                                                                                 |
| --------------------------------------- | --------------------------------------------------------------------------------------- |
| `structured_address`                    | `"1600 Amphitheatre Pkwy, Mountain View, CA 94043"`                                     |
| `postcode_only`                         | `"94043"` ou `"SW1A 1AA"`                                                               |
| `locality_only`                         | `"Mountain View"`                                                                       |
| `intersection`                          | `"Market St & Van Ness Ave"`                                                            |
| `po_box`                                | `"PO Box 12345"`                                                                        |
| `landmark`                              | `"Eiffel Tower"`                                                                        |
| `near_me`, `route_pair`, `bare_toponym` | Marqueurs d'intention spatiale et de navigation                                         |
| `poi_query`, `poi_category`             | Requêtes de points d'intérêt lorsqu'un `poiLexicon` est fourni à `createKindClassifier` |
| `vague`                                 | Texte non structuré à faible signal structurel                                          |

## API

- `classifyKindSync(input, shape)` — classificateur synchrone et pur retournant `QueryKindResult` (`kind`, `confidence`, `alternatives`, `intentMarkers`).
- `classifyKind(input, shape, locale?)` — variante asynchrone conforme à l'interface `RuntimePipelineStages` de `@mailwoman/core`.
- `createKindClassifier({ poiLexicon })` — construit un classificateur qui évalue également `poi_query` et `poi_category` à partir d'une recherche d'expressions POI injectée, sans embarquer de dictionnaires.
- Les évaluateurs individuels (`scoreStructuredAddress`, `scorePostcodeOnly`, `scoreLocalityOnly`, `scoreIntersection`, `scorePoBox`, `scoreLandmark`, `scoreVenueLandmark`, `scoreVague`, `scoreNearMe`, `scoreRoutePair`, `scoreBareToponym`) ainsi que `deriveIntentMarkers` sont exportés pour une composition personnalisée.

## Voir aussi

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` fournit les caractéristiques structurelles à la classification
- [`@mailwoman/locale-hint`](https://www.npmjs.com/package/@mailwoman/locale-hint) — détecte les paramètres régionaux de la requête
- [`@mailwoman/phrase-grouper`](https://www.npmjs.com/package/@mailwoman/phrase-grouper) — propose des segments d'expressions candidats
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
