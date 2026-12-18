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

# @mailwoman/neural-weights-en-in

Overlay di pesi di soli dati in inglese indiano (`en-IN`) per [Mailwoman](https://mailwoman.post). Abilita il parsing degli indirizzi indiani con coppie di tipi di luogo zona-città (incluse le forme inglesi storiche e rinominate delle città come `Bangalore` e `Bengaluru`), condividendo `model.onnx` e `tokenizer.model` da `@mailwoman/neural-weights-en-us` tramite `mailwoman.baseWeights`.

## Installazione

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-in
```

## Utilizzo

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-IN" })
const { tree } = await parser.parse("12 MG Road, Indiranagar, Bengaluru, Karnataka 560038")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "12 MG Road, Indiranagar, Bengaluru, Karnataka 560038" --locale en-IN
```

## Contenuto del pacchetto

- **Indice delle coppie di tipi di luogo indiani:** `pair-index-in.bin`, che indicizza coppie attive zona-città di Who's On First e varianti inglesi di città rinominate in modo che le sottolocalità vengano risolte separatamente dalla città principale.
- **Morfologia stradale:** `fst-street-morphology.bin` per l'analisi dei tipi di strada.
- **Lessici di evidenza condivisi:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` e `street-type-lexicon-v4.json`.
- **Metadati e provenienza:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Attribuzione

Questo overlay di pesi decodifica tramite il grafo del modello `@mailwoman/neural-weights-en-us`. Tale grafo è stato addestrato su righe di indirizzi derivate da OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

L'indice delle coppie di tipi di luogo indiani (`pair-index-in.bin`) utilizza dati di luoghi provenienti da Who's On First (https://whosonfirst.org/docs/licenses/). `LICENSE.md` e `PROVENANCE.json` in questo pacchetto elencano le attribuzioni complete delle fonti, e https://mailwoman.post/resources/osm/attribution illustra la dichiarazione di conformità ODbL di Mailwoman.

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente della AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
