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

# @mailwoman/neural-weights-cjk

Pesi neurali di base a livello di carattere per il parser di indirizzi [Mailwoman](https://mailwoman.post), che coprono le scritture giapponese, coreana, cinese tradizionale (Taiwan) e cinese semplificata in un unico modello. Questo pacchetto di soli dati utilizza un vocabolario diretto di caratteri Unicode senza tokenizer SentencePiece e funge da pacchetto di pesi di base per `@mailwoman/neural-weights-ja-jp` e `@mailwoman/neural-weights-zh-cn`.

## Installazione

Il modello globale predefinito byte-stem `@mailwoman/neural-weights-en-us` gestisce già nativamente le scritture CJK sul runtime Rust integrato senza `onnxruntime-node`. Installa questo pacchetto legacy di pesi a livello di carattere insieme alla dipendenza peer opzionale `onnxruntime-node` solo quando punti esplicitamente al grafo autonomo di caratteri CJK:

```sh
npm install mailwoman @mailwoman/neural-weights-cjk onnxruntime-node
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

## Cosa include questo pacchetto

- **Modello ONNX a livello di carattere:** `model.onnx`, condiviso per l'analisi di giapponese, coreano e cinese senza ingressi di canali esterni.
- **Vocabolario di caratteri:** `char-vocab.json`, che mappa direttamente i code point Unicode senza tokenizer SentencePiece.
- **Metadati e provenienza:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Attribuzione

I dati di addestramento per questo modello incorporano registri pubblici di indirizzi ed enti amministrativi:

- **Giappone:** Dati di indirizzi © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/), nomi amministrativi da Who's On First (https://whosonfirst.org/docs/licenses/) e dati sui numeri aziendali dal National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト).
- **Corea del Sud:** Dati degli indirizzi stradali (도로명주소, 주소DB) e dati locali sulle autorizzazioni (지방행정인허가데이터) del Ministry of the Interior and Safety (행정안전부), concessi in licenza ai sensi della Korea Open Government License Type 1 (공공누리 제1유형).
- **Taiwan:** Dati di indirizzi © Overture Maps Foundation contributors provenienti da OpenAddresses sotto la Open Government Data License, Taiwan, v1.0 (政府資料開放授權條款－第1版): New Taipei City Government Civil Affairs Bureau, Taichung City Government Civil Affairs Bureau, Kaohsiung City Government Civil Affairs Bureau, Taipei City Government Civil Affairs Bureau, Taoyuan City Government Civil Affairs Bureau, Tainan City Government Civil Affairs Bureau, Changhua County Government Civil Affairs Office, Pingtung County Government, Yunlin County Government, Hsinchu County Civil Affairs Office, Miaoli Civil Affairs Office, Hsinchu City Civil Affairs Office, Keelung City Government Civil Affairs Bureau, Penghu County Government e Kinmen County Civil Affairs Office. I dati del registro delle imprese provengono dal Ministry of Economic Affairs, Administration for Commerce Development (經濟部商業發展署).

Consulta `LICENSE.md` e `PROVENANCE.json` in questo pacchetto per tutti i dettagli sulle fonti.

## Licenza

Con doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente della AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
