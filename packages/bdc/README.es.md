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

# @mailwoman/bdc

Consulte declaraciones de disponibilidad de la FCC Broadband Data Collection (BDC) por bloque censal o celda H3, inspeccione niveles de velocidad de los proveedores y combine registros de declaración con evidencia física de infraestructura de telecomunicaciones.

## Instalación

```sh
npm install @mailwoman/bdc
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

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

## Capacidades

- **Resumen de declaraciones por bloque (`filingLandscape`, `geoidCellResolver`):** Resume el número de bloques con proveedores distintos por código de tecnología y tramo de velocidad de descarga (`under-25`, `25-100`, `100-1000`, `gigabit`), manteniendo diferenciados los bloques relevados de las áreas no relevadas.
- **Evidencia de declaraciones de banda ancha (`plausibilityCheck`, `nearestInfrastructure`):** Combina los resúmenes de declaraciones BDC con los k POI más cercanos de infraestructura de telecomunicaciones (`telecom_exchange`, `telecom_cabinet`, `data_center`, `tower_comms`) y devuelve una abstención cuando no hay datos de relevamiento disponibles.
- **Integración con dossier (`bdcLayerReadings`, `bdcTechnologyLayer`):** Convierte declaraciones de cable y fibra a nivel de bloque en lecturas de capa fechadas para [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier).
- **Tecnologías FCC tipadas:** Exporta `BroadbandTechnologyCode`, `BroadbandTechnologyCategory` y funciones auxiliares de consulta por categoría que cubren códigos de DSL, cable, fibra, acceso inalámbrico fijo y satélite.
- **SDK de construcción de bases de datos (`@mailwoman/bdc/sdk/*`):** Descarga, analiza e ingiere archivos CSV de disponibilidad de la FCC en una capa SQLite sellada `bdc.db` indexada por GEOID de bloque censal de 15 dígitos y celdas H3.

## Límite respecto a CostQuest Fabric

La FCC BDC Fabric (que asigna valores `location_id` de Broadband Serviceable Location a puntos de techo y parcelas) está licenciada por CostQuest Associates. Este paquete nunca ingiere, distribuye ni deriva datos de la Fabric. Cada `location_id` almacenado permanece como una clave de unión opaca que los usuarios con licencia de la Fabric pueden cruzar con su propia copia, mientras que toda la indexación espacial integrada opera a granularidad de bloque censal y celda H3.

## Atribución de datos

Las declaraciones públicas de disponibilidad de la FCC Broadband Data Collection son obras del Gobierno de los Estados Unidos (Federal Communications Commission).

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
