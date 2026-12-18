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
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman — Analisador neural de endereços (v12.6.0)

O Mailwoman é um analisador de endereços postais calibrado e aumentado por recuperação que roda no Node.js via `onnxruntime-node`, e em navegadores e Cloudflare Workers via o kernel Rust `wasm32-simd128` do Mailwoman (`neural-infer-simd.wasm`). A versão `v12.6.0` (`v9.4.0-bytestem-global-v094-s42`, semente 42, passo 80,000) é o modelo global unificado com stem byte-CNN multiescala treinado em escritas latina, cirílica, árabe e índica e em todos os sete corpora CJK (Japão, Coreia do Sul, Taiwan e China). Ela estende `v0.9.3-compact` com extratos reconstruídos de registros do Sul da Ásia (`rendered-pk-register` e `rendered-bd-register`), o novo `rendered-vn-register` e `fragment-street-locality` em 35 países, mantendo o canal de designador de rota de 2 dimensões (`route.rca1`), a supervisão de resultado com alvos suaves CC0 QRank, `street-type-lexicon-v4.json` e binários de âncora de códigos postais para `de-de`, `es-es` e `it-it`. É distribuída no npm como `@mailwoman/neural-weights-en-us@12.6.0` (o grafo de pesos globais base compartilhado pelas camadas regionais do Mailwoman).

- **Demonstração ao vivo no navegador (somente análise)**: https://huggingface.co/spaces/sister-software/mailwoman
- **Geocodificador completo e mapa**: https://earth.mailwoman.post
- **Documentação**: https://mailwoman.post/docs
- **Código-fonte**: https://github.com/sister-software/mailwoman
- **Pacotes npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman), [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **Licença**: `AGPL-3.0-only OR LicenseRef-Commercial` (consulte a seção [Licença](#licença) e [`LICENSE`](./LICENSE))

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

### Navegador (kernel Rust `wasm32-simd128`, carregando diretamente do Hugging Face)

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

O carregador lê `crf-transitions.json`, `semi-crf-transitions.json`, `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `street-type-lexicon-v4.json` e `locality-surface-lexicon-v7.json` ao lado de `model.onnx`.

## Detalhes do modelo

| Campo                 | Valor                                                                                                                                                                                                                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Versão de lançamento  | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                                                                                                                                 |
| Arquitetura           | Stem byte-CNN multiescala (janela 32, comprimento máximo 128) + codificador RoPE/RelPos de 8 camadas (`h=512`, `8H`, `ffn=1536`) + condicionamento SMEAR LoRA+FiLM de 10 famílias na camada 2 + canal de designador de rota de 2 dim (`route.rca1`)                                                |
| Cabeças de saída      | Cabeça BIO unificada de 49 rótulos, CRF de cadeia linear conjunto (`crf-transitions.json`, decodificador Viterbi padrão), cabeça de trechos semi-Markov (`semi-crf-transitions.json`, opcional), cabeça de 58 sistemas de endereço e cabeça de resultado de 6 classes supervisionada por CC0 QRank |
| Tokenizador           | Não necessário (`encoder: "byte-stem"` sobre janelas de unidades de código UTF-8)                                                                                                                                                                                                                  |
| Quantização           | ONNX int8 dinâmico, opset 17                                                                                                                                                                                                                                                                       |
| Tamanho Int8          | 22,989,408 bytes (21.9 MiB)                                                                                                                                                                                                                                                                        |
| Tamanho FP32          | 90,623,521 bytes (86.4 MiB)                                                                                                                                                                                                                                                                        |
| Int8 MD5              | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                                                                                                                                 |
| Int8 SHA-256          | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                                                                                                                                 |
| Corpus de treinamento | `v0.9.4-compact` (66,612,660 linhas em 203 fontes; 194 fontes e 247 países admitidos amostrados na época 0), 80,000 passos com lote 512, agenda cosseno, treinado do zero                                                                                                                          |
| Proveniência          | Execução `mwrun_88596073f409adcce86edc52`, proveniência `mwprov_f8578f98f7556153f456a6ee` (fp32 pai `mwprov_570fabbfa37f2bfec8148f63`), concessão `mtg_88553b5da439d4f8dc6c584a`                                                                                                                   |

## Conjunto de rótulos

O modelo emite 49 rótulos BIO (`O` mais `B-`/`I-` em 24 componentes):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Avaliação

Todas as medições abaixo avaliam a versão publicada `12.6.0` (int8) contra a versão publicada `12.2.0` (int8 byte-stem).

### Conjunto de confirmação de requisitos de lançamento v24 (20,464 linhas verificadas não vistas)

- Certificado Lean 4 `mw-verify-verdict` verificado (`outcome: pass`, 17 de 17 verificações aprovadas, 0 falhas, com 10 linhas de sobreposição conhecida excluídas)
- Análise exata com peso igual por país nos nove países-objetivo (8,623 linhas verificadas não vistas): **98.07%** (vs 98.07% em 12.2.0, −0.00 pp, IC Bonferroni de 95% [−0.39, +0.39], `pass`)
- Resultado de geocodificação (8,623 linhas verificadas não vistas): **85.95%** (vs 86.06% em 12.2.0, −0.11 pp, IC Bonferroni de 95% [−0.42, +0.19], `pass`)
- Análise exata geral em todas as 20,464 linhas de confirmação verificadas não vistas: **99.19%** (20,299 / 20,464 vs 99.22% / 20,304 em 12.2.0, 19 corrigidas e 24 quebradas)

| Verificação / País            | 12.2.0 → 12.6.0 | Linhas |
| ----------------------------- | --------------: | -----: |
| Estados Unidos (`country-US`) |   96.5% → 96.5% |  1,000 |
| Itália (`country-IT`)         |   98.5% → 98.6% |  1,000 |
| Índia (`country-IN`)          |   92.4% → 93.2% |    632 |
| Espanha (`country-ES`)        |   95.6% → 94.7% |  1,000 |
| França (`country-FR`)         |   99.9% → 99.9% |  1,000 |
| Alemanha (`country-DE`)       |   99.9% → 99.9% |  1,000 |
| GB / AU                       | 100.0% → 100.0% |  2,000 |
| Nova Zelândia (`country-NZ`)  |   99.8% → 99.8% |    991 |
| PO Box / CEDEX                | 99.90% → 99.90% |  4,000 |
| Venue + Unit                  | 99.60% → 99.49% |  1,762 |
| Country Token                 | 99.96% → 99.94% |  5,079 |
| Postal Unit                   | 99.90% → 100.0% |    956 |

### Bateria de promoção (`v9.0.0-base`) e baterias complementares

- Pisos aprovados: **18 de 18** (`fr.postcode` **99.9%** vs piso de 98.8%, `us.micro` **90.0%**, `us.postcode` **98.1%**, `us.locality` **91.0%**, `us.region` **93.4%**, `us.street` **79.4%**)
- Benchmark de endereços perturbados (`arena.perturb`, 403 linhas): **88.0%**
- Ruas francesas isoladas intactas (`fr.bare_street_intact`): **100.0%**
- Benchmark de lugares famosos ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 consultas): **743 / 760** (97.76%, +2 correções em `Eldgjá` e `Астана`, 0 regressões)
- Bateria pareada de regressão (`1,341` casos): **1,117 / 1,341** (`1,023 / 1,085` contabilizados e `94` acompanhados, saldo líquido de **+6** sobre `1,111 / 1,341` da `12.2.0`)
- Painéis-alvo pareados da Opção 2 (`PK`, `VN`, `BD`, `S8_street_no_hn`, `n = 1,958`): `<= 100 m` **53.06% → 55.06%** (`+70 / −31`), `<= 1 km` **74.16% → 77.17%** (`+98 / −39`; `PK` Tier A1 `+5.50 pp`, `S8_street_no_hn` `+4.29 pp`), `<= 5 km` **82.38% → 84.32%**

## Limitações conhecidas

- **Perdas de confirmação v24 relatadas em relação à 12.2.0 (todas dentro dos limites registrados)**: a análise exata de `country-ES` passa de 95.60% para 94.70% (puxada por `es-navarra` de 96.88% para 94.06% com 9 quebras e 0 correções; a geocodificação de `ES` subiu de 92.60% para 92.70%), a geocodificação sem dica de `IN` passa de 80.54% para 79.11% (−1.42 pp em 632 linhas, enquanto a análise exata com dica de `IN` subiu de 92.41% para 93.20%), `venue_unit` passa de 99.60% para 99.49% (3 corrigidas / 5 quebradas em 1,762 linhas) e `country_token` passa de 99.96% para 99.94% (0 corrigidas / 1 quebra em 5,079 linhas).
- **Nomes de ruas isolados e homógrafos cidade-região**: strings curtas sem contexto como `Unter den Linden` ou `Zurich, Switzerland` podem trocar rótulos `street`/`locality`/`region`.
- **Endereços em chinês, japonês e coreano**: a `12.6.0` analisa endereços nativos de JP, KR, TW e CN diretamente no grafo unificado `byte-stem` sem exigir `@mailwoman/neural-weights-cjk`.

## Arquivos

| Arquivo                                                          | Finalidade                                                                                    |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `model.onnx`                                                     | Classificador ONNX byte-stem com quantização dinâmica int8                                    |
| `model-card.json`                                                | Cartão legível por máquina (`labels`, `requires`, `address_systems`, `outcomes`, `files_md5`) |
| `crf-transitions.json`                                           | Matriz de transição CRF de cadeia linear para decodificação Viterbi                           |
| `semi-crf-transitions.json`                                      | Matriz de transição CRF semi-Markov para decodificação opt-in de trechos                      |
| `grammar-families.json`                                          | Tabela de famílias gramaticais para condicionamento SMEAR LoRA+FiLM                           |
| `anchor-lexicon-v1.json`                                         | Léxico soft-feed de âncoras do gazetteer                                                      |
| `country-surface-lexicon-v1.json`                                | Léxico soft-feed de formas superficiais de países                                             |
| `street-type-lexicon-v4.json`                                    | Léxico de evidências de tipos de logradouro                                                   |
| `locality-surface-lexicon-v7.json`                               | Léxico de evidências de formas superficiais de localidades                                    |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | Binários soft-feed de recuperação dos EUA                                                     |
| `LICENSE`                                                        | Aviso completo de licença dupla e atribuições dos dados de treinamento                        |
| `PROVENANCE.json`                                                | Resumos criptográficos de artefatos, entradas de atribuição e lacunas registradas             |

## Dados de treinamento e oferta ODbL 1.0

O corpus de treinamento `v0.9.4-compact` combina registros nacionais abertos de endereços, subconjuntos do OpenAddresses, BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line (domínio público dos EUA), Who's On First, Overture Maps, registros públicos de endereços e empresas do Japão, Coreia do Sul e Taiwan (`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`), padrões de unidades organizacionais chinesas (`coarse-placer-cn-units`), extratos reconstruídos de registros do Sul e Sudeste da Ásia (`rendered-pk-register`, `rendered-bd-register`, `rendered-vn-register`), `fragment-street-locality` em 35 países e extratos do OpenStreetMap. As atribuições completas por fonte constam em [`LICENSE`](./LICENSE) e [`PROVENANCE.json`](./PROVENANCE.json).

- **Atribuição do OpenStreetMap**: © OpenStreetMap contributors, licenciado sob a [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- **Oferta da ODbL 1.0 section 4.6(a)**: os extratos de treinamento derivados do OpenStreetMap são publicados em formato Parquet legível por máquina em [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract).

## Licença

Este modelo tem licença dupla sob **`AGPL-3.0-only OR LicenseRef-Commercial`**. Os metadados YAML do Hugging Face aceitam um único identificador de licença principal (`license: agpl-3.0`); a opção de licença comercial concedida pela Nirrius LLC (d/b/a Sister Software) aplica-se conforme declarado em [`LICENSE`](./LICENSE).

- Termos de código aberto: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Termos comerciais: https://mailwoman.post/license/terms/commercial-2027-01

As atribuições de dados de treinamento de terceiros e as obrigações da ODbL permanecem regidas por suas respectivas licenças em ambas as modalidades.

## Citação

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
