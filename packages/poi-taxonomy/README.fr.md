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

# @mailwoman/poi-taxonomy

Traduit les requêtes courantes de lieux telles que `"supermarket"` ou `"coffee shop"` en catégories canoniques de points d'intérêt, identifiants de catégorie Overture Maps, hiérarchies parentes et fiches de marques adossées à Wikidata — dans Node ou dans le navigateur.

## Installation

```sh
npm install @mailwoman/poi-taxonomy
```

## Démarrage rapide

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## API principales

- **Recherche de catégories** — `lookupPOICategory(text, locale?)` associe les expressions exactes avec un score de confiance sensible à la locale, aux côtés de `lookupPOICategoryLocaleNormalized()`, `lookupPOICategoryTypo()` et `lookupAmbiguousPOIPhrase()`.
- **Hiérarchie et correspondance Overture** — `getPOICategory()`, `getAllCategories()`, `resolveOvertureCategories()`, `selectDomainParentCategory()`, `selectImmediateParentCategory()` et `resolveAggregationCategory()`.
- **Résolution des marques** — `lookupPOIBrand()`, `resolveBrandName()`, `getBrand(wikidata)` et `getAllBrands()`.

## Utilisation dans le navigateur

Pour les bundles navigateur ou edge dépourvus des API système de fichiers de Node, importez les fabriques pures depuis `@mailwoman/poi-taxonomy/table` et transmettez les tables JSON embarquées depuis `@mailwoman/poi-taxonomy/data/*.json` :

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## Attribution des données

Les correspondances de catégories intègrent l'instantané de la taxonomie des catégories Places d'[Overture Maps](https://overturemaps.org/), complété par des synonymes vérifiés et des extensions d'infrastructure.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
