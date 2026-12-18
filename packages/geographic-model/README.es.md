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

# @mailwoman/geographic-model

Modela conceptos geográficos estables, posibilidades de actividad (affordances) y asignaciones a vocabularios externos con procedencia verificable, compilados en artefactos de consulta deterministas en tiempo O(1) que nunca introducen pesos de clasificación en tu semántica.

## Instalación

```sh
npm install @mailwoman/geographic-model
```

## Inicio rápido

Carga el modelo compilado incluido en el paquete y consulta directamente conceptos, ancestros y asignaciones externas:

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## Esquema y compilador

Valida y compila tus propios documentos de modelos geográficos sin recorrer grafos en tiempo de consulta:

- `validateGeographicModelDocument(input)` y `parseGeographicModelDocument(input)` verifican la estructura, las referencias entre tablas, los ciclos `isA` y la reciprocidad inversa, informando cada problema con ubicaciones JSONPath.
- `compileGeographicModel(input)` materializa clausuras transitivas de herencia `isA` y registra cada entrada que produjo cada hecho derivado.
- `serializeCompiledModel(model)` emite JSON canónico e idéntico byte a byte, con claves ordenadas por punto de código.
- `loadGeographicModelDirectory(root)` desde `@mailwoman/geographic-model/load` fusiona un directorio de archivos fuente JSON en un único documento validado.

Los conceptos redactados, las observaciones de origen y los hechos derivados utilizan tipos de identificadores marcados independientes y excluyen campos de puntuación numérica, manteniendo el conocimiento del mundo separado de los modelos de clasificación aprendidos.

## Licencia

Licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de publicación del código fuente de la AGPL; consulta [mailwoman.post/license](https://mailwoman.post/license).
