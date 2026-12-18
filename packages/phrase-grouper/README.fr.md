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

# @mailwoman/phrase-grouper

Détecte des frontières de groupes cohérents dans des adresses en texte libre à l'aide d'indices structurels universels. Émet des candidats `PhraseProposal` classés pour les rues, localités, codes postaux, abréviations de régions, numéros de rue et lieux sans dictionnaires de toponymes.

## Installation

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## Démarrage rapide

```ts
import { normalize } from "@mailwoman/normalize"
import { groupPhrasesSync } from "@mailwoman/phrase-grouper"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Parkway, Mountain View, CA 94043")
const proposals = groupPhrasesSync(input, computeQueryShape(input))

for (const proposal of proposals.slice(0, 4)) {
	console.log(proposal.kindHypothesis, proposal.span.body, proposal.confidence)
}
```

Les propositions peuvent se chevaucher et sont triées de la confiance la plus élevée à la plus faible afin que la réconciliation en aval puisse retenir l'analyse la plus solide sans chevauchement.

## Types de groupes proposés

| Type                  | Déclencheurs structurels                                                          |
| --------------------- | --------------------------------------------------------------------------------- |
| `STREET_PHRASE`       | Nombre suivi de mots avec majuscule initiale ou noms de rues avec trait d'union   |
| `LOCALITY_PHRASE`     | Suite de mots avec majuscule initiale après un délimiteur ou près d'une région/CP |
| `VENUE_PHRASE`        | Groupe avec majuscule initiale précédant un groupe de rue                         |
| `POSTCODE`            | Segments de code postal reconnus à partir de `QueryShape`                         |
| `REGION_ABBREVIATION` | Abréviations d'État ou de province près de la fin                                 |
| `NUMERIC`             | Jetons numériques autonomes (numéros de rue candidats)                            |
| `HYPHENATED_COMPOUND` | Noms composés avec trait d'union tels que `Winston-Salem`                         |

## API

- `groupPhrasesSync(input, shape, locale?, opts?)` — détecteur de frontières synchrone et pur retournant `PhraseProposal[]`.
- `groupPhrases(input, shape, locale?, opts?)` — adaptateur asynchrone conforme à l'interface `RuntimePipelineStages` de `@mailwoman/core`.
- Les règles individuelles (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcode`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound` et `tokenizeSegment`) sont exportées pour un usage direct.

## Paquets associés

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinateur du pipeline d'exécution qui exécute le regroupement de groupes et son audit
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classe le type global de requête
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — fournit `computeQueryShape`
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
