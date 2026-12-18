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

# @mailwoman/gazetteer

Lea registros de Who's On First (WOF), compare la especificidad de tipos de lugar, recorra jerarquías administrativas con múltiples ramas y construya las capas geográficas que impulsan el geocodificador de Mailwoman.

Para consultas de lugares en SQLite en tiempo de ejecución, consulte [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite). Para la resolución de segmentos de dirección, consulte [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver).

## Instalación

```sh
npm install @mailwoman/gazetteer
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

### Comparar tipos de lugar

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

Los rangos de especificidad más altos indican unidades geográficas más granulares. Ambas funciones auxiliares de comparación devuelven `null` cuando alguno de los tipos de lugar no está clasificado.

### Leer un registro WOF local

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

`pluckPlacetypeSpec` y los tipos de registro principales (`WOFFeature`, `WOFProperties`, `ParsedWOFPlacetype`) se exportan tanto desde la raíz del paquete como desde `@mailwoman/gazetteer/whosonfirst/placetypes/admin`.

### Recorrer jerarquías con múltiples ramas

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## Construir bases de datos de nomenclátor

Las canalizaciones de compilación en `@mailwoman/gazetteer/tools/*` están expuestas a través de la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

| Comando                               | Propósito                                                                                                                   |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `mailwoman gazetteer inspect sync`    | Clonar o actualizar los repositorios de datos de Who's On First bajo la raíz configurada.                                   |
| `mailwoman gazetteer build admin`     | Ingerir datos administrativos de WOF, Overture y GeoNames, enriquecerlos, indexarlos y verificarlos.                        |
| `mailwoman gazetteer build candidate` | Construir la base de datos de candidatos a partir de las capas administrativas y complementarias.                           |
| `mailwoman gazetteer build fts`       | Construir índices de búsqueda de texto completo en SQLite.                                                                  |
| `mailwoman gazetteer build fst`       | Construir índices compactos de nombres con autómatas finitos FST v7 (formatos completo y reducido solo para decodificador). |
| `mailwoman gazetteer verify`          | Verificar una base de datos de nomenclátor generada mediante comprobaciones estructurales y de manifiesto.                  |

Establezca `MAILWOMAN_DATA_ROOT` para elegir dónde se almacenan las bases de datos generadas.

## Atribución de datos

Este paquete solo distribuye código. Las bases de datos de nomenclátor generadas combinan conjuntos de datos abiertos de terceros, incluidos Who's On First, GeoNames y Overture Maps, cada uno con su propia licencia y requisitos de atribución registrados en el `layer_manifest` de cada base de datos.

## Paquetes relacionados

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) resuelve segmentos de direcciones analizadas contra candidatos del nomenclátor.
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) consulta bases de datos SQLite de lugares en Node.js.
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) proporciona el backend SQLite para navegadores.
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) proporciona datos de referencia de países y convenciones de direcciones.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación de código fuente de la AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
