<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-ja-jp

Japanisches (`ja-JP`) reines Daten-Gewichtsoverlay für [Mailwoman](https://mailwoman.post). Es ergänzt japanische Autovervollständigungsdaten und nutzt dabei das zeichenbasierte ONNX-Modell (`model.onnx`) sowie das Zeichenvokabular (`char-vocab.json`, ohne SentencePiece-Tokenizer) aus `@mailwoman/neural-weights-cjk` über `mailwoman.baseWeights` mit.

## Installation

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-ja-jp
```

## Verwendung

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## Inhalt dieses Pakets

- **Japanischer Autovervollständigungsindex:** `fst-ja-jp.bin` für die schnelle Präfixsuche japanischer Ortsnamen.
- **Metadaten und Herkunftsnachweis:** `model-card.json`, `PROVENANCE.json` und `LICENSE.md`.

## Quellenangaben

Dieses Gewichtsoverlay dekodiert über den zeichenbasierten Modellgraphen von `@mailwoman/neural-weights-cjk`. Die japanischen Trainingsdaten nennen die Mitwirkenden der Overture Maps Foundation (https://docs.overturemaps.org/attribution/), Who's On First (https://whosonfirst.org/docs/licenses/) sowie die National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト). Vollständige Quellenangaben finden sich in `LICENSE.md`, `PROVENANCE.json` und `@mailwoman/neural-weights-cjk`.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
