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

# @mailwoman/registry

Valide, analyse et met en correspondance des identifiants géographiques et linguistiques normalisés avec des types TypeScript marqués (branded) et sans aucun appel réseau. Couvre les pays ISO 3166-1, les aéroports IATA, les étiquettes de langue BCP 47, les langues ISO 639, les écritures ISO 15924, les regroupements de pays datés et un classifieur par lots WebAssembly accéléré par SIMD.

## Installation

```sh
npm install @mailwoman/registry
```

## Démarrage rapide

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

## Sous-chemins et taille du bundle

Importez depuis des sous-chemins précis afin que votre bundler ne conserve que l'artefact de recherche que vous utilisez :

| Sous-chemin                                   | Ce qu'il fournit                                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2` (champ de bits de 85 octets)                                  |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                                               |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric` (y compris les codes anciennement utilisés) |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                                                      |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                                           |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                                                       |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                                                  |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                                          |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage` (écriture supprimée, macrolangue, portée)                                |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`                                       |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID` (regroupements politiques et continentaux)    |
| `@mailwoman/registry/normalize`               | `canonicalSpelling` (suppression des espaces et mise en majuscules explicites avec indicateurs d'audit)       |

Chaque prédicat vérifie la casse canonique et la longueur par rapport à l'instantané compilé, en affinant `string` vers son type marqué. Utilisez `inspectArtifact()` pour lire le profil et les métadonnées de couverture de n'importe quel artefact.

## Classification par lots WebAssembly

Classifiez de grands lots de codes compacts de 3 lettres en un seul franchissement de frontière à l'aide des modules WebAssembly scalaire ou SIMD embarqués :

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

## Attribution des données

Compilé à partir d'instantanés ouverts figés : déclarations ISO 3166-1 et d'appartenance aux continents issues de [Wikidata](https://www.wikidata.org/) (CC0), `airports.csv` de [OurAirports](https://ourairports.com/) (domaine public), l'[IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry) (CC0 1.0) et les classifications par groupe de revenu des pays de la [Banque mondiale](https://www.worldbank.org/ext/en/legal/terms-conditions/datasets) (CC BY 4.0).

## Licence

Sous licence `Apache-2.0` — voir [`LICENSE`](./LICENSE) et [`NOTICE`](./NOTICE).
