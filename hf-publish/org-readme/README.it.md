---
title: Sister Software
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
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

# Sister Software

Sister Software realizza [**Mailwoman**](https://github.com/sister-software/mailwoman), un parser neurale di indirizzi postali calibrato e aumentato da recupero e un geocoder open data che funziona localmente in Node.js e direttamente nei browser tramite ONNX Runtime Web.

- **Mappa interattiva e geocoder completo**: [earth.mailwoman.post](https://earth.mailwoman.post)
- **Demo browser di sola analisi su Hugging Face**: [sister-software/mailwoman](https://huggingface.co/spaces/sister-software/mailwoman)
- **Documentazione**: [mailwoman.post/docs](https://mailwoman.post/docs)
- **Codice sorgente**: [github.com/sister-software/mailwoman](https://github.com/sister-software/mailwoman)
- **npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman)

## Modelli

| Repository                                                                                  | Release                 | Architettura                                                              | Ambito                                                       |
| ------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) | `v12.0.0`               | Byte-CNN stem + 8 layer RoPE/RelPos + CRF (21.9 MiB int8 ONNX)            | Indirizzi postali globali e in alfabeto latino in 143+ paesi |
| [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)     | `v0.0.3` (npm `12.0.0`) | Transformer a finestra di caratteri (29.8 MiB fp32 ONNX, 4,451 caratteri) | Indirizzi giapponesi, coreani, taiwanesi e cinesi            |

Entrambi i modelli sono rilasciati con doppia licenza **`AGPL-3.0-only OR LicenseRef-Commercial`**. Le licenze commerciali sono concesse da Nirrius LLC (d/b/a Sister Software) all'indirizzo [mailwoman.post/license/terms/commercial-2027-01](https://mailwoman.post/license/terms/commercial-2027-01).

## Dataset aperti e offerte ODbL 1.0 Section 4.6

| Dataset                                                                                                                            | Licenza     | Descrizione                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------- |
| [`sister-software/mailwoman-overture-divisions`](https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions)     | `ODbL-1.0`  | Parte indipendente Overture Divisions del gazetteer di candidati Mailwoman (ODbL 1.0 section 4.6 offer)               |
| [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) | `ODbL-1.0`  | Estratti di addestramento Parquet derivati da OpenStreetMap (ODbL 1.0 section 4.6(a) offer)                           |
| [`sister-software/mailwoman-osm-ni-postcode-fold`](https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold) | `ODbL-1.0`  | Righe di codici postali unitari BT dell'Irlanda del Nord dal gazetteer di candidati (ODbL 1.0 section 4.6(a) offer)   |
| [`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)               | `CC0-1.0`   | Set di valutazione multilingue di 760 query su capitali mondiali, monumenti ed elementi naturali derivati da Wikidata |
| [`sister-software/mailwoman-wof-gazetteer`](https://huggingface.co/datasets/sister-software/mailwoman-wof-gazetteer)               | `CC-BY-4.0` | Gazetteer amministrativo storico Who's On First per 7 paesi e binari FST per locale                                   |
