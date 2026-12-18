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
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman — Analizador neuronal de direcciones (v12.6.0)

Mailwoman es un analizador de direcciones postales calibrado y aumentado por recuperación que se ejecuta en Node.js mediante `onnxruntime-node`, y en navegadores y Cloudflare Workers mediante el núcleo Rust `wasm32-simd128` de Mailwoman (`neural-infer-simd.wasm`). La versión `v12.6.0` (`v9.4.0-bytestem-global-v094-s42`, semilla 42, paso 80,000) es el modelo global unificado con tallo byte-CNN multiescala entrenado en escrituras latina, cirílica, árabe e índica y en los siete corpus CJK (Japón, Corea del Sur, Taiwán y China). Amplía `v0.9.3-compact` con extractos reconstruidos de registros de Asia Meridional (`rendered-pk-register` y `rendered-bd-register`), el nuevo `rendered-vn-register` y `fragment-street-locality` en 35 países, conservando el canal de designador de ruta de 2 dimensiones (`route.rca1`), la supervisión de resultados con objetivos suaves CC0 QRank, `street-type-lexicon-v4.json` y los binarios de anclaje de códigos postales para `de-de`, `es-es` e `it-it`. Se publica en npm como `@mailwoman/neural-weights-en-us@12.6.0` (el grafo de pesos globales base compartido por las capas regionales de Mailwoman).

- **Demo en vivo en el navegador (solo análisis)**: https://huggingface.co/spaces/sister-software/mailwoman
- **Geocodificador completo y mapa**: https://earth.mailwoman.post
- **Documentación**: https://mailwoman.post/docs
- **Código fuente**: https://github.com/sister-software/mailwoman
- **Paquetes npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman), [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **Licencia**: `AGPL-3.0-only OR LicenseRef-Commercial` (consulte la sección [Licencia](#licencia) y [`LICENSE`](./LICENSE))

## Uso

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

### Navegador (núcleo Rust `wasm32-simd128`, cargando directamente desde Hugging Face)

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

El cargador lee `crf-transitions.json`, `semi-crf-transitions.json`, `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `street-type-lexicon-v4.json` y `locality-surface-lexicon-v7.json` junto a `model.onnx`.

## Detalles del modelo

| Campo                   | Valor                                                                                                                                                                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Versión de lanzamiento  | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                                                                                                                             |
| Arquitectura            | Tallo byte-CNN multiescala (ventana 32, longitud máxima 128) + codificador RoPE/RelPos de 8 capas (`h=512`, `8H`, `ffn=1536`) + condicionamiento SMEAR LoRA+FiLM de 10 familias en capa 2 + canal de designador de ruta de 2 dim (`route.rca1`)                                                |
| Cabezas de salida       | Cabeza BIO unificada de 49 etiquetas, CRF lineal conjunto (`crf-transitions.json`, decodificador Viterbi por defecto), cabeza de tramos semi-Markov (`semi-crf-transitions.json`, opcional), cabeza de 58 sistemas de direcciones y cabeza de resultados de 6 clases supervisada con CC0 QRank |
| Tokenizador             | No requerido (`encoder: "byte-stem"` sobre ventanas de unidades de código UTF-8)                                                                                                                                                                                                               |
| Cuantización            | ONNX int8 dinámico, opset 17                                                                                                                                                                                                                                                                   |
| Tamaño Int8             | 22,989,408 bytes (21.9 MiB)                                                                                                                                                                                                                                                                    |
| Tamaño FP32             | 90,623,521 bytes (86.4 MiB)                                                                                                                                                                                                                                                                    |
| Int8 MD5                | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                                                                                                                             |
| Int8 SHA-256            | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                                                                                                                             |
| Corpus de entrenamiento | `v0.9.4-compact` (66,612,660 filas de 203 fuentes; 194 fuentes y 247 países admitidos muestreados en la época 0), 80,000 pasos con lote 512, programación coseno, entrenado desde cero                                                                                                         |
| Procedencia             | Ejecución `mwrun_88596073f409adcce86edc52`, procedencia `mwprov_f8578f98f7556153f456a6ee` (fp32 padre `mwprov_570fabbfa37f2bfec8148f63`), concesión `mtg_88553b5da439d4f8dc6c584a`                                                                                                             |

## Conjunto de etiquetas

El modelo emite 49 etiquetas BIO (`O` más `B-`/`I-` en 24 componentes):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Evaluación

Todas las mediciones siguientes evalúan la versión publicada `12.6.0` (int8) frente a la versión publicada `12.2.0` (int8 byte-stem).

### Conjunto de confirmación de requisitos de lanzamiento v24 (20,464 filas verificadas no vistas)

- Certificado Lean 4 `mw-verify-verdict` verificado (`outcome: pass`, 17 de 17 comprobaciones aprobadas, 0 fallidas, con 10 filas de solapamiento conocido excluidas)
- Análisis exacto equitativo por país en los nueve países objetivo (8,623 filas verificadas no vistas): **98.07%** (frente a 98.07% en 12.2.0, −0.00 pp, IC Bonferroni del 95% [−0.39, +0.39], `pass`)
- Resultado de geocodificación (8,623 filas verificadas no vistas): **85.95%** (frente a 86.06% en 12.2.0, −0.11 pp, IC Bonferroni del 95% [−0.42, +0.19], `pass`)
- Análisis exacto global en las 20,464 filas de confirmación verificadas no vistas: **99.19%** (20,299 / 20,464 frente a 99.22% / 20,304 en 12.2.0, 19 corregidas y 24 empeoradas)

| Comprobación / País           | 12.2.0 → 12.6.0 | Filas |
| ----------------------------- | --------------: | ----: |
| Estados Unidos (`country-US`) |   96.5% → 96.5% | 1,000 |
| Italia (`country-IT`)         |   98.5% → 98.6% | 1,000 |
| India (`country-IN`)          |   92.4% → 93.2% |   632 |
| España (`country-ES`)         |   95.6% → 94.7% | 1,000 |
| Francia (`country-FR`)        |   99.9% → 99.9% | 1,000 |
| Alemania (`country-DE`)       |   99.9% → 99.9% | 1,000 |
| GB / AU                       | 100.0% → 100.0% | 2,000 |
| Nueva Zelanda (`country-NZ`)  |   99.8% → 99.8% |   991 |
| PO Box / CEDEX                | 99.90% → 99.90% | 4,000 |
| Venue + Unit                  | 99.60% → 99.49% | 1,762 |
| Country Token                 | 99.96% → 99.94% | 5,079 |
| Postal Unit                   | 99.90% → 100.0% |   956 |

### Batería de promoción (`v9.0.0-base`) y baterías complementarias

- Umbrales mínimos superados: **18 de 18** (`fr.postcode` **99.9%** frente a umbral de 98.8%, `us.micro` **90.0%**, `us.postcode` **98.1%**, `us.locality` **91.0%**, `us.region` **93.4%**, `us.street` **79.4%**)
- Referencia de direcciones perturbadas y desordenadas (`arena.perturb`, 403 filas): **88.0%**
- Calles francesas aisladas intactas (`fr.bare_street_intact`): **100.0%**
- Referencia de lugares famosos ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 consultas): **743 / 760** (97.76%, +2 correcciones en `Eldgjá` y `Астана`, 0 regresiones)
- Prueba emparejada de regresión (`1,341` casos): **1,117 / 1,341** (`1,023 / 1,085` contabilizados y `94` en seguimiento, neto **+6** respecto a `1,111 / 1,341` de `12.2.0`)
- Paneles objetivo emparejados de la Opción 2 (`PK`, `VN`, `BD`, `S8_street_no_hn`, `n = 1,958`): `<= 100 m` **53.06% → 55.06%** (`+70 / −31`), `<= 1 km` **74.16% → 77.17%** (`+98 / −39`; `PK` Tier A1 `+5.50 pp`, `S8_street_no_hn` `+4.29 pp`), `<= 5 km` **82.38% → 84.32%**

## Limitaciones conocidas

- **Pérdidas de confirmación v24 reportadas frente a 12.2.0 (todas dentro de los umbrales registrados)**: el análisis exacto de `country-ES` pasa de 95.60% a 94.70% (encabezado por `es-navarra` de 96.88% a 94.06% con 9 fallos y 0 correcciones; la geocodificación de `ES` subió de 92.60% a 92.70%), la geocodificación sin pista de `IN` pasa de 80.54% a 79.11% (−1.42 pp en 632 filas, mientras que el análisis exacto con pista de `IN` subió de 92.41% a 93.20%), `venue_unit` pasa de 99.60% a 99.49% (3 corregidas / 5 empeoradas en 1,762 filas) y `country_token` pasa de 99.96% a 99.94% (0 corregidas / 1 fallo en 5,079 filas).
- **Nombres de calles aislados y homógrafos ciudad-región**: las cadenas cortas sin contexto como `Unter den Linden` o `Zurich, Switzerland` pueden intercambiar etiquetas `street`/`locality`/`region`.
- **Direcciones en chino, japonés y coreano**: `12.6.0` analiza direcciones nativas de JP, KR, TW y CN directamente en el grafo unificado `byte-stem` sin requerir `@mailwoman/neural-weights-cjk`.

## Archivos

| Archivo                                                          | Propósito                                                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `model.onnx`                                                     | Clasificador ONNX byte-stem con cuantización dinámica int8                                   |
| `model-card.json`                                                | Ficha legible por máquina (`labels`, `requires`, `address_systems`, `outcomes`, `files_md5`) |
| `crf-transitions.json`                                           | Matriz de transición CRF de cadena lineal para decodificación Viterbi                        |
| `semi-crf-transitions.json`                                      | Matriz de transición CRF semi-Markov para decodificación opcional por tramos                 |
| `grammar-families.json`                                          | Tabla de familias gramaticales para condicionamiento SMEAR LoRA+FiLM                         |
| `anchor-lexicon-v1.json`                                         | Léxico de alimentación suave de anclajes del nomenclátor                                     |
| `country-surface-lexicon-v1.json`                                | Léxico de alimentación suave de formas superficiales de países                               |
| `street-type-lexicon-v4.json`                                    | Léxico de evidencia de tipos de vía                                                          |
| `locality-surface-lexicon-v7.json`                               | Léxico de evidencia de formas superficiales de localidades                                   |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | Binarios de alimentación suave de recuperación de EE. UU.                                    |
| `LICENSE`                                                        | Aviso completo de doble licencia y atribuciones de datos de entrenamiento                    |
| `PROVENANCE.json`                                                | Resúmenes criptográficos de artefactos, entradas de atribución y brechas registradas         |

## Datos de entrenamiento y oferta ODbL 1.0

El corpus de entrenamiento `v0.9.4-compact` combina registros nacionales abiertos de direcciones, subconjuntos de OpenAddresses, BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line (dominio público de EE. UU.), Who's On First, Overture Maps, registros públicos de direcciones y empresas de Japón, Corea del Sur y Taiwán (`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`), patrones de unidades organizativas chinas (`coarse-placer-cn-units`), extractos reconstruidos de registros de Asia Meridional y Sudoriental (`rendered-pk-register`, `rendered-bd-register`, `rendered-vn-register`), `fragment-street-locality` en 35 países y extractos de OpenStreetMap. Las atribuciones completas por fuente figuran en [`LICENSE`](./LICENSE) y [`PROVENANCE.json`](./PROVENANCE.json).

- **Atribución de OpenStreetMap**: © OpenStreetMap contributors, bajo la licencia [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- **Oferta de ODbL 1.0 section 4.6(a)**: los extractos de entrenamiento derivados de OpenStreetMap se publican en formato Parquet legible por máquina en [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract).

## Licencia

Este modelo tiene doble licencia bajo **`AGPL-3.0-only OR LicenseRef-Commercial`**. Los metadatos YAML de Hugging Face admiten un único identificador de licencia principal (`license: agpl-3.0`); la opción de licencia comercial otorgada por Nirrius LLC (d/b/a Sister Software) aplica según se establece en [`LICENSE`](./LICENSE).

- Términos de código abierto: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Términos comerciales: https://mailwoman.post/license/terms/commercial-2027-01

Las atribuciones de datos de entrenamiento de terceros y las obligaciones de ODbL siguen rigiéndose por sus respectivas licencias en ambas modalidades.

## Citación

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
