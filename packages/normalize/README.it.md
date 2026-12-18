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
