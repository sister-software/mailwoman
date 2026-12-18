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

# @mailwoman/neural-weights-en-us

Pesi di base del parser neurale di indirizzi per [Mailwoman](https://mailwoman.post). Questo pacchetto di soli dati include il modello ONNX multi-locale condiviso, il tokenizer SentencePiece, gli artefatti di codici postali e coppie di tipi di luogo per gli Stati Uniti e i lessici di evidenza per l'inglese statunitense (`en-US`) e le locale in scrittura latina. `@mailwoman/neural` lo carica automaticamente a runtime.

## Installazione

`mailwoman` installa `@mailwoman/neural-weights-en-us` per impostazione predefinita. Installa entrambi direttamente quando aggiungi Mailwoman a un progetto:

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

## Utilizzo

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-US" })
const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043" --locale en-US
```

## Cosa include questo pacchetto

- **Modello di base e tokenizer:** `model.onnx` (etichettatore di sequenze ONNX quantizzato) e `tokenizer.model` (vocabolario unigramma SentencePiece), condivisi da tutti gli overlay di pesi per le locale in scrittura latina.
- **Transizioni di inferenza e calibrazione:** `crf-transitions.json`, `semi-crf-transitions.json`, `grammar-families.json`, `calibration.json` e `calibration-per-locale.json`.
- **Artefatti di recupero e completamento automatico per gli Stati Uniti:** `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin`, `fst-en-us.bin` e `fst-street-morphology.bin`.
- **Lessici di evidenza condivisi:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` e `street-type-lexicon-v4.json`.
- **Metadati e provenienza:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Attribuzione

Questo modello è stato addestrato su righe di indirizzi derivate da OpenStreetMap insieme a fonti governative pubbliche e gazetteer aperti:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` elenca ogni fonte le cui righe hanno raggiunto il trainer insieme alla relativa attribuzione richiesta, e `PROVENANCE.json` registra le fonti di addestramento effettive con i rispettivi conteggi di righe. Gli estratti di addestramento OpenStreetMap sono pubblicati separatamente con licenza ODbL 1.0 su https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract. Consulta https://mailwoman.post/resources/osm/attribution per la dichiarazione di conformità ODbL di Mailwoman.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente dell'AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
