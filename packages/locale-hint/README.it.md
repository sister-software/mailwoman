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

# @mailwoman/locale-hint

Rilevamento rapido e senza dizionari delle impostazioni locali per query di indirizzi. Deriva un `LocaleHint` classificato dalla composizione degli alfabeti, dai formati dei codici postali e dalle preferenze del chiamante senza caricare dizionari di toponimi.

## Installazione

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## Avvio rapido

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## Come funziona la precedenza

`detectLocale(shape, opts?)` viene eseguito in modo sincrono e restituisce un `LocaleHint` contenente `locale` selezionato, `confidence`, `alternatives` classificate, quote di `script` rilevate e `source`:

1. **Suggerimento esplicito del chiamante (`opts.hint`):** Prevale sempre con `source: "caller"` e confidenza `1`, continuando comunque a popolare `alternatives` dalla struttura dell'input.
2. **Locale di ambiente (`opts.environmentLocale`):** Prevale con `source: "environment"` quando non viene passato alcun suggerimento esplicito.
3. **Rilevamento strutturale:** Assegna un punteggio agli alfabeti non latini (`scoreByScript`) e alle forme distintive di codice postale (`scoreByPostcode`).
4. **Fallback di sistema (`opts.machinePreferences`):** Si applica solo quando non corrisponde alcuna evidenza di alfabeto o codice postale.

## Esportazioni

- `detectLocale(shape, opts?)` — rilevatore sincrono principale che restituisce `LocaleHint`
- `scoreByScript(shape)` — valutatore di candidati locale basato sull'alfabeto
- `scoreByPostcode(shape)` — valutatore di candidati locale basato sul formato del codice postale
- `scoreFallback(shape)` — valutatore predefinito di candidati di fallback

## Correlati

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` produce l'input `QueryShape`
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classifica il tipo di query da input normalizzato e `QueryShape`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — tipo `LocaleHint` e coordinatore della pipeline
- [Documentazione Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi AGPL di condivisione del codice sorgente — consulta [mailwoman.post/license](https://mailwoman.post/license).
