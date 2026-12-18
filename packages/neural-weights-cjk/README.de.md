<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-cjk

Zeichenbasierte neuronale Basisgewichte für den Adressparser von [Mailwoman](https://mailwoman.post), die japanische, koreanische, traditionelle chinesische (Taiwan) und vereinfachte chinesische Schriften in einem einzigen Modell abdecken. Dieses reine Datenpaket verwendet ein direktes Unicode-Zeichenvokabular ohne SentencePiece-Tokenizer und dient als Basisgewichtspaket für `@mailwoman/neural-weights-ja-jp` und `@mailwoman/neural-weights-zh-cn`.

## Installation

Das standardmäßige globale Byte-Stem-Modell `@mailwoman/neural-weights-en-us` verarbeitet CJK-Schriften bereits nativ über die integrierte Rust-Laufzeitumgebung ohne `onnxruntime-node`. Installieren Sie dieses ältere zeichenbasierte Gewichtspaket zusammen mit der optionalen Peer-Abhängigkeit `onnxruntime-node` nur dann, wenn Sie ausdrücklich den eigenständigen CJK-Zeichengraphen ansprechen möchten:

```sh
npm install mailwoman @mailwoman/neural-weights-cjk onnxruntime-node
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

- **Zeichenbasiertes ONNX-Modell:** `model.onnx`, gemeinsam genutzt für japanisches, koreanisches und chinesisches Parsen ohne externe Kanaleingaben.
- **Zeichenvokabular:** `char-vocab.json`, das Unicode-Codepunkte direkt ohne SentencePiece-Tokenizer abbildet.
- **Metadaten und Herkunftsnachweise:** `model-card.json`, `PROVENANCE.json` und `LICENSE.md`.

## Quellenangaben

Die Trainingsdaten für dieses Modell enthalten öffentliche Adress- und Verwaltungsregister:

- **Japan:** Adressdaten © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/), Verwaltungsnamen von Who's On First (https://whosonfirst.org/docs/licenses/) sowie Unternehmensnummerndaten der National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト).
- **Südkorea:** Straßenadressdaten (도로명주소, 주소DB) und lokale Genehmigungsdaten (지방행정인허가데이터) des Ministry of the Interior and Safety (행정안전부), lizenziert unter Korea Open Government License Type 1 (공공누리 제1유형).
- **Taiwan:** Adressdaten © Overture Maps Foundation contributors aus OpenAddresses unter der Open Government Data License, Taiwan, v1.0 (政府資料開放授權條款－第1版): New Taipei City Government Civil Affairs Bureau, Taichung City Government Civil Affairs Bureau, Kaohsiung City Government Civil Affairs Bureau, Taipei City Government Civil Affairs Bureau, Taoyuan City Government Civil Affairs Bureau, Tainan City Government Civil Affairs Bureau, Changhua County Government Civil Affairs Office, Pingtung County Government, Yunlin County Government, Hsinchu County Civil Affairs Office, Miaoli Civil Affairs Office, Hsinchu City Civil Affairs Office, Keelung City Government Civil Affairs Bureau, Penghu County Government und Kinmen County Civil Affairs Office. Unternehmensregisterdaten stammen von der Ministry of Economic Affairs, Administration for Commerce Development (經濟部商業發展署).

Vollständige Quellenangaben finden Sie in `LICENSE.md` und `PROVENANCE.json` in diesem Paket.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Quelltextweitergabepflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
