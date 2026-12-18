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
