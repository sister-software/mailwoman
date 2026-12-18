<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/evidence

Trennen Sie klar zwischen dem, was eine Datenquelle beobachtet hat, und dem, was ein Modell gefolgert hat. Dieses schlanke Paket bietet TypeScript-Typen, Zod-Schemas und Konstruktoren für Beobachtungen, Relationen, Priors, abdeckungsgeprüfte Ausschlüsse und Ableitungsprojektionen.

## Installation

```sh
npm install @mailwoman/evidence
```

## Schnellstart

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

## Evidenzmodell

| Art           | Bedeutung                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------- |
| `observation` | Ein Wert aus einer identifizierten Quelle, mit Standdatum oder `null`, wenn undatiert.                              |
| `relation`    | Eine maßgebliche oder gefolgerte Verknüpfung zwischen Entitäten. Maßgebliche Relationen lehnen numerische Werte ab. |
| `prior`       | Ein Wahrscheinlichkeitsgewicht, das die Rangfolge steuert, ohne einen Kandidaten zu beweisen oder auszuschließen.   |
| `exclusion`   | Negativbeleg, der über `requireExclusionBasis()` nur dann erstellt wird, wenn die Abdeckung eine Ablehnung zulässt. |

Der Haupteinstiegspunkt exportiert außerdem `EpistemicStatus`, `Assertion`, `AssertedProposition`, `StatementKind`, `foldIdentity()`, `projectDerivation()` und `buildRegionClaim()`.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Offenlegung – siehe [mailwoman.post/license](https://mailwoman.post/license).
