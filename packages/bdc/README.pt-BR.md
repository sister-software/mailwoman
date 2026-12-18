<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
