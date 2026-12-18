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
