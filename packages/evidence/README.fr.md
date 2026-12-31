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

# @mailwoman/evidence

Distinguez clairement ce qu'une source de données a observé de ce qu'un modèle a inféré. Ce paquet léger fournit des types TypeScript, des schémas Zod et des constructeurs pour les observations, les relations, les a priori, les exclusions vérifiées par couverture et les projections de dérivation.

## Installation

```sh
npm install @mailwoman/evidence
```

## Démarrage rapide

```ts
import { Assertion, EvidenceSchema, observation, prior, relation } from "@mailwoman/evidence"

const observed = observation("example-register", null, { locality: "Paris" })
const membership = relation({
	source: "example-register",
	vintage: "2026-01-01",
	relationship: "locality belongs to region",
	assertion: Assertion.Authoritative,
})
const preference = prior("example-model", "locality", 0.8)

EvidenceSchema.parse(observed)
console.log(membership.score) // null
console.log(preference.kind) // "prior"
```

## Modèle de preuve

| Type          | Ce qu'il représente                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------------------- |
| `observation` | Une valeur extraite d'une source identifiée, avec une date de millésime ou `null` lorsqu'elle n'est pas datée.   |
| `relation`    | Un lien faisant autorité ou inféré entre entités. Les relations faisant autorité refusent les scores numériques. |
| `prior`       | Un poids probabiliste qui oriente le classement sans prouver ni exclure un candidat.                             |
| `exclusion`   | Une preuve négative construite via `requireExclusionBasis()` uniquement lorsque la couverture autorise le refus. |

Le point d'entrée racine exporte également `EpistemicStatus`, `Assertion`, `AssertedProposition`, `StatementKind`, `foldIdentity()`, `projectDerivation()` et `buildRegionClaim()`.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
