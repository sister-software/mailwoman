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

# Mailwoman — Neuronaler Adressparser (v12.6.0)

Mailwoman ist ein kalibrierter, abrufgestützter Postadressparser, der in Node.js über `onnxruntime-node` sowie im Browser und in Cloudflare Workers über Mailwomans Rust-Kernel `wasm32-simd128` (`neural-infer-simd.wasm`) läuft. Release `v12.6.0` (`v9.4.0-bytestem-global-v094-s42`, Seed 42, Schritt 80,000) ist das vereinheitlichte globale Multi-Scale-Byte-CNN-Stem-Modell, trainiert auf lateinischer, kyrillischer, arabischer und indischer Schrift sowie allen sieben CJK-Korpora (Japan, Südkorea, Taiwan und China). Es erweitert `v0.9.3-compact` um neu erstellte südasiatische Registerextrakte (`rendered-pk-register` und `rendered-bd-register`), das neue `rendered-vn-register` sowie `fragment-street-locality` über 35 Länder und behält den 2-dim-Routenbezeichner-Kanal (`route.rca1`), die CC0-QRank-Soft-Target-Ergebnisüberwachung, `street-type-lexicon-v4.json` sowie Postleitzahl-Ankerbinärdateien für `de-de`, `es-es` und `it-it` bei. Es erscheint auf npm als `@mailwoman/neural-weights-en-us@12.6.0` (der globale Basis-Gewichtsgraph, der von den Locale-Overlays von Mailwoman gemeinsam genutzt wird).

- **Live-Browserdemo (nur Parsing)**: https://huggingface.co/spaces/sister-software/mailwoman
- **Vollständiger Geocoder und Karte**: https://earth.mailwoman.post
- **Dokumentation**: https://mailwoman.post/docs
- **Quellcode**: https://github.com/sister-software/mailwoman
- **npm-Pakete**: [`mailwoman`](https://www.npmjs.com/package/mailwoman), [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **Lizenz**: `AGPL-3.0-only OR LicenseRef-Commercial` (siehe Abschnitt [Lizenz](#lizenz) und [`LICENSE`](./LICENSE))

## Verwendung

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

### Browser (Rust-Kernel `wasm32-simd128`, direktes Laden von Hugging Face)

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

Der Loader liest `crf-transitions.json`, `semi-crf-transitions.json`, `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `street-type-lexicon-v4.json` und `locality-surface-lexicon-v7.json` neben `model.onnx`.

## Modelldetails

| Feld            | Wert                                                                                                                                                                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release-Version | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                                                                                        |
| Architektur     | Multi-Scale-Byte-CNN-Stem (Fenster 32, maximale Länge 128) + 8-Layer-RoPE/RelPos-Encoder (`h=512`, `8H`, `ffn=1536`) + Layer-2 10-Familien-SMEAR-LoRA+FiLM-Konditionierung + 2-dim-Routenbezeichner-Kanal (`route.rca1`)                                  |
| Ausgabeköpfe    | Vereinheitlichter 49-Tag-BIO-Kopf, gekoppeltes lineares CRF (`crf-transitions.json`, Standard-Viterbi-Decoder), Semi-Markov-Span-Kopf (`semi-crf-transitions.json`, Opt-in), 58-System-Adresssystem-Kopf und CC0-QRank-überwachter 6-Klassen-Ergebniskopf |
| Tokenizer       | Nicht erforderlich (`encoder: "byte-stem"` über UTF-8-Code-Unit-Fenster)                                                                                                                                                                                  |
| Quantisierung   | ONNX int8 dynamisch, Opset 17                                                                                                                                                                                                                             |
| Int8-Größe      | 22,989,408 Bytes (21.9 MiB)                                                                                                                                                                                                                               |
| FP32-Größe      | 90,623,521 Bytes (86.4 MiB)                                                                                                                                                                                                                               |
| Int8 MD5        | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                                                                                        |
| Int8 SHA-256    | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                                                                                        |
| Trainingskorpus | `v0.9.4-compact` (66,612,660 Zeilen aus 203 Quellen, 194 Quellen und 247 zugelassene Länder in Epoche 0 gezogen), 80,000 Schritte bei Batch 512, Cosinus-Zeitplan, von Grund auf trainiert                                                                |
| Herkunft        | Lauf `mwrun_88596073f409adcce86edc52`, Herkunft `mwprov_f8578f98f7556153f456a6ee` (übergeordnetes fp32 `mwprov_570fabbfa37f2bfec8148f63`), Grant `mtg_88553b5da439d4f8dc6c584a`                                                                           |

## Label-Satz

Das Modell gibt 49 BIO-Labels aus (`O` sowie `B-`/`I-` über 24 Komponenten):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Evaluation

Alle nachfolgenden Messungen bewerten das ausgelieferte `12.6.0` (int8) gegenüber dem veröffentlichten `12.2.0` (int8 byte-stem).

### Bestätigungssatz der Release-Anforderungen v24 (20,464 verifiziert ungesehene Zeilen)

- Lean-4-Zertifikat `mw-verify-verdict` verifiziert (`outcome: pass`, 17 von 17 Prüfungen bestanden, 0 fehlgeschlagen, 10 bekannte Überschneidungszeilen ausgeschlossen)
- Gleichgewichtetes exaktes Parsing über die neun Zielländer (8,623 verifiziert ungesehene Zeilen): **98.07%** (vs. 98.07% in 12.2.0, −0.00 pp, 95% Bonferroni CI [−0.39, +0.39], `pass`)
- Geocode-Ergebnis (8,623 verifiziert ungesehene Zeilen): **85.95%** (vs. 86.06% in 12.2.0, −0.11 pp, 95% Bonferroni CI [−0.42, +0.19], `pass`)
- Exaktes Gesamtparsing über alle 20,464 verifiziert ungesehenen Bestätigungszeilen: **99.19%** (20,299 / 20,464 vs. 99.22% / 20,304 in 12.2.0, 19 behoben und 24 verschlechtert)

| Prüfung / Land                    | 12.2.0 → 12.6.0 | Zeilen |
| --------------------------------- | --------------: | -----: |
| Vereinigte Staaten (`country-US`) |   96.5% → 96.5% |  1,000 |
| Italien (`country-IT`)            |   98.5% → 98.6% |  1,000 |
| Indien (`country-IN`)             |   92.4% → 93.2% |    632 |
| Spanien (`country-ES`)            |   95.6% → 94.7% |  1,000 |
| Frankreich (`country-FR`)         |   99.9% → 99.9% |  1,000 |
| Deutschland (`country-DE`)        |   99.9% → 99.9% |  1,000 |
| GB / AU                           | 100.0% → 100.0% |  2,000 |
| Neuseeland (`country-NZ`)         |   99.8% → 99.8% |    991 |
| PO Box / CEDEX                    | 99.90% → 99.90% |  4,000 |
| Venue + Unit                      | 99.60% → 99.49% |  1,762 |
| Country Token                     | 99.96% → 99.94% |  5,079 |
| Postal Unit                       | 99.90% → 100.0% |    956 |

### Promotion-Batterie (`v9.0.0-base`) und Begleitbatterien

- Bestandene Untergrenzen: **18 von 18** (`fr.postcode` **99.9%** vs. 98.8% Untergrenze, `us.micro` **90.0%**, `us.postcode` **98.1%**, `us.locality` **91.0%**, `us.region` **93.4%**, `us.street` **79.4%**)
- Benchmark für verrauschte Adressen (`arena.perturb`, 403 Zeilen): **88.0%**
- Französische reine Straßennamen intakt (`fr.bare_street_intact`): **100.0%**
- Famous-Places-Benchmark ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 Abfragen): **743 / 760** (97.76%, +2 Korrekturen bei `Eldgjá` und `Астана`, 0 Regressionen)
- Gepaarte Regressions-Gauntlet (`1,341` Fälle): **1,117 / 1,341** (`1,023 / 1,085` gezählt und `94` beobachtet, netto **+6** gegenüber `1,111 / 1,341` von `12.2.0`)
- Gepaarte Option-2-Zielpanels (`PK`, `VN`, `BD`, `S8_street_no_hn`, `n = 1,958`): `<= 100 m` **53.06% → 55.06%** (`+70 / −31`), `<= 1 km` **74.16% → 77.17%** (`+98 / −39`; `PK` Tier A1 `+5.50 pp`, `S8_street_no_hn` `+4.29 pp`), `<= 5 km` **82.38% → 84.32%**

## Bekannte Einschränkungen

- **Berichtete v24-Bestätigungsverluste gegenüber 12.2.0 (alle innerhalb der registrierten Schwellenwerte)**: `country-ES` exaktes Parsing sinkt von 95.60% auf 94.70% (angeführt von `es-navarra` von 96.88% auf 94.06% mit 9 Verschlechterungen und 0 Verbesserungen; `ES`-Geocode stieg von 92.60% auf 92.70%), ungehintetes `IN`-Geocode sinkt von 80.54% auf 79.11% (−1.42 pp über 632 Zeilen, während gehintetes exaktes `IN`-Parsing von 92.41% auf 93.20% stieg), `venue_unit` sinkt von 99.60% auf 99.49% (3 behoben / 5 verschlechtert über 1,762 Zeilen) und `country_token` sinkt von 99.96% auf 99.94% (0 behoben / 1 verschlechtert über 5,079 Zeilen).
- **Alleinstehende Straßennamen und Stadt-Region-Homographen**: Kurze, kontextfreie Zeichenketten wie `Unter den Linden` oder `Zurich, Switzerland` können `street`/`locality`/`region`-Labels vertauschen.
- **Chinesische, japanische und koreanische Adressen**: `12.6.0` parst native JP-, KR-, TW- und CN-Adressen direkt auf dem vereinheitlichten `byte-stem`-Graphen, ohne `@mailwoman/neural-weights-cjk` zu benötigen.

## Dateien

| Datei                                                            | Zweck                                                                                           |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `model.onnx`                                                     | Dynamisch int8-quantisierter Byte-Stem-ONNX-Klassifikator                                       |
| `model-card.json`                                                | Maschinenlesbare Modellkarte (`labels`, `requires`, `address_systems`, `outcomes`, `files_md5`) |
| `crf-transitions.json`                                           | Übergangsmatrix des linearen CRF für Viterbi-Dekodierung                                        |
| `semi-crf-transitions.json`                                      | Übergangsmatrix des Semi-Markov-CRF für Opt-in-Span-Dekodierung                                 |
| `grammar-families.json`                                          | Grammatikfamilien-Tabelle für SMEAR-LoRA+FiLM-Konditionierung                                   |
| `anchor-lexicon-v1.json`                                         | Gazetteer-Anker-Soft-Feed-Lexikon                                                               |
| `country-surface-lexicon-v1.json`                                | Länder-Oberflächen-Soft-Feed-Lexikon                                                            |
| `street-type-lexicon-v4.json`                                    | Straßentyp-Evidenzlexikon                                                                       |
| `locality-surface-lexicon-v7.json`                               | Ortsnamen-Oberflächen-Evidenzlexikon                                                            |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | US-Abruf-Soft-Feed-Binärdateien                                                                 |
| `LICENSE`                                                        | Vollständiger Hinweis zur Doppellizenz und Quellenangaben zu Trainingsdaten                     |
| `PROVENANCE.json`                                                | Artefakt-Prüfsummen, Quellenangaben und dokumentierte Lücken                                    |

## Trainingsdaten und ODbL 1.0-Angebot

Der Trainingskorpus `v0.9.4-compact` kombiniert offene nationale Adressregister, OpenAddresses-Teilmengen, BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line (US Public Domain), Who's On First, Overture Maps, öffentliche japanische/koreanische/taiwanische Adress- und Unternehmensregister (`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`), chinesische Organisationseinheitsmuster (`coarse-placer-cn-units`), neu erstellte süd- und südostasiatische Registerextrakte (`rendered-pk-register`, `rendered-bd-register`, `rendered-vn-register`), `fragment-street-locality` über 35 Länder sowie OpenStreetMap-Extrakte. Vollständige Quellenangaben pro Quelle finden sich in [`LICENSE`](./LICENSE) und [`PROVENANCE.json`](./PROVENANCE.json).

- **OpenStreetMap-Quellenangabe**: © OpenStreetMap contributors, lizenziert unter der [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- **Angebot nach ODbL 1.0 section 4.6(a)**: Die aus OpenStreetMap abgeleiteten Trainingsextrakte sind in maschinenlesbarer Parquet-Form unter [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) veröffentlicht.

## Lizenz

Dieses Modell ist doppelt lizenziert unter **`AGPL-3.0-only OR LicenseRef-Commercial`**. Die YAML-Metadaten von Hugging Face akzeptieren nur eine einzelne primäre Lizenzkennung (`license: agpl-3.0`); die kommerzielle Lizenzoption von Nirrius LLC (d/b/a Sister Software) gilt wie in [`LICENSE`](./LICENSE) angegeben.

- Open-Source-Bedingungen: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Kommerzielle Bedingungen: https://mailwoman.post/license/terms/commercial-2027-01

Quellenangaben zu Trainingsdaten Dritter und ODbL-Verpflichtungen bleiben unter beiden Lizenzierungszweigen den jeweiligen Lizenzen unterworfen.

## Zitierung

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
