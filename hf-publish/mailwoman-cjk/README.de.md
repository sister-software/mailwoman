---
license: agpl-3.0
language:
  - ja
  - ko
  - zh
library_name: onnxruntime
pipeline_tag: token-classification
tags:
  - address-parsing
  - ner
  - token-classification
  - sequence-tagging
  - onnx
  - mailwoman
  - japanese
  - korean
  - chinese
  - geocoding
metrics:
  - accuracy
---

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

# Mailwoman — Neuronaler Adressparser (CJK: Japanisch, Koreanisch und Chinesisch)

Das zeichenbasierte Mitglied der Mailwoman-Modellfamilie: ein ONNX-Graph (`v0.0.3`, `v8-cjk-regs` Schritt 8,000), ein festes Vokabular mit 4,451 Zeichen und ein BIO-Klassifikationskopf mit 49 Labels für japanische, koreanische, taiwanische und chinesische Adressen. Es wird auf npm als `@mailwoman/neural-weights-cjk` veröffentlicht (synchron zu `mailwoman@12.0.0`) und läuft in Node.js unter `@mailwoman/neural` (`onnxruntime-node`). Für Browser-Inferenz über lateinische, kyrillische, arabische, indische und CJK-Schriften in einem einzigen Modell verwenden Sie das einheitliche globale Byte-Stem-Modell (`sister-software/mailwoman-en-us` `model.mwn1`) mit `WebNeuralWASMRunner`.

- **Live-Browser-Demo (nur Parsing)**: https://huggingface.co/spaces/sister-software/mailwoman
- **Vollständiger Geocoder und Karte**: https://earth.mailwoman.post
- **Dokumentation**: https://mailwoman.post/docs
- **Quellcode**: https://github.com/sister-software/mailwoman
- **Lateinisches und globales Begleitmodell**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **Lizenz**: `AGPL-3.0-only OR LicenseRef-Commercial` (siehe [`LICENSE`](./LICENSE))

## Verwendung

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-cjk
```

```js
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "ja-JP" })
await classifier.parseJSON("東京都千代田区丸の内1丁目9-1")
// { prefecture: "東京都", municipality: "千代田区", district: "丸の内", block: "1丁目", house_number: "9-1" }
```

Es gibt keinen SentencePiece-Tokenizer: Der Encoder erzeugt eine Einheit pro Unicode-Codepunkt mit einem ±3-Zeichen-Kontextfenster über `char-vocab.json`. Die Graph-Eingaben sind `char_ids` (`int64`, `batch × sequence × 7`) und `attention_mask` (`int64`, `batch × sequence`), und die Ausgabe ist `logits` (`batch × sequence × 49`).

## Modelldetails

| Feld           | Wert                                                                            |
| -------------- | ------------------------------------------------------------------------------- |
| Card-Version   | `0.0.3` (`v8-cjk-regs`, seed 42, Schritt 8,000, veröffentlicht in npm `12.0.0`) |
| Architektur    | Transformer-Encoder (`h=384`, 4L, 6H, `ffn=1536`), 64-d Zeichen-Embedding       |
| Parameter      | 7,551,857                                                                       |
| Vokabular      | 4,451 Zeichen (`<pad>` 0, `<unk>` 1, Codepunkt-Reihenfolge)                     |
| Max. Einheiten | 96                                                                              |
| Ausgabelabels  | 49 (1 `O` + 24 BIO-Tags × 2), Label-Satz `stage3-cjk`                           |
| Präzision      | fp32 (31,201,690 Bytes / 29.8 MiB)                                              |
| Modell-MD5     | `a876d99a1ce90faf1b3be5ab17ada97b`                                              |
| Vokabular-MD5  | `0fa613bcf93677f129e08f993bdf02c2`                                              |
| ONNX-Opset     | 18                                                                              |

Der Label-Satz erweitert die lateinischen `stage3`-Tags um japanische Ebenen (`prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`) sowie die chinesische Organisationsebene (`locality_unit`).

## Training und Evaluation

Von Grund auf trainiert (`v8-cjk-regs`, seed 42, 8,000 Schritte, batch 256, bf16, cosine) auf 2,000,000 japanischen Zeilen aus Overture-Maps-Adressen in fünf Registern (Postform, arabische Chōme, kompakte gefaltete Nummer, Designator-Form und Kana-Lesung der Gemeinde), 2,000,000 koreanischen Zeilen aus dem nationalen Straßenadressregister (주소DB) in sieben Registern (offiziell, mit Gebäudename, ohne 동, Postleitzahl vorangestellt, kurze Region, ohne Leerzeichen und Flurstücksnummer-Form), 2,000,000 taiwanischen Zeilen aus Overture-Maps-Adressen in fünf Registern (offiziell, ohne 村里, mit Leerzeichen, ohne 縣市, mit Stockwerkeinheit), 1,666,000 typisierten Geschäftsadressen aus drei Behördenregistern (koreanische Genehmigungen, taiwanische Unternehmen, japanische Körperschaftsnummern), die vor dem Training mit dem jeweiligen Register abgeglichen wurden, sowie 126 chinesischen Zeilen mit Organisationseinheiten. Koreanische und taiwanische Adressen verwenden die bestehenden BIO-Tags wieder: 시/도 und 縣市 werden auf `region` abgebildet, 시군구 und 鄉鎮市區 auf `subregion`, 읍면동/리 und 村里 auf `dependent_locality`, Straßen- oder Wegnamen auf `street`, Gebäude- oder Hausnummern auf `house_number` und Stockwerke oder Unternummern auf `unit`.

| Evaluations-Board                                                                                            |                      Ergebnis |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------: |
| Japanisches Board (20,000 Zeilen, 82 zurückgehaltene Gemeinden): Akzeptanz im nativen Register bei 15 km     |                        0.9954 |
| Japanisch exakte Span-Übereinstimmung je Tag: prefecture / municipality / district / house_number            | 1.000 / 0.997 / 0.989 / 0.990 |
| Koreanisches Board (20,000 Zeilen, 26 zurückgehaltene 시군구): region / subregion / dependent_locality exakt |         1.000 / 0.998 / 0.998 |
| Koreanisches Board: street / house_number / postcode exakt                                                   |         0.999 / 1.000 / 1.000 |
| Taiwanisches Board (20,000 Zeilen, 28 zurückgehaltene 鄉鎮市區): region / subregion / street / house_number  | 1.000 / 1.000 / 0.999 / 0.999 |
| Japanisches Körperschaftsregister-Board (3,193 typisierte Zeilen): district / building_name / house_number   |         0.983 / 0.988 / 0.984 |
| Koreanisches Genehmigungsregister-Board (3,522 typisierte Zeilen): dependent_locality / house_number / venue |         0.999 / 0.999 / 0.973 |
| Chinesisches Board (14 Zeilen): exakte Span-Übereinstimmung für `locality_unit`                              |                         13/14 |

Die chinesische Teilmenge ist eine mengenbegrenzte Ergänzung (insgesamt 126 gelabelte Zeilen). Diese Zahl wird als beobachteter Messwert und nicht als allgemeiner Benchmark-Anspruch berichtet. Evaluationsbelege befinden sich im Repository unter `docs/records/evals/`.

## Dateien

| Datei             | Zweck                                                      |
| ----------------- | ---------------------------------------------------------- |
| `model.onnx`      | Klassifikator-Graph hinter `char_ids` und `attention_mask` |
| `char-vocab.json` | Festes Vokabular mit 4,451 Zeichen                         |
| `model-card.json` | Maschinenlesbare Modellkarte für die Laufzeitumgebung      |
| `LICENSE`         | Vollständiger Hinweis zur Doppellizenz                     |
| `PROVENANCE.json` | Artefakt-Prüfsummen und protokollierte Trainingsherkunft   |

## Quellenangaben

Japanese address data © Overture Maps Foundation contributors (Addresses theme, under upstream register terms); administrative names from Who's On First. Japanese corporate-number register from 国税庁 法人番号公表サイト (National Tax Agency, Corporate Number Publication Site); the three published fields are free for anyone to use under the site's 利用規約.

Korean road-name address data (주소DB) from 행정안전부 (Ministry of the Interior and Safety), 도로명주소 (juso.go.kr), under 공공누리 제1유형 (KOGL Type 1). That license requires attribution and permits commercial use, derivatives, and redistribution. Korean permit registry from 행정안전부, 지방행정인허가데이터 (localdata.go.kr), 이용허락범위 제한 없음.

Taiwanese address data © Overture Maps Foundation contributors (Addresses theme, Overture release 2026-06-17.0), from OpenAddresses under the 政府資料開放授權條款－第1版 (Open Government Data License, Taiwan, v1.0). That license requires this attribution:

- New Taipei City Government Civil Affairs Bureau
- Taichung City Government Civil Affairs Bureau
- Kaohsiung City Government Civil Affairs Bureau
- Taipei City Government Civil Affairs Bureau
- Taoyuan City Government Civil Affairs Bureau
- Tainan City Government Civil Affairs Bureau
- Changhua County Government Civil Affairs Office
- Pingtung County Government
- Yunlin County Government
- Hsinchu County Civil Affairs Office
- Miaoli Civil Affairs Office
- Hsinchu City Civil Affairs Office
- Keelung City Government Civil Affairs Bureau
- Penghu County Government
- Kinmen County Civil Affairs Office

Taiwanese company register from 經濟部商業發展署 (Ministry of Economic Affairs, Administration for Commerce Development) under the same license.

## Lizenz

Dieses Modell steht unter der Doppellizenz **`AGPL-3.0-only OR LicenseRef-Commercial`**. Die YAML-Metadaten von Hugging Face akzeptieren nur eine einzige primäre Lizenzkennung (`license: agpl-3.0`); die kommerzielle Lizenzoption von Nirrius LLC (d/b/a Sister Software) gilt gemäß [`LICENSE`](./LICENSE).

- Open-Source-Bedingungen: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Kommerzielle Bedingungen: https://mailwoman.post/license/terms/commercial-2027-01
