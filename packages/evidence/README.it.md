<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/evidence

Mantieni distinto ciò che una fonte di dati ha osservato da ciò che un modello ha inferito. Questo pacchetto leggero fornisce tipi TypeScript, schemi Zod e costruttori per osservazioni, relazioni, prior, esclusioni verificate per copertura e proiezioni di derivazione.

## Installazione

```sh
npm install @mailwoman/evidence
```

## Avvio rapido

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

## Modello di evidenza

| Tipo          | Che cosa rappresenta                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------- |
| `observation` | Un valore recuperato da una fonte identificata, con una data di edizione o `null` se privo di data.         |
| `relation`    | Un collegamento autorevole o inferito tra entità. Le relazioni autorevoli rifiutano punteggi numerici.      |
| `prior`       | Un peso probabilistico che guida la classificazione senza dimostrare né escludere un candidato.             |
| `exclusion`   | Evidenza negativa costruita tramite `requireExclusionBasis()` solo quando la copertura consente il rifiuto. |

Il punto di ingresso radice esporta inoltre `EpistemicStatus`, `Assertion`, `AssertedProposition`, `StatementKind`, `foldIdentity()`, `projectDerivation()` e `buildRegionClaim()`.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dall'AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
