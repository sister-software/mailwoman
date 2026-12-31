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
