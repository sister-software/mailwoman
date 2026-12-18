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
