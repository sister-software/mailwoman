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

# Sister Software

Sister Software desarrolla [**Mailwoman**](https://github.com/sister-software/mailwoman), un analizador neuronal de direcciones postales calibrado y aumentado por recuperación y un geocodificador de datos abiertos que se ejecuta localmente en Node.js y directamente en navegadores mediante ONNX Runtime Web.

- **Mapa interactivo y geocodificador completo**: [earth.mailwoman.post](https://earth.mailwoman.post)
- **Demo de análisis en el navegador en Hugging Face**: [sister-software/mailwoman](https://huggingface.co/spaces/sister-software/mailwoman)
- **Documentación**: [mailwoman.post/docs](https://mailwoman.post/docs)
- **Código fuente**: [github.com/sister-software/mailwoman](https://github.com/sister-software/mailwoman)
- **npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman)

## Modelos

| Repositorio                                                                                 | Versión                 | Arquitectura                                                          | Alcance                                                           |
| ------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) | `v12.0.0`               | Byte-CNN stem + 8 capas RoPE/RelPos + CRF (21.9 MiB int8 ONNX)        | Direcciones postales globales y en alfabeto latino en 143+ países |
| [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)     | `v0.0.3` (npm `12.0.0`) | Transformer de ventana de caracteres (29.8 MiB fp32 ONNX, 4,451 car.) | Direcciones japonesas, coreanas, taiwanesas y chinas              |

Ambos modelos cuentan con doble licencia bajo **`AGPL-3.0-only OR LicenseRef-Commercial`**. Nirrius LLC (d/b/a Sister Software) otorga licencias comerciales en [mailwoman.post/license/terms/commercial-2027-01](https://mailwoman.post/license/terms/commercial-2027-01).

## Conjuntos de datos abiertos y ofertas de ODbL 1.0 Section 4.6

| Conjunto de datos                                                                                                                  | Licencia    | Descripción                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| [`sister-software/mailwoman-overture-divisions`](https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions)     | `ODbL-1.0`  | Parte independiente de Overture Divisions del nomenclátor de candidatos de Mailwoman (ODbL 1.0 section 4.6 offer)         |
| [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) | `ODbL-1.0`  | Extractos de entrenamiento en Parquet derivados de OpenStreetMap (ODbL 1.0 section 4.6(a) offer)                          |
| [`sister-software/mailwoman-osm-ni-postcode-fold`](https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold) | `ODbL-1.0`  | Filas de códigos postales unitarios BT de Irlanda del Norte del nomenclátor de candidatos (ODbL 1.0 section 4.6(a) offer) |
| [`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)               | `CC0-1.0`   | Conjunto de evaluación multilingüe de 760 consultas sobre capitales, monumentos y accidentes naturales de Wikidata        |
| [`sister-software/mailwoman-wof-gazetteer`](https://huggingface.co/datasets/sister-software/mailwoman-wof-gazetteer)               | `CC-BY-4.0` | Nomenclátor administrativo histórico de Who's On First de 7 países y binarios FST por configuración regional              |
