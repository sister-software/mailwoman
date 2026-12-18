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

# @mailwoman/normalize

Normalizzazione deterministica del testo per indirizzi postali. Pulisce forme Unicode, punteggiatura, caratteri CJK, spaziatura delle virgole e spazi bianchi mantenendo una `offsetMap` esatta verso la stringa originale.

## Installazione

```sh
npm install @mailwoman/normalize
```

## Avvio rapido

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

Ogni trasformazione aggiorna `offsetMap` in modo che tokenizer e parser a valle riportino sempre gli intervalli nel testo originale del chiamante.

## Trasformazioni

`normalize(raw, opts?)` compone passaggi puri e deterministici in ordine:

| Passaggio                                        | Predefinito | Cosa fa                                                                                      |
| ------------------------------------------------ | ----------- | -------------------------------------------------------------------------------------------- |
| Unicode NFC (`applyNFC`)                         | Attivo      | Composizione canonica Unicode (`skipNFC: true` la disattiva)                                 |
| Normalizzazione CJK (`applyCjkNormalization`)    | Attivo      | Converte ASCII a larghezza piena e spazi ideografici, e gestisce il simbolo postale `〒`     |
| Punteggiatura (`applyPunctuation`)               | Attivo      | Normalizza virgolette tipografiche e trattini preservando gli apostrofi                      |
| Spaziatura delle virgole                         | Attivo      | Inserisce uno spazio dopo una virgola attaccata direttamente al testo                        |
| Spazi bianchi (`collapseWhitespace`)             | Attivo      | Comprime spazi ripetuti, tabulazioni e spazi unificatori, e rimuove gli spazi alle estremità |
| Espansione abbreviazioni (`expandAbbreviations`) | Opzionale   | Espande abbreviazioni standard di strade e direzioni quando `expandAbbreviations: true`      |
| Conversione in minuscolo                         | Opzionale   | Applica la conversione in minuscolo sensibile alla locale quando `caseFold: true`            |

Puoi anche importare direttamente le singole trasformazioni (`applyNFC`, `applyCjkNormalization`, `applyPunctuation`, `collapseWhitespace`, `expandAbbreviations`) e le utilità di offset (`composeMaps`, `identityMap`) da `@mailwoman/normalize`.

## Pacchetti correlati

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — forma strutturale della query e analisi dei codici postali
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinatore della pipeline di runtime a fasi
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dalla AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
