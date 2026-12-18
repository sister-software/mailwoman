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

# @mailwoman/postcode

Validation syntaxique de codes postaux internationaux, détection de segments, vérification de complétion partielle et lecteurs binaires de codes postaux sans copie (_zero-copy_). Toutes les opérations s'exécutent en mémoire sur des chaînes ou des tampons `Uint8Array`, sans dépendance au système de fichiers.

## Installation

```sh
npm install @mailwoman/postcode
```

## Démarrage rapide

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

Vérifiez si un préfixe partiel de code postal peut se compléter en un code valide, ou détectez les segments de code postal dans une ligne d'adresse complète :

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## Syntaxe, appartenance et géographie

`@mailwoman/postcode` sépare clairement trois questions distinctes :

- **Syntaxe (`acceptPostcode`, `hasPostcodeForm`, `countriesFromPostcodeFormat`, `canComplete`) :** Vérifie si une valeur complète ou partielle correspond à la grammaire postale d'un pays (y compris les variantes usuelles comme le ZIP+4 américain sans tiret). Un format partagé comme cinq chiffres renvoie tous les pays correspondants.
- **Appartenance (`PostcodeBinaryLookup`, `RangePostcodeBinaryLookup`, `PostcodePrefixIndexLookup`) :** Lit des binaires compacts `PCB1` de codes exacts et des index de préfixes `PFX1` depuis un `Uint8Array` ou une plage d'octets HTTP pour vérifier les codes attribués sans charger de table de hachage JavaScript.
- **Géographie (`subregionsForPostcode`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality`) :** Associe les préfixes aux sous-régions et expose les niveaux de granularité mesurés des codes postaux (niveau unité vs niveau zone).

## Exports de sous-chemins

| Sous-chemin                                  | Exports clés                                                                                                                                                                                                                 |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | Famille de grammaires `postal`, `postalCandidates`, `acceptingCountries`, `splitPrintedPostcode`                                                                                                                             |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape` (compose les reconnaisseurs `structure` et `postal`)                                                                                                                                                     |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`, `serializePostcodeBinary`, agrégateurs de secteurs GB                                                                                                                                                |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## Paquets associés

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — moteur de grammaire WebAssembly qui alimente `postal` et `computeQueryShape`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — formatage d'adresses par pays et tables postales
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — résolveur d'arbre d'adresses qui applique la cohérence des codes postaux
- [Documentation de Mailwoman](https://mailwoman.post)

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
