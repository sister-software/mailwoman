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

# @mailwoman/neural-weights-de-de

Overlay di pesi di soli dati per il tedesco (`de-DE`) destinato a [Mailwoman](https://mailwoman.post). Abilita l'analisi degli indirizzi della Germania con ancore per i codici postali tedeschi, coppie di tipi di luogo `Ortsteil` e `Gemeinde` e dati di completamento automatico, condividendo al contempo `model.onnx` e `tokenizer.model` da `@mailwoman/neural-weights-en-us` tramite `mailwoman.baseWeights`.

## Installazione

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-de-de
```

## Utilizzo

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "de-DE" })
const { tree } = await parser.parse("Neusser Str. 12, Nippes, 50733 Köln")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Neusser Str. 12, Nippes, 50733 Köln" --locale de-DE
```

## Cosa include questo pacchetto

- **Ancore per i codici postali tedeschi:** `postcode-de.bin` per i codici postali tedeschi a cinque cifre.
- **Indice tedesco delle coppie di tipi di luogo:** `pair-index-de.bin`, che fornisce coppie `Ortsteil` e `Gemeinde` da Who's On First per la disambiguazione delle località dipendenti.
- **Completamento automatico e morfologia stradale:** `fst-de-de.bin` e `fst-street-morphology.bin`.
- **Lessici di evidenza condivisi:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` e `street-type-lexicon-v4.json`.
- **Metadati e provenienza:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Attribuzione

Questo overlay di pesi decodifica tramite il grafo del modello `@mailwoman/neural-weights-en-us`. Tale grafo è stato addestrato su righe di indirizzi derivate da OpenStreetMap:

> © OpenStreetMap contributors. Dati concessi in licenza secondo la Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); vedi https://www.openstreetmap.org/copyright.

L'indice tedesco delle coppie di tipi di luogo (`pair-index-de.bin`) utilizza dati di località da Who's On First (https://whosonfirst.org/docs/licenses/). `LICENSE.md` e `PROVENANCE.json` in questo pacchetto elencano le attribuzioni complete delle fonti, e https://mailwoman.post/resources/osm/attribution illustra la dichiarazione di conformità ODbL di Mailwoman.

## Licenza

Con doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente della AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
