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

# @mailwoman/filer

Resuelve y cruza declarantes de banda ancha y telecomunicaciones de Estados Unidos mediante FCC Registration Numbers (FRNs), identificadores de declarante Form 499, identificadores de proveedor BDC y familias de grupos corporativos en cualquier fecha.

## Instalación

```sh
npm install @mailwoman/filer
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

```ts
import { familyRollup, filerLookup, toFRN, type FilerDatabase } from "@mailwoman/filer"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient<FilerDatabase>("/path/to/filer.db", { readOnly: true })

const frn = toFRN("0001753557")

if (frn) {
	const result = await filerLookup(db, { frn, asOf: "2026-01-01" })
	console.log(result.identifiers, result.cluster, result.families)

	const families = await familyRollup(db, { nodeID: result.node.node_id, asOf: "2026-01-01" })
	console.log(families)
}
```

## Capacidades

- **Búsqueda entre identificadores (`filerLookup`):** Consulta por coincidencia exacta de `frn`, `form499ID` o `bdcProviderID`, devolviendo identificadores vinculados de la misma entidad, los atributos más recientes, los clústeres oficiales y el `primary_frn` derivado.
- **Separación entre relaciones oficiales e inferidas:** Mantiene estrictamente separadas las relaciones oficiales de misma entidad procedentes de FCC Form 499 y BDC de los enlaces inferidos por coincidencia de nombres o SEC Exhibit 21 (`inferred_links`), sin mezclarlos nunca.
- **Alcance temporal `asOf`:** Evalúa intervalos de validez semiabiertos (`valid_from` hasta `valid_to`) en cada arista y pertenencia para que las consultas reconstruyan el grafo exacto de declarantes vigente en una fecha histórica.
- **Consolidación de familias corporativas (`familyRollup`):** Inspecciona relaciones de tenencia, matriz, filial y gestión de manera independiente a los clústeres de entidad, conservando cada nombre visible de origen y el recuento de miembros distintos.
- **Utilidades de FRN tipado (`toFRN`, `isFRN`, `pickPrimaryFRN`):** Valida y rellena con ceros a la izquierda los FCC Registration Numbers de 10 dígitos y selecciona un FRN principal a partir de las declaraciones Form 499 recientes.
- **SDK de construcción de base de datos (`@mailwoman/filer/sdk/*`):** Incorpora registros de declarantes FCC Form 499, listas de proveedores BDC y declaraciones SEC Exhibit 21 en una tabla de correspondencias SQLite `filer.db` sellada y con seguimiento de procedencia.

## Atribución de datos

Los registros de origen proceden de presentaciones públicas del gobierno de Estados Unidos publicadas por la Federal Communications Commission (Form 499 Filer Database y Broadband Data Collection Provider List) y la US Securities and Exchange Commission (EDGAR Exhibit 21).

## Licencia

Licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de publicación del código fuente de la AGPL; consulta [mailwoman.post/license](https://mailwoman.post/license).
