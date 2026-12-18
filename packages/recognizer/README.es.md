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

# @mailwoman/recognizer

Un motor declarativo de gramáticas en WebAssembly que reconoce formatos geográficos estructurados dentro de texto libre. Detecta coordenadas, códigos de cuadrícula, identificadores de lugares, rutas de carreteras, campos estructurales e intención de consulta con autómatas compilados y cargas útiles validadas y tipadas.

Importa solo las familias de gramáticas que necesita tu aplicación para mantener reducido el tamaño del paquete. El reconocimiento funciona de forma síncrona desde la primera llamada sin configuración previa y se resuelve automáticamente mediante importaciones estáticas de `.wasm` en Cloudflare Workers (`workerd`).

## Instalación

```sh
npm install @mailwoman/recognizer
```

## Inicio rápido

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## Familias de gramáticas

Cada familia reside en su propia exportación de subruta con autómatas compilados y declaraciones de carga útil en TypeScript:

| Subruta                             | Reconoce                                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/recognizer/coordinates` | Pares decimales, pares DMS, pares etiquetados, URIs `geo:` y segmentos de coordenadas de mapas                                           |
| `@mailwoman/recognizer/spatial`     | Open Location Codes (Plus Codes), DIGIPIN, Japan Ouranos Spatial ID v1.2 y objetos GeoJSON                                               |
| `@mailwoman/recognizer/identifiers` | Índices de celda H3, geohashes con prefijo, Who's On First IDs, Census GEOIDs y referencias GNIS                                         |
| `@mailwoman/recognizer/route`       | Designadores de autopistas y rutas por país en nueve sistemas de direcciones                                                             |
| `@mailwoman/recognizer/structure`   | Clases de caracteres, composición de escritura, clases de tokens, segmentos y abreviaturas de región                                     |
| `@mailwoman/recognizer/intent`      | Conjunciones espaciales (`coffee near me`), calificadores de lugar, salidas de ruta e intención de viabilidad (TypeScript puro sin WASM) |

## Inicialización y trazado

- **Predeterminado sin configuración:** Importar `@mailwoman/recognizer` no ejecuta ningún trabajo de WebAssembly. La primera llamada a `recognize()` instancia el motor integrado de forma síncrona.
- **Precarga explícita (`init`):** Llama a `await init()` cuando quieras precargar el binario de forma asíncrona o suministrar un `WebAssembly.Module` personalizado en entornos que restringen la compilación síncrona.
- **Diagnósticos y comprobaciones de prefijo:** Pasa `{ trace: true }` a `recognize()` para inspeccionar los pasos del autómata y los rechazos de validación, o llama a `prefixStatus()` para probar coincidencias parciales.

## Relacionados

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — familia de gramáticas internacionales de códigos postales y `computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — matemática de coordenadas y decodificadores de cuadrículas basados en estos reconocimientos
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación de código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
