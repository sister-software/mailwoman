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

# @mailwoman/bdc

Consulte registros de disponibilidade da FCC Broadband Data Collection (BDC) por bloco censitário ou célula H3, inspecione faixas de velocidade dos provedores e combine registros de declaração com evidências físicas de infraestrutura de telecomunicações.

## Instalação

```sh
npm install @mailwoman/bdc
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

```ts
import { BroadbandTechnologyCode, filingLandscape, pluckBroadbandTechnologyCategoryFromCode } from "@mailwoman/bdc"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/bdc.db", { readOnly: true })

const landscape = await filingLandscape(db, {
	geoids: ["360470504012000"],
})

console.log(landscape.vintage, landscape.surveyed_block_count, landscape.filings)
console.log(pluckBroadbandTechnologyCategoryFromCode(BroadbandTechnologyCode.OpticalCarrierFiber)) // "FIBER"
```

## Recursos

- **Resumo de declarações por bloco (`filingLandscape`, `geoidCellResolver`):** Resume contagens distintas de blocos por provedor segundo o código de tecnologia e a faixa de velocidade de download (`under-25`, `25-100`, `100-1000`, `gigabit`), mantendo blocos levantados distintos de áreas não levantadas.
- **Evidências de declarações de banda larga (`plausibilityCheck`, `nearestInfrastructure`):** Combina resumos de declarações BDC com os k POIs mais próximos de infraestrutura de telecomunicações (`telecom_exchange`, `telecom_cabinet`, `data_center`, `tower_comms`) e retorna uma abstenção quando não há dados de levantamento disponíveis.
- **Integração com dossier (`bdcLayerReadings`, `bdcTechnologyLayer`):** Converte declarações de cabo e fibra em nível de bloco em leituras de camada datadas para [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier).
- **Tecnologias FCC tipadas:** Exporta `BroadbandTechnologyCode`, `BroadbandTechnologyCategory` e auxiliares de consulta de categoria abrangendo códigos de DSL, cabo, fibra, acesso sem fio fixo e satélite.
- **SDK de construção de banco de dados (`@mailwoman/bdc/sdk/*`):** Baixa, analisa e ingere arquivos CSV de disponibilidade da FCC em uma camada SQLite selada `bdc.db` indexada por GEOIDs de bloco censitário de 15 dígitos e células H3.

## Fronteira com a CostQuest Fabric

A FCC BDC Fabric (que mapeia valores `location_id` de Broadband Serviceable Location para pontos de telhado e lotes) é licenciada pela CostQuest Associates. Este pacote nunca ingere, distribui ou deriva dados da Fabric. Cada `location_id` armazenado permanece como uma chave de junção opaca que usuários licenciados da Fabric podem combinar com sua própria cópia, enquanto toda a indexação espacial integrada opera em granularidade de bloco censitário e célula H3.

## Atribuição de dados

Os registros públicos de disponibilidade da FCC Broadband Data Collection são obras do Governo dos Estados Unidos (Federal Communications Commission).

## Licença

Duplamente licenciado sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
