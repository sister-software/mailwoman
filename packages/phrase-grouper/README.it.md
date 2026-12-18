<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/phrase-grouper

Individua confini di frasi coerenti in indirizzi a testo libero mediante segnali strutturali universali. Emette candidati `PhraseProposal` ordinati per strade, località, codici postali, abbreviazioni regionali, numeri civici e luoghi di interesse senza dizionari di toponimi.

## Installazione

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## Avvio rapido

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

Le proposte possono sovrapporsi e sono ordinate dalla confidenza più alta alla più bassa, in modo che la riconciliazione a valle possa scegliere l'analisi più affidabile senza sovrapposizioni.

## Tipi di frasi proposte

| Tipo                  | Fattori strutturali                                                                   |
| --------------------- | ------------------------------------------------------------------------------------- |
| `STREET_PHRASE`       | Numero seguito da parole con iniziale maiuscola o nomi di vie con trattino            |
| `LOCALITY_PHRASE`     | Sequenza di parole con iniziale maiuscola dopo un delimitatore o vicino a regione/CAP |
| `VENUE_PHRASE`        | Frase con iniziale maiuscola che precede una frase stradale                           |
| `POSTCODE`            | Intervalli di codice postale riconosciuti da `QueryShape`                             |
| `REGION_ABBREVIATION` | Abbreviazioni di stato o provincia vicino alla fine                                   |
| `NUMERIC`             | Token numerici isolati (candidati numeri civici)                                      |
| `HYPHENATED_COMPOUND` | Nomi con trattino come `Winston-Salem`                                                |

## API

- `groupPhrasesSync(input, shape, locale?, opts?)` — propositore di confini sincrono e puro che restituisce `PhraseProposal[]`.
- `groupPhrases(input, shape, locale?, opts?)` — wrapper asincrono conforme all'interfaccia `RuntimePipelineStages` di `@mailwoman/core`.
- Le singole regole (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcode`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound` e `tokenizeSegment`) sono esportate per l'uso diretto.

## Pacchetti correlati

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinatore della pipeline di runtime che esegue il raggruppamento delle frasi e il relativo audit
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classifica il tipo complessivo di query
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — fornisce `computeQueryShape`
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dalla AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
