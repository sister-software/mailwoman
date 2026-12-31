<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/poi-taxonomy

Übersetzt alltägliche Ortssuchanfragen wie `"supermarket"` oder `"coffee shop"` in kanonische Point-of-Interest-Kategorien, Overture-Maps-Kategorie-IDs, übergeordnete Hierarchien und Wikidata-gestützte Markeneinträge — in Node oder im Browser.

## Installation

```sh
npm install @mailwoman/poi-taxonomy
```

## Schnellstart

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## Wichtige APIs

- **Kategorieabfrage** — `lookupPOICategory(text, locale?)` gleicht exakte Ausdrücke mit lokalisierungsbewusster Konfidenzbewertung ab, ergänzt durch `lookupPOICategoryLocaleNormalized()`, `lookupPOICategoryTypo()` und `lookupAmbiguousPOIPhrase()`.
- **Hierarchie und Overture-Zuordnung** — `getPOICategory()`, `getAllCategories()`, `resolveOvertureCategories()`, `selectDomainParentCategory()`, `selectImmediateParentCategory()` und `resolveAggregationCategory()`.
- **Markenauflösung** — `lookupPOIBrand()`, `resolveBrandName()`, `getBrand(wikidata)` und `getAllBrands()`.

## Nutzung im Browser

Importieren Sie für Browser- oder Edge-Bundles ohne Node-Dateisystem-APIs die reinen Factory-Funktionen aus `@mailwoman/poi-taxonomy/table` und übergeben Sie die mitgelieferten JSON-Tabellen aus `@mailwoman/poi-taxonomy/data/*.json`:

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## Datenherkunft

Die Kategoriezuordnungen integrieren den Snapshot der [Overture Maps](https://overturemaps.org/) Places-Kategorietaxonomie, kombiniert mit kuratierten Synonymen und Infrastrukturerweiterungen.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
