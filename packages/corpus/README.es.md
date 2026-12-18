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

# @mailwoman/corpus

Construye conjuntos de datos de etiquetado de secuencias BIO alineados por carácter para entrenar analizadores de direcciones postales. Este paquete unifica adaptadores de direcciones por país, generadores sintéticos de estrés, comprobaciones de políticas de licencias y un registro global de fuentes de direcciones en una sola canalización.

## Instalación

```sh
npm install @mailwoman/corpus
```

## Inicio rápido

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

Ejecute descargas y recetas sintéticas mediante la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## Familias de fuentes admitidas

| Fuente               | Función                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------- |
| Registros nacionales | Conjuntos de datos gubernamentales oficiales de direcciones como Francia BAN, Australia G-NAF y Corea Juso. |
| OpenAddresses        | Catálogos gubernamentales abiertos de puntos de dirección de decenas de jurisdicciones.                     |
| US NAD               | Registros de la US National Address Database.                                                               |
| libpostal            | Diccionarios multilingües de calles, lugares y componentes postales.                                        |
| Overture Maps        | Extractos globales del tema de direcciones.                                                                 |
| Recetas sintéticas   | Filas de entrenamiento generadas para estrés de límites, variantes de orden y variaciones de mayúsculas.    |
| OpenStreetMap        | Extractos ODbL opcionales excluidos automáticamente bajo políticas libres de compartir igual (share-alike). |

## Capacidades principales

- **Alineación BIO por desplazamiento de caracteres (`alignRow`):** Alinea los intervalos de componentes sobre cadenas de direcciones sin procesar en lugar de copias normalizadas, aislando en cuarentena las filas que fallan la alineación en vez de emitir etiquetas con ruido.
- **Procedencia y roles de fuentes:** Etiqueta cada fila con `SourceProvenance` (`source`, `source_id`, `corpus_version`, `license`) y un `AddressRole` explícito (inmueble, postal, instalación, consultorio o domicilio social).
- **Aplicación de políticas de licencias:** Evalúa las expresiones de licencia SPDX registradas en tiempo de compilación para que `--license-policy share-alike-free` bloquee licencias share-alike o ambiguas antes de que las filas entren en los conjuntos de entrenamiento.
- **Registro global de fuentes de direcciones (`@mailwoman/corpus/source-register`):** Rastrea 250 jurisdicciones ISO y cientos de fuentes candidatas de direcciones con comprobaciones auditables mediante `ingestEligibilityProblems()`.
- **Ingesta de estructuras públicas:** Proporciona listas oficiales de instalaciones y oficinas postales para `mailwoman gazetteer build structures`.

## Paquetes relacionados

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) carga y ejecuta modelos entrenados de análisis de direcciones.
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer) construye bases de datos administrativas, de códigos postales y de POI.
- [`mailwoman`](https://www.npmjs.com/package/mailwoman) proporciona la CLI completa y la biblioteca de análisis.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
