---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - es
  - it
  - pt
  - nl
  - pl
  - ru
  - ar
  - hi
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
  - webassembly
  - mailwoman
  - byte-cnn
  - crf
  - geocoding
datasets:
  - sister-software/mailwoman-osm-training-extract
metrics:
  - accuracy
  - f1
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

# Mailwoman — Parser neurale di indirizzi (v12.6.0)

Mailwoman è un parser di indirizzi postali calibrato e aumentato da recupero che gira in Node.js tramite `onnxruntime-node` e nei browser e in Cloudflare Workers tramite il kernel Rust `wasm32-simd128` di Mailwoman (`neural-infer-simd.wasm`). La release `v12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, passo 80,000) è il modello globale unificato con stem byte-CNN multiscala addestrato su scritture latina, cirillica, araba e indiana e su tutti e sette i corpora CJK (Giappone, Corea del Sud, Taiwan e Cina). Estende `v0.9.3-compact` con estratti ricostruiti di registri dell'Asia meridionale (`rendered-pk-register` e `rendered-bd-register`), il nuovo `rendered-vn-register` e `fragment-street-locality` in 35 paesi, mantenendo il canale di designazione percorso a 2 dimensioni (`route.rca1`), la supervisione di esito con soft target CC0 QRank, `street-type-lexicon-v4.json` e i binari di ancoraggio dei codici postali per `de-de`, `es-es` e `it-it`. È distribuito su npm come `@mailwoman/neural-weights-en-us@12.6.0` (il grafo di pesi globali di base condiviso dagli overlay locali di Mailwoman).

- **Demo live nel browser (sola analisi)**: https://huggingface.co/spaces/sister-software/mailwoman
- **Geocoder completo e mappa**: https://earth.mailwoman.post
- **Documentazione**: https://mailwoman.post/docs
- **Codice sorgente**: https://github.com/sister-software/mailwoman
- **Pacchetti npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman), [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **Licenza**: `AGPL-3.0-only OR LicenseRef-Commercial` (vedere la sezione [Licenza](#licenza) e [`LICENSE`](./LICENSE))

## Utilizzo

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

```js
import { AddressParser } from "mailwoman"

const parser = await AddressParser.create()
const result = await parser.parse("350 5th Ave, New York, NY 10118")
console.log(result.components)
```

### Browser (kernel Rust `wasm32-simd128`, caricamento diretto da Hugging Face)

```js
import { decodeAsJSON } from "@mailwoman/core/decoder"
import { loadNeuralClassifierFromURLs } from "@mailwoman/neural/web/loader"

const base = "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main"
const { classifier, release } = await loadNeuralClassifierFromURLs({
	modelURL: `${base}/model.mwn1`,
	modelCardURL: `${base}/model-card.json`,
	postcodeBinaryURLs: [`${base}/postcode-us.bin`],
	postcodePrefixURLs: [`${base}/postcode-prefix-us.bin`],
	pairIndexURLs: [`${base}/pair-index-us.bin`],
	country: "US",
})

const tree = await classifier.parse("350 5th Ave, New York, NY 10118")
console.log(decodeAsJSON(tree))
await release()
```

Il loader legge `crf-transitions.json`, `semi-crf-transitions.json`, `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `street-type-lexicon-v4.json` e `locality-surface-lexicon-v7.json` accanto a `model.onnx`.

## Dettagli del modello

| Campo                   | Valore                                                                                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Versione di rilascio    | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                                                                                                        |
| Architettura            | Stem byte-CNN multiscala (finestra 32, lunghezza massima 128) + encoder RoPE/RelPos a 8 layer (`h=512`, `8H`, `ffn=1536`) + condizionamento SMEAR LoRA+FiLM a 10 famiglie al layer 2 + canale di designazione percorso a 2 dim (`route.rca1`)                             |
| Teste di output         | Testa BIO unificata a 49 tag, CRF lineare congiunto (`crf-transitions.json`, decoder Viterbi predefinito), testa di span semi-Markov (`semi-crf-transitions.json`, opt-in), testa a 58 sistemi di indirizzamento e testa di esito a 6 classi supervisionata con CC0 QRank |
| Tokenizer               | Non richiesto (`encoder: "byte-stem"` su finestre di unità di codice UTF-8)                                                                                                                                                                                               |
| Quantizzazione          | ONNX int8 dinamica, opset 17                                                                                                                                                                                                                                              |
| Dimensione Int8         | 22,989,408 byte (21.9 MiB)                                                                                                                                                                                                                                                |
| Dimensione FP32         | 90,623,521 byte (86.4 MiB)                                                                                                                                                                                                                                                |
| Int8 MD5                | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                                                                                                        |
| Int8 SHA-256            | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                                                                                                        |
| Corpus di addestramento | `v0.9.4-compact` (66,612,660 righe da 203 sorgenti; 194 sorgenti e 247 paesi ammessi estratti nell'epoca 0), 80,000 passi con batch 512, pianificazione coseno, addestrato da zero                                                                                        |
| Provenienza             | Esecuzione `mwrun_88596073f409adcce86edc52`, provenienza `mwprov_f8578f98f7556153f456a6ee` (padre fp32 `mwprov_570fabbfa37f2bfec8148f63`), concessione `mtg_88553b5da439d4f8dc6c584a`                                                                                     |

## Set di etichette

Il modello emette 49 etichette BIO (`O` più `B-`/`I-` su 24 componenti):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Valutazione

Tutte le misurazioni seguenti valutano la versione distribuita `12.6.0` (int8) rispetto alla versione pubblicata `12.2.0` (int8 byte-stem).

### Set di conferma dei requisiti di rilascio v24 (20,464 righe verificate non viste)

- Certificato Lean 4 `mw-verify-verdict` verificato (`outcome: pass`, 17 controlli superati su 17, 0 falliti, con 10 righe di sovrapposizione nota escluse)
- Parsing esatto pesato equamente tra i nove paesi obiettivo (8,623 righe verificate non viste): **98.07%** (vs 98.07% in 12.2.0, −0.00 pp, IC Bonferroni al 95% [−0.39, +0.39], `pass`)
- Esito di geocodifica (8,623 righe verificate non viste): **85.95%** (vs 86.06% in 12.2.0, −0.11 pp, IC Bonferroni al 95% [−0.42, +0.19], `pass`)
- Parsing esatto complessivo su tutte le 20,464 righe di conferma verificate non viste: **99.19%** (20,299 / 20,464 vs 99.22% / 20,304 in 12.2.0, 19 corrette e 24 peggiorate)

| Controllo / Paese            | 12.2.0 → 12.6.0 | Righe |
| ---------------------------- | --------------: | ----: |
| Stati Uniti (`country-US`)   |   96.5% → 96.5% | 1,000 |
| Italia (`country-IT`)        |   98.5% → 98.6% | 1,000 |
| India (`country-IN`)         |   92.4% → 93.2% |   632 |
| Spagna (`country-ES`)        |   95.6% → 94.7% | 1,000 |
| Francia (`country-FR`)       |   99.9% → 99.9% | 1,000 |
| Germania (`country-DE`)      |   99.9% → 99.9% | 1,000 |
| GB / AU                      | 100.0% → 100.0% | 2,000 |
| Nuova Zelanda (`country-NZ`) |   99.8% → 99.8% |   991 |
| PO Box / CEDEX               | 99.90% → 99.90% | 4,000 |
| Venue + Unit                 | 99.60% → 99.49% | 1,762 |
| Country Token                | 99.96% → 99.94% | 5,079 |
| Postal Unit                  | 99.90% → 100.0% |   956 |

### Batteria di promozione (`v9.0.0-base`) e batterie complementari

- Soglie minime superate: **18 su 18** (`fr.postcode` **99.9%** vs soglia 98.8%, `us.micro` **90.0%**, `us.postcode` **98.1%**, `us.locality` **91.0%**, `us.region` **93.4%**, `us.street` **79.4%**)
- Benchmark di indirizzi perturbati (`arena.perturb`, 403 righe): **88.0%**
- Nomi di strade francesi isolati intatti (`fr.bare_street_intact`): **100.0%**
- Benchmark Famous Places ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 query): **743 / 760** (97.76%, +2 correzioni su `Eldgjá` e `Астана`, 0 regressioni)
- Gauntlet appaiato di regressione (`1,341` casi): **1,117 / 1,341** (`1,023 / 1,085` conteggiati e `94` monitorati, netto **+6** rispetto a `1,111 / 1,341` di `12.2.0`)
- Pannelli obiettivo appaiati Opzione 2 (`PK`, `VN`, `BD`, `S8_street_no_hn`, `n = 1,958`): `<= 100 m` **53.06% → 55.06%** (`+70 / −31`), `<= 1 km` **74.16% → 77.17%** (`+98 / −39`; `PK` Tier A1 `+5.50 pp`, `S8_street_no_hn` `+4.29 pp`), `<= 5 km` **82.38% → 84.32%**

## Limitazioni note

- **Perdite di conferma v24 segnalate rispetto a 12.2.0 (tutte entro le soglie registrate)**: il parsing esatto `country-ES` passa da 95.60% a 94.70% (guidato da `es-navarra` da 96.88% a 94.06% con 9 peggioramenti e 0 correzioni; la geocodifica `ES` è salita da 92.60% a 92.70%), la geocodifica senza suggerimento `IN` passa da 80.54% a 79.11% (−1.42 pp su 632 righe, mentre il parsing esatto con suggerimento `IN` è salito da 92.41% a 93.20%), `venue_unit` passa da 99.60% a 99.49% (3 corrette / 5 peggiorate su 1,762 righe) e `country_token` passa da 99.96% a 99.94% (0 corrette / 1 peggiorata su 5,079 righe).
- **Nomi di strade isolati e omografi città-regione**: stringhe brevi e prive di contesto come `Unter den Linden` o `Zurich, Switzerland` possono scambiare le etichette `street`/`locality`/`region`.
- **Indirizzi in cinese, giapponese e coreano**: `12.6.0` analizza direttamente indirizzi nativi JP, KR, TW e CN sul grafo unificato `byte-stem` senza richiedere `@mailwoman/neural-weights-cjk`.

## File

| File                                                             | Scopo                                                                                           |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `model.onnx`                                                     | Classificatore ONNX byte-stem con quantizzazione dinamica int8                                  |
| `model-card.json`                                                | Scheda leggibile da macchina (`labels`, `requires`, `address_systems`, `outcomes`, `files_md5`) |
| `crf-transitions.json`                                           | Matrice di transizione CRF lineare per la decodifica Viterbi                                    |
| `semi-crf-transitions.json`                                      | Matrice di transizione CRF semi-Markov per la decodifica opt-in su span                         |
| `grammar-families.json`                                          | Tabella delle famiglie grammaticali per il condizionamento SMEAR LoRA+FiLM                      |
| `anchor-lexicon-v1.json`                                         | Lessico soft-feed di ancoraggio del gazetteer                                                   |
| `country-surface-lexicon-v1.json`                                | Lessico soft-feed delle forme superficiali dei paesi                                            |
| `street-type-lexicon-v4.json`                                    | Lessico di evidenza dei tipi di strada                                                          |
| `locality-surface-lexicon-v7.json`                               | Lessico di evidenza delle forme superficiali delle località                                     |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | Binari soft-feed di recupero per gli Stati Uniti                                                |
| `LICENSE`                                                        | Avviso completo di doppia licenza e attribuzioni dei dati di addestramento                      |
| `PROVENANCE.json`                                                | Digest degli artefatti, voci di attribuzione e lacune registrate                                |

## Dati di addestramento e offerta ODbL 1.0

Il corpus di addestramento `v0.9.4-compact` combina registri nazionali aperti di indirizzi, sottoinsiemi OpenAddresses, BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line (pubblico dominio USA), Who's On First, Overture Maps, registri pubblici giapponesi, coreani e taiwanesi di indirizzi e imprese (`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`), schemi di unità organizzative cinesi (`coarse-placer-cn-units`), estratti ricostruiti di registri dell'Asia meridionale e sudorientale (`rendered-pk-register`, `rendered-bd-register`, `rendered-vn-register`), `fragment-street-locality` in 35 paesi ed estratti di OpenStreetMap. Le attribuzioni complete per sorgente compaiono in [`LICENSE`](./LICENSE) e [`PROVENANCE.json`](./PROVENANCE.json).

- **Attribuzione OpenStreetMap**: © OpenStreetMap contributors, concesso in licenza secondo la [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- **Offerta ODbL 1.0 section 4.6(a)**: gli estratti di addestramento derivati da OpenStreetMap sono pubblicati in formato Parquet leggibile da macchina su [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract).

## Licenza

Questo modello è rilasciato con doppia licenza **`AGPL-3.0-only OR LicenseRef-Commercial`**. I metadati YAML di Hugging Face accettano un unico identificatore di licenza primario (`license: agpl-3.0`); l'opzione di licenza commerciale concessa da Nirrius LLC (d/b/a Sister Software) si applica come indicato in [`LICENSE`](./LICENSE).

- Termini open source: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Termini commerciali: https://mailwoman.post/license/terms/commercial-2027-01

Le attribuzioni dei dati di addestramento di terze parti e gli obblighi ODbL restano disciplinati dalle rispettive licenze sotto entrambi i rami.

## Citazione

```bibtex
@software{mailwoman2026,
  title = {Mailwoman: Neural Address Parser},
  author = {Ellis, Teffen and contributors},
  year = {2026},
  version = {12.6.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
