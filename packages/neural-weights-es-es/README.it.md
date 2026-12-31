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

# @mailwoman/neural-weights-es-es

Overlay di pesi di soli dati in spagnolo (`es-ES`) per [Mailwoman](https://mailwoman.post). Abilita il parsing degli indirizzi della Spagna con ancore di codici postali spagnoli, coppie di tipi di luogo e dati di completamento automatico, condividendo `model.onnx` e `tokenizer.model` da `@mailwoman/neural-weights-en-us` tramite `mailwoman.baseWeights`.

## Installazione

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-es-es
```

## Utilizzo

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "es-ES" })
const { tree } = await parser.parse("Calle de Alcalá 42, 28014 Madrid")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Calle de Alcalá 42, 28014 Madrid" --locale es-ES
```

## Cosa include questo pacchetto

- **Ancore di codici postali spagnoli:** `postcode-es.bin` per i codici postali spagnoli a cinque cifre.
- **Indice spagnolo di coppie di tipi di luogo:** `pair-index-es.bin` per la disambiguazione delle località dipendenti.
- **Completamento automatico e morfologia stradale:** `fst-es-es.bin` e `fst-street-morphology.bin`.
- **Lessici di evidenza condivisi:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` e `street-type-lexicon-v4.json`.
- **Metadati e provenienza:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Attribuzione

Questo overlay di pesi decodifica tramite il grafo del modello `@mailwoman/neural-weights-en-us`. Quel grafo è stato addestrato su righe di indirizzi derivate da OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` e `PROVENANCE.json` in questo pacchetto ripetono le attribuzioni richieste del modello di base, e https://mailwoman.post/resources/osm/attribution illustra la dichiarazione di conformità ODbL di Mailwoman.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente dell'AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
