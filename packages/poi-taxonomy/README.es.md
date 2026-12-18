<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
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

Traduce consultas cotidianas de lugares como `"supermarket"` o `"coffee shop"` a categorías canónicas de puntos de interés, IDs de categoría de Overture Maps, jerarquías padre y registros de marcas respaldados por Wikidata — en Node o en el navegador.

## Instalación

```sh
npm install @mailwoman/poi-taxonomy
```

## Inicio rápido

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## APIs principales

- **Búsqueda de categorías** — `lookupPOICategory(text, locale?)` busca coincidencias exactas de frases con puntuación de confianza según configuración regional, junto con `lookupPOICategoryLocaleNormalized()`, `lookupPOICategoryTypo()` y `lookupAmbiguousPOIPhrase()`.
- **Jerarquía y mapeo de Overture** — `getPOICategory()`, `getAllCategories()`, `resolveOvertureCategories()`, `selectDomainParentCategory()`, `selectImmediateParentCategory()` y `resolveAggregationCategory()`.
- **Resolución de marcas** — `lookupPOIBrand()`, `resolveBrandName()`, `getBrand(wikidata)` y `getAllBrands()`.

## Uso en el navegador

Para paquetes de navegador o edge sin las APIs del sistema de archivos de Node, importe las fábricas puras desde `@mailwoman/poi-taxonomy/table` y pase las tablas JSON incluidas desde `@mailwoman/poi-taxonomy/data/*.json`:

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## Atribución de datos

Los mapeos de categorías incorporan la instantánea de la taxonomía de categorías de Places de [Overture Maps](https://overturemaps.org/) combinada con sinónimos curados y extensiones de infraestructura.

## Licencia

Licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de la AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
