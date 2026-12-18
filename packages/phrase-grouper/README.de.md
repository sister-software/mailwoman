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
- Einzelne Regeln (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcode`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound` und `tokenizeSegment`) werden für die direkte Verwendung exportiert.

## Verwandte Pakete

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — Laufzeit-Pipeline-Koordinator, der die Phrasengruppierung und deren Prüfung ausführt
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — klassifiziert die übergeordnete Abfrageart
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — stellt `computeQueryShape` bereit
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
