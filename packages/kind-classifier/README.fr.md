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
