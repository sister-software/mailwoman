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
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Sister Software

A Sister Software desenvolve o [**Mailwoman**](https://github.com/sister-software/mailwoman), um analisador neural de endereços postais calibrado e aumentado por recuperação e um geocodificador de dados abertos que roda localmente no Node.js e diretamente em navegadores via ONNX Runtime Web.

- **Mapa interativo e geocodificador completo**: [earth.mailwoman.post](https://earth.mailwoman.post)
- **Demonstração de análise no navegador no Hugging Face**: [sister-software/mailwoman](https://huggingface.co/spaces/sister-software/mailwoman)
- **Documentação**: [mailwoman.post/docs](https://mailwoman.post/docs)
- **Código-fonte**: [github.com/sister-software/mailwoman](https://github.com/sister-software/mailwoman)
- **npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman)

## Modelos

| Repositório                                                                                 | Versão                  | Arquitetura                                                             | Escopo                                                       |
| ------------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) | `v12.0.0`               | Byte-CNN stem + 8 camadas RoPE/RelPos + CRF (21.9 MiB int8 ONNX)        | Endereços postais globais e em escrita latina em 143+ países |
| [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)     | `v0.0.3` (npm `12.0.0`) | Transformer de janela de caracteres (29.8 MiB fp32 ONNX, 4,451 caract.) | Endereços japoneses, coreanos, taiwaneses e chineses         |

Ambos os modelos possuem licença dupla sob **`AGPL-3.0-only OR LicenseRef-Commercial`**. As licenças comerciais são concedidas pela Nirrius LLC (d/b/a Sister Software) em [mailwoman.post/license/terms/commercial-2027-01](https://mailwoman.post/license/terms/commercial-2027-01).

## Conjuntos de dados abertos e ofertas da ODbL 1.0 Section 4.6

| Conjunto de dados                                                                                                                  | Licença     | Descrição                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [`sister-software/mailwoman-overture-divisions`](https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions)     | `ODbL-1.0`  | Parte independente de Overture Divisions do gazetteer de candidatos do Mailwoman (ODbL 1.0 section 4.6 offer)                  |
| [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) | `ODbL-1.0`  | Extratos de treinamento em Parquet derivados do OpenStreetMap (ODbL 1.0 section 4.6(a) offer)                                  |
| [`sister-software/mailwoman-osm-ni-postcode-fold`](https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold) | `ODbL-1.0`  | Linhas de códigos postais unitários BT da Irlanda do Norte do gazetteer de candidatos (ODbL 1.0 section 4.6(a) offer)          |
| [`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)               | `CC0-1.0`   | Conjunto de avaliação multilíngue de 760 consultas de capitais mundiais, monumentos e acidentes naturais derivados do Wikidata |
| [`sister-software/mailwoman-wof-gazetteer`](https://huggingface.co/datasets/sister-software/mailwoman-wof-gazetteer)               | `CC-BY-4.0` | Gazetteer administrativo histórico do Who's On First de 7 países e binários FST por localidade                                 |
