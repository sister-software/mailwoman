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

# @mailwoman/locale-hint

Détection rapide et sans dictionnaire des paramètres régionaux pour les requêtes d'adresses. Déduisez un `LocaleHint` classé à partir de la composition des écritures, des formats de codes postaux et des préférences de l'appelant sans charger de dictionnaires de toponymes.

## Installation

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## Démarrage rapide

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## Fonctionnement de la priorité

`detectLocale(shape, opts?)` s'exécute de manière synchrone et renvoie un `LocaleHint` contenant le `locale` sélectionné, `confidence`, les `alternatives` classées, les parts de `script` détectées et `source` :

1. **Indication explicite de l'appelant (`opts.hint`) :** L'emporte toujours avec `source: "caller"` et une confiance de `1`, tout en continuant à remplir `alternatives` à partir de la structure de l'entrée.
2. **Locale d'environnement (`opts.environmentLocale`) :** L'emporte avec `source: "environment"` lorsqu'aucune indication explicite n'est fournie.
3. **Détection structurelle :** Évalue les écritures non latines (`scoreByScript`) et les formes caractéristiques de codes postaux (`scoreByPostcode`).
4. **Repli machine (`opts.machinePreferences`) :** Ne s'applique que si aucun indice d'écriture ni de code postal n'a correspondu.

## Exportations

- `detectLocale(shape, opts?)` — détecteur synchrone principal renvoyant `LocaleHint`
- `scoreByScript(shape)` — évaluateur de candidats de locale basé sur l'écriture
- `scoreByPostcode(shape)` — évaluateur de candidats de locale basé sur le format du code postal
- `scoreFallback(shape)` — évaluateur de candidats de repli par défaut

## Associé

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` produit l'entrée `QueryShape`
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classe le type de requête à partir de l'entrée normalisée et de `QueryShape`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — type `LocaleHint` et coordinateur du pipeline
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations AGPL de partage du code source — voir [mailwoman.post/license](https://mailwoman.post/license).
