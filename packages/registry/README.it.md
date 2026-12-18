<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/registry

Valida, analizza e incrocia identificatori geografici e linguistici standardizzati con tipi TypeScript branded e zero chiamate di rete. Copre paesi ISO 3166-1, aeroporti IATA, tag di lingua BCP 47, lingue ISO 639, sistemi di scrittura ISO 15924, raggruppamenti di paesi con validità temporale e un classificatore batch WebAssembly accelerato con SIMD.

## Installazione

```sh
npm install @mailwoman/registry
```

## Guida rapida

```ts
import {
	alpha2ForAlpha3,
	groupingMembers,
	interpretCountryOrAirportCode,
	isCountryCodeAlpha2,
	parseLanguageTag,
	unicodeScriptsOf,
} from "@mailwoman/registry"

isCountryCodeAlpha2("GB") // true (narrows to ISO.CountryCode_3166_1_Alpha2)
alpha2ForAlpha3("AUS") // "AU"
interpretCountryOrAirportCode("AUS") // both Australia (ISO 3166-1) and Austin-Bergstrom Airport (IATA)
parseLanguageTag("JA-JPAN-JP") // canonical RFC 5646 tag: "ja-Jpan-JP"
unicodeScriptsOf("Jpan") // ["Hani", "Hira", "Kana"]
groupingMembers("eu", { at: "2026-12-10" }) // active EU member states on that date
```

## Sottopercorsi e dimensione del bundle

Importa da sottopercorsi specifici affinché il tuo bundler mantenga solo l'artefatto di ricerca che utilizzi:

| Sottopercorso                                 | Cosa fornisce                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2` (bitset da 85 byte)                                      |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                                          |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric` (inclusi i codici usati in precedenza) |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                                                 |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                                      |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                                                  |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                                             |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                                     |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage` (sistema di scrittura soppresso, macrolingua, ambito)               |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`                                  |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID` (raggruppamenti politici e continentali) |
| `@mailwoman/registry/normalize`               | `canonicalSpelling` (rimozione spazi e conversione in maiuscolo esplicite con flag di audit)             |

Ogni predicato verifica maiuscole/minuscole canoniche e lunghezza rispetto allo snapshot compilato, restringendo `string` al rispettivo tipo branded. Usa `inspectArtifact()` per leggere il profilo e i metadati di copertura di qualsiasi artefatto.

## Classificazione batch WebAssembly

Classifica grandi batch di codici compattati di 3 lettere in un unico attraversamento di confine usando i moduli WebAssembly scalare o SIMD inclusi:

```ts
import { readFile } from "node:fs/promises"

import { ClassifyMask, createRegistry, preferredWasmVariant, registryWasmURL } from "@mailwoman/registry/wasm"

const wasm = await readFile(registryWasmURL(preferredWasmVariant()))
const registry = await createRegistry({ wasm })

const packed = new TextEncoder().encode("AUSSFOGBR")
const masks = new Uint8Array(3)
registry.countryAirport.classifyManyInto(packed, masks)
// masks[0] === ClassifyMask.Country | ClassifyMask.Airport | ClassifyMask.Collision
```

## Attribuzione dei dati

Compilato da snapshot aperti fissati: asserzioni ISO 3166-1 e appartenenza ai continenti da [Wikidata](https://www.wikidata.org/) (CC0), `airports.csv` di [OurAirports](https://ourairports.com/) (pubblico dominio) e [IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry) (CC0 1.0).

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente della AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
