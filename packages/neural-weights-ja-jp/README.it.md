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

# @mailwoman/neural-weights-ja-jp

Overlay di pesi di soli dati per il giapponese (`ja-JP`) per [Mailwoman](https://mailwoman.post). Aggiunge i dati di completamento automatico per il giapponese condividendo il modello ONNX a livello di caratteri (`model.onnx`) e il vocabolario di caratteri (`char-vocab.json`, senza tokenizer SentencePiece) da `@mailwoman/neural-weights-cjk` tramite `mailwoman.baseWeights`.

## Installazione

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-ja-jp
```

## Utilizzo

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## Contenuto del pacchetto

- **Indice di completamento automatico giapponese:** `fst-ja-jp.bin` per la ricerca rapida per prefisso di toponimi giapponesi.
- **Metadati e provenienza:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Attribuzione

Questo overlay di pesi decodifica attraverso il grafo del modello a livello di caratteri `@mailwoman/neural-weights-cjk`. I relativi dati di addestramento in giapponese riconoscono i contributori di Overture Maps Foundation (https://docs.overturemaps.org/attribution/), Who's On First (https://whosonfirst.org/docs/licenses/) e il National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト). Consultare `LICENSE.md`, `PROVENANCE.json` e `@mailwoman/neural-weights-cjk` per le attribuzioni complete delle fonti.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente previsti dalla AGPL — vedere [mailwoman.post/license](https://mailwoman.post/license).
