---
title: Sister Software
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
---

<p align="center">
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
