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

# Mailwoman — Parser neurale di indirizzi (CJK: giapponese, coreano e cinese)

Il membro basato su caratteri della famiglia di modelli Mailwoman: un grafo ONNX (`v0.0.3`, `v8-cjk-regs` passo 8,000), un vocabolario fisso di 4,451 caratteri e una testa BIO a 49 etichette per indirizzi giapponesi, coreani, taiwanesi e cinesi. Viene distribuito su npm come `@mailwoman/neural-weights-cjk` (allineato a `mailwoman@12.0.0`) ed eseguito in Node.js tramite `@mailwoman/neural` (`onnxruntime-node`). Per l'inferenza nel browser su scritture latina, cirillica, araba, indiche e CJK in un unico modello, utilizzare il modello globale unificato con stem a byte (`sister-software/mailwoman-en-us` `model.mwn1`) con `WebNeuralWASMRunner`.

- **Demo live nel browser (solo parsing)**: https://huggingface.co/spaces/sister-software/mailwoman
- **Geocoder completo e mappa**: https://earth.mailwoman.post
- **Documentazione**: https://mailwoman.post/docs
- **Codice sorgente**: https://github.com/sister-software/mailwoman
- **Modello complementare latino e globale**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **Licenza**: `AGPL-3.0-only OR LicenseRef-Commercial` (vedere [`LICENSE`](./LICENSE))

## Utilizzo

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

Non è presente un tokenizer SentencePiece: l'encoder emette un'unità per punto di codice Unicode con una finestra contestuale di ±3 caratteri su `char-vocab.json`. Gli input del grafo sono `char_ids` (`int64`, `batch × sequence × 7`) e `attention_mask` (`int64`, `batch × sequence`), e l'output è `logits` (`batch × sequence × 49`).

## Dettagli del modello

| Campo                 | Valore                                                                      |
| --------------------- | --------------------------------------------------------------------------- |
| Versione della scheda | `0.0.3` (`v8-cjk-regs`, seed 42, passo 8,000, pubblicato in npm `12.0.0`)   |
| Architettura          | Encoder Transformer (`h=384`, 4L, 6H, `ffn=1536`), embedding caratteri 64-d |
| Parametri             | 7,551,857                                                                   |
| Vocabolario           | 4,451 caratteri (`<pad>` 0, `<unk>` 1, ordine per punto di codice)          |
| Unità massime         | 96                                                                          |
| Etichette di output   | 49 (1 `O` + 24 etichette BIO × 2), set di etichette `stage3-cjk`            |
| Precisione            | fp32 (31,201,690 byte / 29.8 MiB)                                           |
| MD5 del modello       | `a876d99a1ce90faf1b3be5ab17ada97b`                                          |
| MD5 del vocabolario   | `0fa613bcf93677f129e08f993bdf02c2`                                          |
| Opset ONNX            | 18                                                                          |

Il set di etichette estende le etichette latine `stage3` con i livelli giapponesi (`prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`) e la gerarchia organizzativa cinese (`locality_unit`).

## Addestramento e valutazione

Addestrato da zero (`v8-cjk-regs`, seed 42, 8,000 passi, batch 256, bf16, cosine) su 2,000,000 righe giapponesi generate dagli indirizzi Overture Maps in cinque registri (forma postale, chōme con cifre arabe, numero compatto ripiegato, forma con designatore e lettura kana del comune), 2,000,000 righe coreane dal registro nazionale degli indirizzi stradali (주소DB) in sette registri (ufficiale, con nome edificio, senza 동, codice postale all'inizio, regione abbreviata, senza spazi e formato numero di lotto), 2,000,000 righe taiwanesi dagli indirizzi Overture Maps in cinque registri (ufficiale, senza 村里, con spazi, senza 縣市, con unità di piano), 1,666,000 indirizzi aziendali tipizzati provenienti da tre registri pubblici (autorizzazioni coreane, società taiwanesi, numeri societari giapponesi) allineati a ciascun registro prima dell'addestramento, e 126 righe cinesi di unità organizzative. Gli indirizzi coreani e taiwanesi riutilizzano le etichette BIO esistenti: 시/도 e 縣市 corrispondono a `region`, 시군구 e 鄉鎮市區 a `subregion`, 읍면동/리 e 村里 a `dependent_locality`, i nomi di vie o strade a `street`, i numeri di edificio o civici a `house_number` e i piani o sub-numeri a `unit`.

| Tavola di valutazione                                                                                         |                     Risultato |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------: |
| Tavola giapponese (20,000 righe, 82 comuni esclusi): accettabilità registro nativo entro 15 km                |                        0.9954 |
| Corrispondenza esatta dello span per tag (giapponese): prefecture / municipality / district / house_number    | 1.000 / 0.997 / 0.989 / 0.990 |
| Tavola coreana (20,000 righe, 26 시군구 esclusi): region / subregion / dependent_locality esatto              |         1.000 / 0.998 / 0.998 |
| Tavola coreana: street / house_number / postcode esatto                                                       |         0.999 / 1.000 / 1.000 |
| Tavola taiwanese (20,000 righe, 28 鄉鎮市區 esclusi): region / subregion / street / house_number              | 1.000 / 1.000 / 0.999 / 0.999 |
| Tavola del registro societario giapponese (3,193 righe tipizzate): district / building_name / house_number    |         0.983 / 0.988 / 0.984 |
| Tavola del registro autorizzazioni coreano (3,522 righe tipizzate): dependent_locality / house_number / venue |         0.999 / 0.999 / 0.973 |
| Tavola cinese (14 righe): corrispondenza esatta dello span `locality_unit`                                    |                         13/14 |

Il sottoinsieme cinese è un'estensione limitata dalla disponibilità dei dati (126 righe etichettate in totale). Tale valore è riportato come lettura osservata e non come benchmark generale. I verbali di valutazione si trovano nel repository in `docs/records/evals/`.

## File

| File              | Scopo                                                               |
| ----------------- | ------------------------------------------------------------------- |
| `model.onnx`      | Grafo classificatore dietro `char_ids` e `attention_mask`           |
| `char-vocab.json` | Vocabolario fisso di 4,451 caratteri                                |
| `model-card.json` | Scheda leggibile dalla macchina utilizzata dal runtime              |
| `LICENSE`         | Avviso completo della doppia licenza                                |
| `PROVENANCE.json` | Digest degli artefatti e attribuzione registrata dell'addestramento |

## Attribuzione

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

## Licenza

Questo modello è rilasciato con doppia licenza **`AGPL-3.0-only OR LicenseRef-Commercial`**. I metadati YAML di Hugging Face accettano un solo identificatore di licenza primario (`license: agpl-3.0`); l'opzione di licenza commerciale concessa da Nirrius LLC (d/b/a Sister Software) si applica secondo quanto indicato in [`LICENSE`](./LICENSE).

- Condizioni open source: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Condizioni commerciali: https://mailwoman.post/license/terms/commercial-2027-01
