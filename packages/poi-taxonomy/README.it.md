<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/poi-taxonomy

Traduce ricerche quotidiane di luoghi come `"supermarket"` o `"coffee shop"` in categorie canoniche di punti di interesse, ID di categoria Overture Maps, gerarchie superiori e record di marchi collegati a Wikidata — in Node o nel browser.

## Installazione

```sh
npm install @mailwoman/poi-taxonomy
```

## Guida rapida

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## API principali

- **Ricerca categorie** — `lookupPOICategory(text, locale?)` trova corrispondenze esatte con punteggio di confidenza basato sulla locale, insieme a `lookupPOICategoryLocaleNormalized()`, `lookupPOICategoryTypo()` e `lookupAmbiguousPOIPhrase()`.
- **Gerarchia e mappatura Overture** — `getPOICategory()`, `getAllCategories()`, `resolveOvertureCategories()`, `selectDomainParentCategory()`, `selectImmediateParentCategory()` e `resolveAggregationCategory()`.
- **Risoluzione dei marchi** — `lookupPOIBrand()`, `resolveBrandName()`, `getBrand(wikidata)` e `getAllBrands()`.

## Utilizzo nel browser

Per bundle browser o edge senza le API filesystem di Node, importa le factory pure da `@mailwoman/poi-taxonomy/table` e passa le tabelle JSON incluse da `@mailwoman/poi-taxonomy/data/*.json`:

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## Attribuzione dei dati

Le mappature delle categorie integrano lo snapshot della tassonomia delle categorie Places di [Overture Maps](https://overturemaps.org/) combinato con sinonimi curati ed estensioni di infrastruttura.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente previsti dalla AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
