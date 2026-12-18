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

# @mailwoman/address-id

Convierte cualquier dirección normalizada y geocodificada en una clave primaria estable y direccionada por contenido sobre la que puede ejecutar `GROUP BY` o `JOIN ON` directamente. Dos registros del mismo lugar producen la misma clave sin un registro central, un generador de secuencias ni una pasada difusa.

## Instalación

```sh
npm install @mailwoman/address-id
```

## Inicio rápido

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## Formato de clave

Las claves tienen la forma `<cc>[-<region>].<H3-cell>.<hash>` (o `<state>.<H3-cell>.<hash>` cuando se omite `country`):

- **Prefijo de ámbito** — código de país ISO 3166-1 alfa-2 con subdivisión opcional (`fr`, `us-tx`, `jp-13`), ordenado para recorridos por rango.
- **Celda H3** — hexágono de resolución 9 (lado de ~174 m) que absorbe pequeñas variaciones de coordenadas entre geocodificadores.
- **Hash de contenido** — prefijo SHA-256 de 64 bits sobre la dirección canonizada por [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize), de modo que las diferencias de mayúsculas, minúsculas y puntuación generan el mismo hash.

Combine `createPostalAddressID` con [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) cuando también necesite coincidencia difusa entre registros con errores tipográficos o parciales.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
