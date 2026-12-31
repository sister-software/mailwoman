<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
