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
- Le singole regole (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcodePhrase`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound` e `tokenizeSegment`) sono esportate per l'uso diretto.

## Pacchetti correlati

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinatore della pipeline di runtime che esegue il raggruppamento delle frasi e il relativo audit
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classifica il tipo complessivo di query
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — fornisce `computeQueryShape`
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dalla AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
