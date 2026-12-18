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

# @mailwoman/api-kit

Crea APIs Hono basadas en estándares web con generación en vivo de OpenAPI 3.1/3.0.3, alojamiento en Node.js, respuestas de error coherentes y métricas ligeras de latencia.

`@mailwoman/api-kit` proporciona la infraestructura HTTP compartida utilizada por [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) y [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal). Los esquemas de dominio y las rutas permanecen dentro de los paquetes a los que pertenecen.

## Instalación

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## Inicio rápido

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

`serveNode` es el único punto de entrada específico de Node. Tu aplicación `OpenAPIHono` sigue siendo un controlador `fetch` estándar que se despliega directamente en Cloudflare Workers, Deno o Bun sin modificaciones.

## Qué incluye

- **Alojamiento en Node (`serveNode`)** — vincula cualquier aplicación `fetch` basada en estándares web a un servidor HTTP de Node.
- **Emisores de OpenAPI (`attachOpenAPIDocs`, `emitOpenAPIDocuments`)** — sirve `/openapi.json` (OpenAPI 3.1) directamente desde tu tabla de rutas activa, o emite ambos documentos `{ v31, v30 }` para generadores de código 3.0.3 heredados.
- **Canonicalización y límites de solicitudes** — normaliza los parámetros de consulta GET y los cuerpos JSON de POST antes de la validación, con aplicación compartida de `bodyLimit` (`413` en cargas útiles demasiado grandes).
- **Errores y métricas coherentes** — emite sobres `{ error, detail? }` mediante `errorResponse` y registra histogramas de latencia por nivel para los endpoints `/metrics`.
- **Protecciones contra extracción de OSM** — utilidades compartidas de limitación de tasa, atribución y control de enumeración para APIs de geocodificación que incorporan capas de OpenStreetMap.

## Licencia

Licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de publicación del código fuente de la AGPL; consulta [mailwoman.post/license](https://mailwoman.post/license).
