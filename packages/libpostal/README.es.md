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

# @mailwoman/libpostal

Ejecuta una API HTTP de `/parse` y `/expand` compatible con libpostal sobre el analizador neuronal de direcciones de Mailwoman, sin cadena de herramientas C, compilación nativa de `libpostal` ni nomenclátor.

Inicia el servidor con un solo comando y apunta tus clientes HTTP existentes de `libpostal` directamente hacia él.

## Inicio rápido

```sh
npx @mailwoman/libpostal serve --port 8081
```

```sh
curl -s "http://localhost:8081/parse?query=1600+Pennsylvania+Ave+NW,+Washington+DC+20500"
# [
#   {"label":"house_number","value":"1600"},
#   {"label":"road","value":"Pennsylvania Ave NW"},
#   {"label":"city","value":"Washington"},
#   {"label":"state","value":"DC"},
#   {"label":"postcode","value":"20500"}
# ]
```

O instálalo en un proyecto de Node.js:

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## Endpoints

| Endpoint        | Equivalente en libpostal                                 |
| --------------- | -------------------------------------------------------- |
| `/`             | Página de inicio HTML con índice de endpoints y ejemplos |
| `/parse`        | `parse_address` — pares ordenados `[{ label, value }]`   |
| `/expand`       | `expand_address` — variantes normalizadas deterministas  |
| `/openapi.json` | Documento OpenAPI 3.1 en vivo                            |

Tanto `/parse` como `/expand` aceptan cadenas de consulta `GET` y cuerpos JSON `POST`. `/parse` asigna las etiquetas `ComponentTag` de Mailwoman a etiquetas de libpostal (`street` → `road`, `locality` → `city`, `region` → `state`, …) mediante `COMPONENT_TO_LIBPOSTAL`.

La normalización de Mailwoman es determinista, de modo que `/expand` devuelve la entrada original junto con sus formas normalizadas y con abreviaturas expandidas, en lugar de las hipótesis probabilísticas de múltiples variantes de libpostal.

## Integración en tu propio servidor

`createLibpostalApp` devuelve una aplicación Hono basada en el estándar web `fetch`, lista para Node.js, Cloudflare Workers, Deno o Bun:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createLibpostalApp, type LibpostalEngine } from "@mailwoman/libpostal"

const engine: LibpostalEngine = {
	async parse(query) {
		/* return [{ classification, value }] from your parser */
	},
}

const app = createLibpostalApp(engine)
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

El CORS permisivo (`Access-Control-Allow-Origin: *`) está activado de forma predeterminada para clientes en navegador. Desactívalo con `--no-cors` (o `createLibpostalApp(engine, { cors: false })`) cuando un proxy inverso gestione CORS.

## Procedencia de datos

Dado que libpostal devuelve análisis y expansiones sin coordenadas, `@mailwoman/libpostal` no lee capas de puntos de dirección ni sirve datos de OpenStreetMap. Para interfaces de geocodificación con campos de procedencia y atribución, consulta la [referencia de interfaces HTTP](https://mailwoman.post/reference/http).

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
