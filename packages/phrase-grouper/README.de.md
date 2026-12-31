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

# @mailwoman/phrase-grouper

Erkennt zusammenhängende Phrasengrenzen in Freitext-Adresseingaben anhand universeller struktureller Hinweise. Gibt bewertete `PhraseProposal`-Kandidaten für Straßen, Ortschaften, Postleitzahlen, Regionsabkürzungen, Hausnummern und Veranstaltungsorte ohne Ortsnamen-Wörterbücher aus.

## Installation

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## Schnellstart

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

Vorschläge können sich überlappen und sind von der höchsten zur niedrigsten Konfidenz sortiert, sodass die nachgelagerte Abstimmung die stärkste überlappungsfreie Zerlegung auswählen kann.

## Vorgeschlagene Phrasentypen

| Typ                   | Strukturelle Auslöser                                                        |
| --------------------- | ---------------------------------------------------------------------------- |
| `STREET_PHRASE`       | Zahl plus großgeschriebene Wörter oder Straßennamen mit Bindestrich          |
| `LOCALITY_PHRASE`     | Folge großgeschriebener Wörter nach einem Trennzeichen oder neben Region/PLZ |
| `VENUE_PHRASE`        | Großgeschriebene Phrase vor einer Straßenphrase                              |
| `POSTCODE`            | Erkannte Postleitzahl-Abschnitte aus `QueryShape`                            |
| `REGION_ABBREVIATION` | Bundesstaat- oder Provinzabkürzungen nahe dem Ende                           |
| `NUMERIC`             | Eigenständige numerische Tokens (mögliche Hausnummern)                       |
| `HYPHENATED_COMPOUND` | Namen mit Bindestrich wie `Winston-Salem`                                    |

## API

- `groupPhrasesSync(input, shape, locale?, opts?)` — synchroner, reiner Grenzenvorschlag, der `PhraseProposal[]` zurückgibt.
- `groupPhrases(input, shape, locale?, opts?)` — asynchroner Wrapper, der dem `RuntimePipelineStages`-Interface von `@mailwoman/core` entspricht.
- Einzelne Regeln (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcodePhrase`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound` und `tokenizeSegment`) werden für die direkte Verwendung exportiert.

## Verwandte Pakete

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — Laufzeit-Pipeline-Koordinator, der die Phrasengruppierung und deren Prüfung ausführt
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — klassifiziert die übergeordnete Abfrageart
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — stellt `computeQueryShape` bereit
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
