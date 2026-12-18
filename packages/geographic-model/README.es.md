<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
