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
