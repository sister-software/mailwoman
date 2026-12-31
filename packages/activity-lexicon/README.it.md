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

# @mailwoman/activity-lexicon

Mappa frasi di ricerca quotidiane come `"pick up a prescription"` su concetti di attività stabili come `obtain_medication`, completi di ambito locale e provenienza verificabile. Ogni voce viene distribuita verificata rispetto al proprio record sorgente, così il riconoscimento rimane prevedibile tra le diverse regioni.

## Installazione

```sh
npm install @mailwoman/activity-lexicon
```

## Avvio rapido

```ts
import { normalizeActivityPhrase, readActivityLexicon, resolveActivityPhraseLocale } from "@mailwoman/activity-lexicon"

const lexicon = await readActivityLexicon()
const query = normalizeActivityPhrase("Pick Up A Prescription")

const match = lexicon.phrases.find(
	(entry) => normalizeActivityPhrase(entry.phrase) === query && resolveActivityPhraseLocale(entry, "en-US")
)
// { phrase: "pick up a prescription", activity: "obtain_medication", … }
```

## API incluse

- `readActivityLexicon()` carica e verifica il lessico incluso, rifiutando le voci prive di un'attestazione controllabile.
- `normalizeActivityPhrase(phrase)` applica la normalizzazione NFKC, la compressione degli spazi bianchi e la conversione in minuscolo per ricerche coerenti.
- `resolveActivityPhraseLocale(entry, locale)` confronta i vincoli di locale di una voce con un tag BCP 47.
- `auditActivityLexicon(lexicon)` convalida file di lessico personalizzati o estesi prima di caricarli a runtime.

Questo pacchetto copre esclusivamente il riconoscimento delle frasi. Quali tipi di esercizi consentano una determinata attività in ciascun paese si trova in [`@mailwoman/geographic-model`](https://www.npmjs.com/package/@mailwoman/geographic-model), mentre i sostantivi dei luoghi si trovano in [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi AGPL di condivisione del codice sorgente — consulta [mailwoman.post/license](https://mailwoman.post/license).
