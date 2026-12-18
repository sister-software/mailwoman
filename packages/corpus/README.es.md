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
