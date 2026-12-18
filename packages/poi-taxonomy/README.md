# @mailwoman/poi-taxonomy

Translate everyday place queries like `"supermarket"` or `"coffee shop"` into canonical point-of-interest categories, Overture Maps category IDs, parent hierarchies, and Wikidata-backed brand records — in Node or the browser.

## Install

```sh
npm install @mailwoman/poi-taxonomy
```

## Quick start

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## Key APIs

- **Category lookup** — `lookupPOICategory(text, locale?)` matches exact phrases with locale-aware confidence scoring, alongside `lookupPOICategoryLocaleNormalized()`, `lookupPOICategoryTypo()`, and `lookupAmbiguousPOIPhrase()`.
- **Hierarchy and Overture mapping** — `getPOICategory()`, `getAllCategories()`, `resolveOvertureCategories()`, `selectDomainParentCategory()`, `selectImmediateParentCategory()`, and `resolveAggregationCategory()`.
- **Brand resolution** — `lookupPOIBrand()`, `resolveBrandName()`, `getBrand(wikidata)`, and `getAllBrands()`.

## Browser usage

For browser or edge bundles without Node filesystem APIs, import the pure factories from `@mailwoman/poi-taxonomy/table` and pass the bundled JSON tables from `@mailwoman/poi-taxonomy/data/*.json`:

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## Data attribution

Category mappings incorporate the [Overture Maps](https://overturemaps.org/) Places category taxonomy snapshot combined with curated synonyms and infrastructure extensions.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
