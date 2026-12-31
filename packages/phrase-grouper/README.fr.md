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
- Les règles individuelles (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcodePhrase`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound` et `tokenizeSegment`) sont exportées pour un usage direct.

## Paquets associés

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinateur du pipeline d'exécution qui exécute le regroupement de groupes et son audit
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classe le type global de requête
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — fournit `computeQueryShape`
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
