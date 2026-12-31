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

# @mailwoman/kind-classifier

Clasifica entradas geográficas por tipo de consulta antes de ejecutar el análisis completo de direcciones. Identifica direcciones estructuradas, códigos postales aislados, localidades aisladas, intersecciones, apartados postales, puntos de referencia e intención de búsqueda con alternativas ordenadas.

## Instalación

```sh
npm install @mailwoman/kind-classifier @mailwoman/normalize @mailwoman/postcode
```

## Inicio rápido

```ts
import { classifyKindSync } from "@mailwoman/kind-classifier"
import { normalize } from "@mailwoman/normalize"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Pkwy, Mountain View, CA 94043")
const shape = computeQueryShape(input)
const result = classifyKindSync(input, shape)

console.log(result.kind, result.confidence) // "structured_address"
console.log(result.alternatives)
```

## Tipos de consulta

| Tipo                                    | Ejemplo                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| `structured_address`                    | `"1600 Amphitheatre Pkwy, Mountain View, CA 94043"`                                    |
| `postcode_only`                         | `"94043"` o `"SW1A 1AA"`                                                               |
| `locality_only`                         | `"Mountain View"`                                                                      |
| `intersection`                          | `"Market St & Van Ness Ave"`                                                           |
| `po_box`                                | `"PO Box 12345"`                                                                       |
| `landmark`                              | `"Eiffel Tower"`                                                                       |
| `near_me`, `route_pair`, `bare_toponym` | Marcadores de intención espacial y de navegación                                       |
| `poi_query`, `poi_category`             | Consultas de puntos de interés cuando se pasa un `poiLexicon` a `createKindClassifier` |
| `vague`                                 | Texto no estructurado con baja señal estructural                                       |

## API

- `classifyKindSync(input, shape)` — clasificador síncrono y puro que devuelve `QueryKindResult` (`kind`, `confidence`, `alternatives`, `intentMarkers`).
- `classifyKind(input, shape, locale?)` — variante asíncrona compatible con la interfaz `RuntimePipelineStages` de `@mailwoman/core`.
- `createKindClassifier({ poiLexicon })` — crea un clasificador que también puntúa `poi_query` y `poi_category` frente a una búsqueda de frases de POI inyectada, sin empaquetar diccionarios.
- Se exportan los puntuadores individuales (`scoreStructuredAddress`, `scorePostcodeOnly`, `scoreLocalityOnly`, `scoreIntersection`, `scorePoBox`, `scoreLandmark`, `scoreVenueLandmark`, `scoreVague`, `scoreNearMe`, `scoreRoutePair`, `scoreBareToponym`) y `deriveIntentMarkers` para composición personalizada.

## Relacionado

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` aporta características estructurales a la clasificación
- [`@mailwoman/locale-hint`](https://www.npmjs.com/package/@mailwoman/locale-hint) — detecta la configuración regional de la consulta
- [`@mailwoman/phrase-grouper`](https://www.npmjs.com/package/@mailwoman/phrase-grouper) — propone intervalos candidatos de frases
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
