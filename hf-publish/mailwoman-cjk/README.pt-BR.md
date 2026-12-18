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

# Mailwoman — Analisador neural de endereços (CJK: japonês, coreano e chinês)

O membro baseado em caracteres da família de modelos Mailwoman: um grafo ONNX (`v0.0.3`, `v8-cjk-regs` passo 8,000), um vocabulário fixo de 4,451 caracteres e uma cabeça BIO de 49 rótulos para endereços japoneses, coreanos, taiwaneses e chineses. É publicado no npm como `@mailwoman/neural-weights-cjk` (sincronizado com `mailwoman@12.0.0`) e executado no Node.js via `@mailwoman/neural` (`onnxruntime-node`). Para inferência no navegador abrangendo escritas latina, cirílica, árabe, índicas e CJK em um único modelo, utilize o modelo global unificado com stem de bytes (`sister-software/mailwoman-en-us` `model.mwn1`) com `WebNeuralWASMRunner`.

- **Demonstração ao vivo no navegador (somente análise)**: https://huggingface.co/spaces/sister-software/mailwoman
- **Geocodificador completo e mapa**: https://earth.mailwoman.post
- **Documentação**: https://mailwoman.post/docs
- **Código-fonte**: https://github.com/sister-software/mailwoman
- **Modelo complementar latino e global**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **Licença**: `AGPL-3.0-only OR LicenseRef-Commercial` (veja [`LICENSE`](./LICENSE))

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

Não há tokenizador SentencePiece: o codificador emite uma unidade por ponto de código Unicode com uma janela contextual de ±3 caracteres sobre `char-vocab.json`. As entradas do grafo são `char_ids` (`int64`, `batch × sequence × 7`) e `attention_mask` (`int64`, `batch × sequence`), e a saída é `logits` (`batch × sequence × 49`).

## Detalhes do modelo

| Campo              | Valor                                                                               |
| ------------------ | ----------------------------------------------------------------------------------- |
| Versão do card     | `0.0.3` (`v8-cjk-regs`, seed 42, passo 8,000, publicado no npm `12.0.0`)            |
| Arquitetura        | Codificador Transformer (`h=384`, 4L, 6H, `ffn=1536`), embedding de caracteres 64-d |
| Parâmetros         | 7,551,857                                                                           |
| Vocabulário        | 4,451 caracteres (`<pad>` 0, `<unk>` 1, ordem por ponto de código)                  |
| Unidades máx.      | 96                                                                                  |
| Rótulos de saída   | 49 (1 `O` + 24 rótulos BIO × 2), conjunto de rótulos `stage3-cjk`                   |
| Precisão           | fp32 (31,201,690 bytes / 29.8 MiB)                                                  |
| MD5 do modelo      | `a876d99a1ce90faf1b3be5ab17ada97b`                                                  |
| MD5 do vocabulário | `0fa613bcf93677f129e08f993bdf02c2`                                                  |
| Opset ONNX         | 18                                                                                  |

O conjunto de rótulos estende os rótulos latinos `stage3` com os níveis japoneses (`prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`) e a hierarquia organizacional chinesa (`locality_unit`).

## Treinamento e avaliação

Treinado do zero (`v8-cjk-regs`, seed 42, 8,000 passos, batch 256, bf16, cosine) em 2,000,000 linhas japonesas renderizadas a partir de endereços do Overture Maps em cinco registros (formato postal, chōme em algarismos arábicos, número compacto dobrado, forma com designador e leitura kana do município), 2,000,000 linhas coreanas do cadastro nacional de endereços por nome de via (주소DB) em sete registros (oficial, com nome de edifício, sem 동, código postal no início, região abreviada, sem espaços e formato de número de lote), 2,000,000 linhas taiwanesas de endereços do Overture Maps em cinco registros (oficial, sem 村里, com espaços, sem 縣市 e com unidade de andar), 1,666,000 endereços comerciais tipados de três cadastros governamentais (licenças coreanas, empresas taiwanesas e números corporativos japoneses) alinhados a cada cadastro antes do treinamento, e 126 linhas chinesas de unidades organizacionais. Endereços coreanos e taiwaneses reutilizam os rótulos BIO existentes: 시/도 e 縣市 mapeiam para `region`, 시군구 e 鄉鎮市區 para `subregion`, 읍면동/리 e 村里 para `dependent_locality`, nomes de estradas ou ruas para `street`, números de edifícios ou casas para `house_number` e andares ou subnúmeros para `unit`.

| Painel de avaliação                                                                                      |                     Resultado |
| -------------------------------------------------------------------------------------------------------- | ----------------------------: |
| Painel japonês (20,000 linhas, 82 municípios reservados): aceitabilidade em registro nativo a 15 km      |                        0.9954 |
| Correspondência exata de span por rótulo (japonês): prefecture / municipality / district / house_number  | 1.000 / 0.997 / 0.989 / 0.990 |
| Painel coreano (20,000 linhas, 26 시군구 reservados): region / subregion / dependent_locality exato      |         1.000 / 0.998 / 0.998 |
| Painel coreano: street / house_number / postcode exato                                                   |         0.999 / 1.000 / 1.000 |
| Painel taiwanês (20,000 linhas, 28 鄉鎮市區 reservados): region / subregion / street / house_number      | 1.000 / 1.000 / 0.999 / 0.999 |
| Painel do cadastro corporativo japonês (3,193 linhas tipadas): district / building_name / house_number   |         0.983 / 0.988 / 0.984 |
| Painel do cadastro de licenças coreano (3,522 linhas tipadas): dependent_locality / house_number / venue |         0.999 / 0.999 / 0.973 |
| Painel chinês (14 linhas): correspondência exata de span para `locality_unit`                            |                         13/14 |

O subconjunto chinês é uma camada limitada pela oferta de dados (126 linhas rotuladas no total). Esse número é reportado como leitura observada, e não como uma afirmação geral de benchmark. Os registros de avaliação ficam no repositório em `docs/records/evals/`.

## Arquivos

| Arquivo           | Finalidade                                                    |
| ----------------- | ------------------------------------------------------------- |
| `model.onnx`      | Grafo classificador por trás de `char_ids` e `attention_mask` |
| `char-vocab.json` | Vocabulário fixo de 4,451 caracteres                          |
| `model-card.json` | Card legível por máquina lido pelo runtime                    |
| `LICENSE`         | Aviso completo de licença dupla                               |
| `PROVENANCE.json` | Digests de artefatos e atribuição de treinamento registrada   |

## Atribuição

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

## Licença

Este modelo possui licença dupla sob **`AGPL-3.0-only OR LicenseRef-Commercial`**. Os metadados YAML do Hugging Face aceitam um único identificador de licença principal (`license: agpl-3.0`); a opção de licença comercial concedida pela Nirrius LLC (d/b/a Sister Software) aplica-se conforme declarado em [`LICENSE`](./LICENSE).

- Termos de código aberto: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Termos comerciais: https://mailwoman.post/license/terms/commercial-2027-01
