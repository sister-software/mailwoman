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

# Mailwoman — Analizador neuronal de direcciones (CJK: japonés, coreano y chino)

El miembro basado en caracteres de la familia de modelos Mailwoman: un grafo ONNX (`v0.0.3`, `v8-cjk-regs` paso 8,000), un vocabulario cerrado de 4,451 caracteres y una cabeza BIO de 49 etiquetas para direcciones japonesas, coreanas, taiwanesas y chinas. Se distribuye en npm como `@mailwoman/neural-weights-cjk` (sincronizado con `mailwoman@12.0.0`) y se ejecuta en Node.js mediante `@mailwoman/neural` (`onnxruntime-node`). Para inferencia en navegador que cubra escrituras latina, cirílica, árabe, índicas y CJK en un solo modelo, utilice el modelo global unificado con tallo de bytes (`sister-software/mailwoman-en-us` `model.mwn1`) junto con `WebNeuralWASMRunner`.

- **Demostración en vivo en navegador (solo análisis)**: https://huggingface.co/spaces/sister-software/mailwoman
- **Geocodificador completo y mapa**: https://earth.mailwoman.post
- **Documentación**: https://mailwoman.post/docs
- **Código fuente**: https://github.com/sister-software/mailwoman
- **Modelo complementario latino y global**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **Licencia**: `AGPL-3.0-only OR LicenseRef-Commercial` (véase [`LICENSE`](./LICENSE))

## Uso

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

No utiliza tokenizador SentencePiece: el codificador emite una unidad por punto de código Unicode con una ventana contextual de ±3 caracteres sobre `char-vocab.json`. Las entradas del grafo son `char_ids` (`int64`, `batch × sequence × 7`) y `attention_mask` (`int64`, `batch × sequence`), y la salida es `logits` (`batch × sequence × 49`).

## Detalles del modelo

| Campo               | Valor                                                                               |
| ------------------- | ----------------------------------------------------------------------------------- |
| Versión de ficha    | `0.0.3` (`v8-cjk-regs`, seed 42, paso 8,000, publicado en npm `12.0.0`)             |
| Arquitectura        | Codificador Transformer (`h=384`, 4L, 6H, `ffn=1536`), embedding de caracteres 64-d |
| Parámetros          | 7,551,857                                                                           |
| Vocabulario         | 4,451 caracteres (`<pad>` 0, `<unk>` 1, orden por punto de código)                  |
| Unidades máx.       | 96                                                                                  |
| Etiquetas de salida | 49 (1 `O` + 24 etiquetas BIO × 2), conjunto de etiquetas `stage3-cjk`               |
| Precisión           | fp32 (31,201,690 bytes / 29.8 MiB)                                                  |
| MD5 del modelo      | `a876d99a1ce90faf1b3be5ab17ada97b`                                                  |
| MD5 del vocabulario | `0fa613bcf93677f129e08f993bdf02c2`                                                  |
| Opset ONNX          | 18                                                                                  |

El conjunto de etiquetas amplía las etiquetas latinas `stage3` con los niveles japoneses (`prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`) y la escala organizativa china (`locality_unit`).

## Entrenamiento y evaluación

Entrenado desde cero (`v8-cjk-regs`, seed 42, 8,000 pasos, batch 256, bf16, cosine) con 2,000,000 filas japonesas generadas a partir de direcciones de Overture Maps en cinco registros (formato postal, chōme con cifras arábigas, número compacto plegado, forma con designador y lectura kana del municipio), 2,000,000 filas coreanas del registro nacional de direcciones viales (주소DB) en siete registros (oficial, con nombre de edificio, sin 동, código postal al inicio, región abreviada, sin espacios y formato por número de parcela), 2,000,000 filas taiwanesas de direcciones de Overture Maps en cinco registros (oficial, sin 村里, con espacios, sin 縣市 y con unidad de planta), 1,666,000 direcciones comerciales tipadas procedentes de tres registros gubernamentales (permisos coreanos, empresas taiwanesas y números corporativos japoneses) alineadas con cada registro antes del entrenamiento, y 126 filas chinas de unidades organizativas. Las direcciones coreanas y taiwanesas reutilizan las etiquetas BIO existentes: 시/도 y 縣市 se asignan a `region`, 시군구 y 鄉鎮市區 a `subregion`, 읍면동/리 y 村里 a `dependent_locality`, los nombres de vías o calles a `street`, los números de edificio o casa a `house_number` y las plantas o subnúmeros a `unit`.

| Panel de evaluación                                                                                      |                     Resultado |
| -------------------------------------------------------------------------------------------------------- | ----------------------------: |
| Panel japonés (20,000 filas, 82 municipios reservados): aceptabilidad en registro nativo a 15 km         |                        0.9954 |
| Coincidencia exacta de span por etiqueta en japonés: prefecture / municipality / district / house_number | 1.000 / 0.997 / 0.989 / 0.990 |
| Panel coreano (20,000 filas, 26 시군구 reservados): region / subregion / dependent_locality exacto       |         1.000 / 0.998 / 0.998 |
| Panel coreano: street / house_number / postcode exacto                                                   |         0.999 / 1.000 / 1.000 |
| Panel taiwanés (20,000 filas, 28 鄉鎮市區 reservados): region / subregion / street / house_number        | 1.000 / 1.000 / 0.999 / 0.999 |
| Panel del registro corporativo japonés (3,193 filas tipadas): district / building_name / house_number    |         0.983 / 0.988 / 0.984 |
| Panel del registro de permisos coreano (3,522 filas tipadas): dependent_locality / house_number / venue  |         0.999 / 0.999 / 0.973 |
| Panel chino (14 filas): coincidencia exacta de span para `locality_unit`                                 |                         13/14 |

El subconjunto chino es una superposición limitada por disponibilidad de datos (126 filas etiquetadas en total). Esta cifra se informa como lectura observada y no como una afirmación general de referencia. Los registros de evaluación se encuentran en el repositorio en `docs/records/evals/`.

## Archivos

| Archivo           | Propósito                                                            |
| ----------------- | -------------------------------------------------------------------- |
| `model.onnx`      | Grafo clasificador detrás de `char_ids` y `attention_mask`           |
| `char-vocab.json` | Vocabulario cerrado de 4,451 caracteres                              |
| `model-card.json` | Ficha legible por máquina que lee el entorno de ejecución            |
| `LICENSE`         | Aviso completo de licencia dual                                      |
| `PROVENANCE.json` | Resúmenes criptográficos de artefactos y atribución de entrenamiento |

## Atribución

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

## Licencia

Este modelo tiene licencia dual bajo **`AGPL-3.0-only OR LicenseRef-Commercial`**. Los metadatos YAML de Hugging Face aceptan un único identificador de licencia principal (`license: agpl-3.0`); la opción de licencia comercial otorgada por Nirrius LLC (d/b/a Sister Software) se aplica según lo establecido en [`LICENSE`](./LICENSE).

- Condiciones de código abierto: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Condiciones comerciales: https://mailwoman.post/license/terms/commercial-2027-01
