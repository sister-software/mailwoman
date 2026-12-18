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
