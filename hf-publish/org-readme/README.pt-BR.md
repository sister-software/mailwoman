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
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
