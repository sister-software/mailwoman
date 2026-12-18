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

# @mailwoman/corpus

Constrói conjuntos de dados de rotulagem de sequências BIO alinhados por caractere para treinar analisadores de endereços postais. Este pacote unifica adaptadores de endereços por país, geradores sintéticos de estresse, verificações de políticas de licença e um registro global de fontes de endereços em um único pipeline.

## Instalação

```sh
npm install @mailwoman/corpus
```

## Início rápido

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

Execute coletas e receitas sintéticas usando a CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## Famílias de fontes suportadas

| Fonte               | Papel                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| Registros nacionais | Conjuntos de dados governamentais oficiais de endereços como França BAN, Austrália G-NAF e Coreia Juso.   |
| OpenAddresses       | Catálogos governamentais abertos de pontos de endereço em dezenas de jurisdições.                         |
| US NAD              | Registros da US National Address Database.                                                                |
| libpostal           | Dicionários multilíngues de logradouros, localidades e componentes postais.                               |
| Overture Maps       | Extrações globais do tema de endereços.                                                                   |
| Receitas sintéticas | Linhas de treinamento geradas para estresse de fronteiras, variações de ordem e de maiúsculas/minúsculas. |
| OpenStreetMap       | Extrações ODbL opcionais excluídas automaticamente sob políticas livres de compartilhamento igual.        |

## Principais recursos

- **Alinhamento BIO por deslocamento de caracteres (`alignRow`):** Alinha intervalos de componentes diretamente nas strings de endereço brutas em vez de cópias normalizadas, colocando em quarentena linhas que falham no alinhamento em vez de emitir rótulos ruidosos.
- **Proveniência e papéis das fontes:** Marca cada linha com `SourceProvenance` (`source`, `source_id`, `corpus_version`, `license`) e um `AddressRole` explícito (imóvel, correspondência, instalação, consultório ou sede registrada).
- **Aplicação de políticas de licença:** Avalia expressões de licença SPDX registradas em tempo de compilação para que `--license-policy share-alike-free` bloqueie licenças share-alike ou ambíguas antes que as linhas entrem nas divisões de treinamento.
- **Registro global de fontes de endereços (`@mailwoman/corpus/source-register`):** Acompanha 250 jurisdições ISO e centenas de fontes candidatas de endereços com verificações auditáveis via `ingestEligibilityProblems()`.
- **Ingestão de estruturas públicas:** Fornece listas oficiais de instalações e agências postais para `mailwoman gazetteer build structures`.

## Pacotes relacionados

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) carrega e executa modelos treinados de análise de endereços.
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer) constrói bancos de dados administrativos, de códigos postais e de POI.
- [`mailwoman`](https://www.npmjs.com/package/mailwoman) fornece a CLI completa e a biblioteca de análise.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
