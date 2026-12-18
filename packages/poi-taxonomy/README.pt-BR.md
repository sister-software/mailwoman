<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/poi-taxonomy

Traduza buscas cotidianas de lugares como `"supermarket"` ou `"coffee shop"` em categorias canônicas de pontos de interesse, IDs de categoria do Overture Maps, hierarquias superiores e registros de marcas vinculados ao Wikidata — no Node ou no navegador.

## Instalação

```sh
npm install @mailwoman/poi-taxonomy
```

## Início rápido

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## APIs principais

- **Busca de categorias** — `lookupPOICategory(text, locale?)` corresponde expressões exatas com pontuação de confiança sensível à localidade, junto com `lookupPOICategoryLocaleNormalized()`, `lookupPOICategoryTypo()` e `lookupAmbiguousPOIPhrase()`.
- **Hierarquia e mapeamento Overture** — `getPOICategory()`, `getAllCategories()`, `resolveOvertureCategories()`, `selectDomainParentCategory()`, `selectImmediateParentCategory()` e `resolveAggregationCategory()`.
- **Resolução de marcas** — `lookupPOIBrand()`, `resolveBrandName()`, `getBrand(wikidata)` e `getAllBrands()`.

## Uso no navegador

Para pacotes de navegador ou edge sem APIs de sistema de arquivos do Node, importe as fábricas puras de `@mailwoman/poi-taxonomy/table` e passe as tabelas JSON empacotadas de `@mailwoman/poi-taxonomy/data/*.json`:

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## Atribuição de dados

Os mapeamentos de categorias incorporam o snapshot da taxonomia de categorias de Places do [Overture Maps](https://overturemaps.org/) combinado com sinônimos curados e extensões de infraestrutura.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
